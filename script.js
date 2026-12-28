document.addEventListener('DOMContentLoaded', () => {
    // =====================================================================
    // Summer Bells
    //
    // Coordinates: everything that moves lives in "world" space.
    //   x: % of the container width  (0 = left wall, 100 = right wall)
    //   y: % of the container height above the ground
    // The camera is a single offset (cameraY) applied to the #world layer,
    // so scrolling costs one style change per frame.
    //
    // Bell rules:
    //   - Touching a bell destroys it and splits it into 3 new bells
    //     (shown as beams of light going out to each one).
    //   - The 2 siblings of the touched bell (born with it) survive one more
    //     round, marked as "expiring". Every other bell dissolves.
    //   - So there are never more than 5 bells on screen.
    // =====================================================================

    // --- Physics ---
    const jumpSpeed = 0.15;               // Upward speed of a jump from the ground (% of height per ms)
    const boostFactor = 2;                // Multiplier applied to the jump speed when a bell is touched
    const boostSpeed = jumpSpeed * boostFactor;
    const gravity = 0.0005;               // Downward acceleration (% of height per ms²)
    const horizontalSpeed = 0.034;        // Sideways speed (% of container HEIGHT per ms, so it feels the
                                          // same on any screen shape and refresh rate)
    const maxStep = 16;                   // Physics runs in steps of at most this many ms (no tunnelling through bells)
    const maxFrameTime = 50;              // Longest frame we simulate (a backgrounded tab won't teleport the rabbit)

    // --- Sizes (% of container height, see style.css) ---
    const rabbitSize = 5;
    const bellSize = 3;

    // --- Camera ---
    const cameraAnchor = 35;              // Screen height (%) where the camera starts following the rabbit
                                          // (low, so the new bells above the rabbit are visible)

    // --- Bell distribution ---
    const maxBoostRise = boostSpeed * boostSpeed / (2 * gravity);   // How high (%) a boost can take the rabbit
    const reactionTime = 150;             // Time (ms) we assume the player needs before starting to steer
    const edgeMargin = 6;                 // Bells never closer than this to the side walls (% of width)
    const minBellDistance = 10;           // Minimum distance between bells (% of height)
    const difficultyRampBells = 30;       // Bells needed to reach full difficulty

    // --- Effects ---
    const beamDuration = 420;             // Total duration of a light beam (ms)
    const beamTravel = 0.6;               // Fraction of the beam animation spent travelling to its bell
    const bellLightDelay = beamDuration * beamTravel;   // A new bell lights up (and can be touched) when its beam arrives
    const bellFlightTime = 450;           // Time (ms) a yellow bell takes to fly to its new spot after a rescue

    // --- Touch steering ---
    const steerDeadZone = 1;              // Distance (% of width) under which the rabbit stops chasing the finger

    // --- Game state ---
    const state = {
        x: 50,                            // Rabbit horizontal center (% of width)
        y: 0,                             // Rabbit bottom (% of height above the ground)
        direction: 0,                     // -1 moving left, 1 moving right, 0 still
        isJumping: false,
        jumpElapsed: 0,                   // Time since the current jump (or boost) started (ms)
        jumpStartY: 0,                    // Height where the current jump started
        jumpVelocity: 0,                  // Upward speed when the current jump started
        bellsPoints: 0,                   // Bells touched this game
        maxHeight: 0,                     // Highest point reached this game
    };
    let bells = [];                       // Live bells: { x, y (bottom), group, el, activeAt, expiring }
    let nextGroup = 0;                    // Each split creates a new group: bells in a group are siblings
    let keysPressed = {};                 // Movement keys currently held
    let steerPointerId = null;            // Pointer (finger) currently steering the rabbit
    let steerTargetX = null;              // Horizontal position (% of width) the rabbit moves towards
    let heightPerWidth = 4 / 3;           // Container height / width, updated on resize
    let lastFrameTime = null;
    // --- DOM Element References ---
    const container = document.getElementById('container');
    const world = document.getElementById('world');
    const rabbitEl = document.getElementById('rabbit');
    const score = document.getElementById('score');
    const bellsScore = document.getElementById('bells-score');
    const heightScore = document.getElementById('height-score');
    const title = document.getElementById('title');
    const heightRecordDisplay = document.getElementById('height-record');
    const bellsRecordDisplay = document.getElementById('bells-record');

    // --- Sky (see sky.js) ---
    const sky = createSky(container);
    const landscape = createLandscape(container);         // Parallax scenery (see landscape.js)
    const sound = createSound();                          // Synthesized sound effects (see sound.js)

    // Mute button (and the M key): its pointerdown must not reach the document, or it would jump
    const muteButton = document.getElementById('mute');
    const showMuteState = (muted) => {
        muteButton.textContent = muted ? '🔇' : '🔊';
        muteButton.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    };
    muteButton.addEventListener('pointerdown', (event) => event.stopPropagation());
    muteButton.addEventListener('click', () => {
        sound.toggleMute();
        muteButton.blur();                                // So the space bar keeps jumping
    });
    sound.onMuteChange(showMuteState);
    showMuteState(sound.isMuted());
    // Debug: index.html?sky=12500 shows the sky as if the rabbit were 12500 higher
    const skyPreviewOffset = parseFloat(new URLSearchParams(location.search).get('sky')) || 0;

    // --- Helpers ---
    const lerp = (a, b, t) => a + (b - a) * t;
    const randomBetween = (min, max) => min + Math.random() * (max - min);
    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const randomSide = () => (Math.random() < 0.5 ? -1 : 1);

    /** Keeps the cached container proportions up to date (used to convert width % <-> height %) */
    const updateProportions = () => {
        if (container.clientWidth > 0) {
            heightPerWidth = container.clientHeight / container.clientWidth;
        }
    };

    // =====================================================================
    // Effects
    // =====================================================================

    /**
     * Burst of glowing particles
     * @param {number} x - % of width
     * @param {number} y - % of height (world)
     * @param {object} options - count, spread (% of height), hue (random if null), duration (ms)
     */
    const burst = (x, y, { count = 16, spread = 18, hue = null, duration = 700 } = {}) => {
        const containerHeight = container.clientHeight;

        for (let i = 0; i < count; i++) {
            const particle = document.createElement('div');
            particle.className = 'sparkle-particle';

            const size = 3 + Math.random() * 5;
            const color = `hsl(${hue ?? Math.random() * 360}, 100%, 70%)`;
            Object.assign(particle.style, {
                left: `${x}%`,
                bottom: `${y}%`,
                width: `${size}px`,
                height: `${size}px`,
                backgroundColor: color,
                boxShadow: `0 0 ${size}px ${color}, 0 0 ${size * 2}px white`,
            });
            world.appendChild(particle);

            // Random direction and distance
            const angle = Math.random() * Math.PI * 2;
            const distance = (0.3 + Math.random() * 0.7) * spread / 100 * containerHeight;
            const dx = Math.cos(angle) * distance;
            const dy = -Math.sin(angle) * distance;

            particle.animate([
                { transform: 'translate(-50%, 50%) scale(1)', opacity: 1 },
                { transform: `translate(calc(-50% + ${dx}px), calc(50% + ${dy}px)) scale(0.3)`, opacity: 0 },
            ], {
                duration: duration * (0.6 + Math.random() * 0.4),
                easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)',
            }).onfinish = () => particle.remove();
        }
    };

    /** Beam of light travelling from one point to another (world coordinates) */
    const drawBeam = (from, to, duration = beamDuration) => {
        const dx = (to.x - from.x) / 100 * container.clientWidth;
        const dy = (to.y - from.y) / 100 * container.clientHeight;
        const angle = Math.atan2(-dy, dx);                    // Screen Y points down

        const beam = document.createElement('div');
        beam.className = 'beam';
        beam.style.left = `${from.x}%`;
        beam.style.bottom = `${from.y}%`;
        beam.style.width = `${Math.hypot(dx, dy)}px`;
        world.appendChild(beam);

        const rotation = `rotate(${angle}rad)`;
        beam.animate([
            { transform: `${rotation} scaleX(0)`, opacity: 1 },
            { transform: `${rotation} scaleX(1)`, opacity: 1, offset: beamTravel },
            { transform: `${rotation} scaleX(1)`, opacity: 0 },
        ], { duration, easing: 'ease-out' }).onfinish = () => beam.remove();
    };

    // =====================================================================
    // Bells
    // =====================================================================

    const bellCenter = (bell) => ({ x: bell.x, y: bell.y + bellSize / 2 });

    /**
     * Creates a bell. It pops in after `lightDelay` ms and can only be touched from then on.
     */
    const createBell = (x, y, group, lightDelay = 0) => {
        const el = document.createElement('div');
        el.className = 'bell';
        el.innerHTML = '<div class="bell-sprite"></div>';
        el.style.left = `${x}%`;
        el.style.bottom = `${y}%`;
        world.appendChild(el);

        el.animate([
            { scale: 0, opacity: 0 },
            { scale: 1.5, opacity: 1, offset: 0.5 },
            { scale: 1, opacity: 1 },
        ], { delay: lightDelay, duration: 300, easing: 'ease-out', fill: 'backwards' });

        const bell = { x, y, group, el, activeAt: performance.now() + lightDelay, expiring: false };
        bells.push(bell);
        return bell;
    };

    const removeBell = (bell) => {
        bells = bells.filter(other => other !== bell);
    };

    /**
     * Bell has one round left: it gets a different color (see .expiring in style.css)
     * and only catches the rabbit while it is falling (a second chance after a miss),
     * so the rabbit can fly up through it without wiping out the newer bells.
     */
    const markExpiring = (bell) => {
        bell.expiring = true;
        bell.el.classList.add('expiring');
    };

    /** Bell runs out of time and dissolves */
    const dissolveBell = (bell) => {
        removeBell(bell);
        const center = bellCenter(bell);
        burst(center.x, center.y, { count: 8, spread: 6, hue: 270, duration: 500 });
        bell.el.animate([
            { scale: 1, opacity: 1 },
            { scale: 1.8, opacity: 0 },
        ], { duration: 350, easing: 'ease-in', fill: 'forwards' }).onfinish = () => bell.el.remove();
    };

    /**
     * How far sideways (% of width) the rabbit can travel, after a boost,
     * by the time it is at `rise` % above where the boost started.
     * The rabbit passes that height twice: going up (tUp) and coming down (tDown).
     * `fraction` picks a moment between those two: 0 = catch it going up (little time),
     * 1 = catch it at the very last moment while falling (much more time, but riskier).
     */
    const horizontalReach = (rise, fraction) => {
        const discriminant = Math.sqrt(Math.max(boostSpeed * boostSpeed - 2 * gravity * rise, 0));
        const tUp = (boostSpeed - discriminant) / gravity;
        const tDown = (boostSpeed + discriminant) / gravity;
        const availableTime = Math.max(lerp(tUp, tDown, fraction) - reactionTime, 0);
        return availableTime * horizontalSpeed * heightPerWidth;
    };

    /** True if no live bell is too close to the given position */
    const isFreeSpot = (x, y) => bells.every(bell => {
        const dx = (bell.x - x) / heightPerWidth;            // Convert to % of height
        return Math.hypot(dx, bell.y - y) >= minBellDistance;
    });

    /**
     * Finds a spot reachable with a boost that starts at `from`
     * (the rabbit's bottom-center, or the bell the rabbit will touch).
     * @param {object} profile - { rise: [min, max], fraction: [min, max] }
     * @param {number} preferredSide - -1 left, 1 right
     */
    const findReachableSpot = (from, profile, preferredSide) => {
        let spot;
        for (let attempt = 0; attempt < 10; attempt++) {
            const rise = Math.min(randomBetween(...profile.rise), maxBoostRise * 0.85);
            const reach = horizontalReach(rise, randomBetween(...profile.fraction));

            // Try the preferred side first (the other one if crowded), flip if it would leave the screen
            let side = attempt < 5 ? preferredSide : -preferredSide;
            const target = from.x + side * reach;
            if (target < edgeMargin || target > 100 - edgeMargin) side = -side;

            spot = {
                x: clamp(from.x + side * reach, edgeMargin, 100 - edgeMargin),
                y: from.y + rise,
            };
            if (isFreeSpot(spot.x, spot.y)) break;
        }
        return spot;
    };

    /**
     * Splits a touched bell into 3 new ones:
     *   - "easy":  close, almost straight up                 -> reachable from the rabbit
     *   - "risky": higher and further, on the other side     -> reachable from the rabbit
     *   - "bonus": reachable from the easy OR the risky bell (not necessarily from the rabbit)
     * All of them get harder as the player collects more bells.
     *
     * @param {object} origin - center of the touched bell (where the beams start)
     * @param {Array} flyingBells - existing bells to reuse: instead of new bells appearing,
     *                              these fly to the new spots (used when the rabbit is saved by a
     *                              leftover, so the yellow bells look like they come to the rescue)
     */
    const splitBell = (origin, flyingBells = []) => {
        const difficulty = Math.min(state.bellsPoints / difficultyRampBells, 1);
        const group = ++nextGroup;
        const rabbitSpot = { x: state.x, y: state.y };
        const firstSide = randomSide();

        // Each spot is filled right away, so the next one keeps its distance from it
        const fill = (spot) => (flyingBells.length > 0
            ? flyBell(flyingBells.shift(), spot, group)
            : spawnBell(origin, spot, group));

        const easyBell = fill(findReachableSpot(rabbitSpot, {
            rise: [20, lerp(30, 45, difficulty)],
            fraction: [0.05, lerp(0.25, 0.45, difficulty)],
        }, firstSide));

        const riskyBell = fill(findReachableSpot(rabbitSpot, {
            rise: [lerp(35, 45, difficulty), lerp(50, 70, difficulty)],
            fraction: [lerp(0.3, 0.5, difficulty), lerp(0.55, 0.8, difficulty)],
        }, -firstSide));

        const anchor = Math.random() < 0.5 ? easyBell : riskyBell;
        fill(findReachableSpot(anchor, {
            rise: [lerp(25, 35, difficulty), lerp(40, 60, difficulty)],
            fraction: [lerp(0.2, 0.4, difficulty), lerp(0.5, 0.75, difficulty)],
        }, randomSide()));

        flyingBells.forEach(dissolveBell);                 // Any extra (not expected) just dissolves
    };

    /** New bell at `spot`, revealed by a beam of light from `origin` and a small sparkle when it lights up */
    const spawnBell = (origin, spot, group) => {
        const bell = createBell(spot.x, spot.y, group, bellLightDelay);
        const center = bellCenter(bell);
        drawBeam(origin, center);
        setTimeout(() => {
            if (bells.includes(bell)) burst(center.x, center.y, { count: 6, spread: 4, hue: 50, duration: 400 });
        }, bellLightDelay);
        return bell;
    };

    /** Existing bell flies to `spot` leaving a trail of light; it can be touched once it arrives */
    const flyBell = (bell, spot, group) => {
        const from = bellCenter(bell);
        const offsetX = (bell.x - spot.x) / 100 * container.clientWidth;      // Where it was, seen from
        const offsetY = (spot.y - bell.y) / 100 * container.clientHeight;     // the new spot (px)

        bell.el.getAnimations().forEach(animation => animation.cancel());     // e.g. still popping in
        Object.assign(bell, { x: spot.x, y: spot.y, group, activeAt: performance.now() + bellFlightTime });
        bell.el.style.left = `${spot.x}%`;
        bell.el.style.bottom = `${spot.y}%`;
        bells.push(bell);

        bell.el.animate([
            { translate: `${offsetX}px ${offsetY}px` },
            { translate: '0px 0px' },
        ], { duration: bellFlightTime, easing: 'ease-in-out' });

        const center = bellCenter(bell);
        drawBeam(from, center, bellFlightTime / beamTravel);                  // Trail arrives with the bell
        setTimeout(() => {
            if (bells.includes(bell)) burst(center.x, center.y, { count: 8, spread: 5, hue: 50, duration: 400 });
        }, bellFlightTime);
        return bell;
    };

    /** The rabbit touched a bell: score, split it, update the other bells and boost the rabbit */
    const activateBell = (bell) => {
        state.bellsPoints += 1;

        // Yellow bells play a note of the bell melody; expiring ones play the rescue sound
        if (bell.expiring) sound.purpleBell();
        else sound.yellowBell();

        const center = bellCenter(bell);
        burst(center.x, center.y, { count: 20, spread: 20 });
        bell.el.remove();
        removeBell(bell);

        // Siblings survive one more round; everything else goes away.
        // When a leftover saves the rabbit, the yellow bells don't vanish: they fly to the new spots.
        const flyingBells = [];
        for (const other of [...bells]) {
            if (other.group === bell.group) {
                markExpiring(other);
            } else if (bell.expiring && !other.expiring) {
                removeBell(other);
                flyingBells.push(other);
            } else {
                dissolveBell(other);
            }
        }

        splitBell(center, flyingBells);

        // Boost from the current height
        state.jumpElapsed = 0;
        state.jumpStartY = state.y;
        state.jumpVelocity = boostSpeed;
    };

    /** Axis-aligned box collision between the rabbit and a bell */
    const touchesBell = (bell) => {
        const halfWidths = (rabbitSize + bellSize) / 2 * heightPerWidth;  // In % of width
        return Math.abs(state.x - bell.x) <= halfWidths &&
            state.y <= bell.y + bellSize &&
            state.y + rabbitSize >= bell.y;
    };

    // =====================================================================
    // Game flow
    // =====================================================================

    /**
     * Resets the game to its initial state: saves records, clears bells,
     * puts the rabbit on the ground (where it landed) and creates the first bell
     */
    const resetGame = () => {
        // Save records
        const heightRecord = parseFloat(localStorage.getItem('heightRecord')) || 0;
        const bellsRecord = parseInt(localStorage.getItem('bellsRecord')) || 0;
        if (state.maxHeight > heightRecord) localStorage.setItem('heightRecord', state.maxHeight.toFixed(2));
        if (state.bellsPoints > bellsRecord) localStorage.setItem('bellsRecord', state.bellsPoints.toFixed(0));

        heightRecordDisplay.innerText = `Height Record: ${localStorage.getItem('heightRecord') || '0'}`;
        bellsRecordDisplay.innerText = `Bells Record: ${localStorage.getItem('bellsRecord') || '0'}`;

        // Clear the bells
        bells.forEach(bell => bell.el.remove());
        bells = [];

        // Reset the rabbit and the scores (it stays where it landed: the next try starts from there)
        Object.assign(state, {
            y: 0, direction: 0, isJumping: false,
            jumpElapsed: 0, jumpStartY: 0, jumpVelocity: 0,
            bellsPoints: 0, maxHeight: 0,
        });

        createBell(50, 20, ++nextGroup);                      // First bell
    };

    const startJump = () => {
        if (state.isJumping) return;
        state.isJumping = true;
        state.jumpElapsed = 0;
        state.jumpStartY = 0;
        state.jumpVelocity = jumpSpeed;
        sound.jump();
    };

    /** Puts the rabbit back on the ground where it is, keeping the bells as they are */
    const land = () => {
        state.y = 0;
        state.direction = 0;
        state.isJumping = false;
    };

    /** Advances the simulation by `dt` milliseconds */
    const step = (dt, now) => {
        // --- Horizontal movement: keyboard has priority, otherwise follow the steering finger ---
        let move = horizontalSpeed * heightPerWidth * dt;
        let direction = 0;
        if (keysPressed['a'] || keysPressed['ArrowLeft']) {
            direction = -1;
        } else if (keysPressed['d'] || keysPressed['ArrowRight']) {
            direction = 1;
        } else if (steerTargetX !== null) {
            const distance = steerTargetX - state.x;
            if (Math.abs(distance) > steerDeadZone) {
                direction = Math.sign(distance);
                move = Math.min(move, Math.abs(distance));     // Don't overshoot the finger
            }
        }
        state.x = clamp(state.x + direction * move, 0, 100);
        state.direction = direction;

        // --- Vertical movement (projectile motion since the jump/boost started) ---
        state.jumpElapsed += dt;
        const t = state.jumpElapsed;
        state.y = state.jumpStartY + state.jumpVelocity * t - 0.5 * gravity * t * t;

        if (state.y < 0) {                                   // Back on the ground
            if (state.bellsPoints === 0) land();             // Game hasn't started yet: just hop around
            else resetGame();                                // Game over
            return;
        }
        state.maxHeight = Math.max(state.maxHeight, state.y);

        // --- Bells ---
        const isFalling = state.jumpVelocity - gravity * t < 0;
        const touched = bells.find(bell =>
            now >= bell.activeAt &&
            (!bell.expiring || isFalling) &&                 // Expiring bells only catch a falling rabbit
            touchesBell(bell));
        if (touched) activateBell(touched);
    };

    /** Draws the current state */
    const render = (now) => {
        // Camera: keeps the rabbit at most at `cameraAnchor` % of the screen
        const cameraY = Math.max(0, state.y - cameraAnchor);
        world.style.transform = `translateY(${cameraY}%)`;

        rabbitEl.style.left = `${state.x}%`;
        rabbitEl.style.bottom = `${state.y}%`;
        rabbitEl.style.transform = state.direction === 0
            ? 'translateX(-50%)'
            : `translateX(-50%) rotate(${state.direction * 15}deg)`;

        // Title fades out as the rabbit goes up
        const height = state.y;
        title.style.opacity = height < 100 ? 1 - height / 100 : 0;
        title.style.top = height < 100 ? `${30 - 15 * (height / 100)}%` : '0';

        // Sky (color, sun, moon, stars) follows the height; score color is inverted to stay readable
        const lightness = sky.update(height + skyPreviewOffset, now);
        landscape.update(cameraY + skyPreviewOffset, height + skyPreviewOffset, lightness, now);
        sound.setHeight(height + skyPreviewOffset);           // Music and bells sound further away up high
        score.style.color = `hsl(40, 100%, ${(100 - lightness).toFixed(2)}%)`;

        const heightText = `Height: ${state.maxHeight.toFixed(2)}`;
        const bellsText = `Bells: ${state.bellsPoints}`;
        if (heightScore.innerText !== heightText) heightScore.innerText = heightText;
        if (bellsScore.innerText !== bellsText) bellsScore.innerText = bellsText;
    };

    /** Main loop: simulates in small fixed-size steps, then draws */
    const frame = (now) => {
        const frameTime = lastFrameTime === null ? 0 : Math.min(now - lastFrameTime, maxFrameTime);
        lastFrameTime = now;

        let remaining = frameTime;
        while (state.isJumping && remaining > 0) {
            const dt = Math.min(remaining, maxStep);
            step(dt, now);
            remaining -= dt;
        }

        render(now);
        requestAnimationFrame(frame);
    };

    // =====================================================================
    // Input
    // =====================================================================

    /** Converts a screen X coordinate into % of the container width */
    const toContainerX = (clientX) => {
        const rect = container.getBoundingClientRect();
        return (clientX - rect.left) / rect.width * 100;
    };

    // Pointer down (mouse click or finger tap) starts a jump.
    // On touch screens, holding the finger down also steers: the rabbit moves towards the finger.
    document.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;   // Left mouse button only
        startJump();

        if (event.pointerType !== 'mouse') {
            steerPointerId = event.pointerId;                 // Latest finger takes control
            steerTargetX = toContainerX(event.clientX);
        }
    });

    document.addEventListener('pointermove', (event) => {
        if (event.pointerId === steerPointerId) {
            steerTargetX = toContainerX(event.clientX);
        }
    });

    const stopSteering = (event) => {
        if (event.pointerId === steerPointerId) {
            steerPointerId = null;
            steerTargetX = null;
        }
    };
    document.addEventListener('pointerup', stopSteering);
    document.addEventListener('pointercancel', stopSteering);

    // Long-press on mobile would otherwise open the context menu
    document.addEventListener('contextmenu', (event) => event.preventDefault());

    // Keep width/height conversions right when the screen rotates or the window is resized
    window.addEventListener('resize', updateProportions);

    document.addEventListener('keydown', (event) => {
        const key = event.key;
        if (key === 'a' || key === 'ArrowLeft' || key === 'd' || key === 'ArrowRight') {
            keysPressed[key] = true;
        } else if (key === ' ' || key === 'Spacebar') {
            event.preventDefault();                           // Don't "click" a focused button
            startJump();
        } else if (key === 'm' || key === 'M') {
            sound.toggleMute();
        }
    });

    document.addEventListener('keyup', (event) => {
        const key = event.key;
        if (key === 'a' || key === 'ArrowLeft' || key === 'd' || key === 'ArrowRight') {
            keysPressed[key] = false;
        }
    });

    // --- Start ---
    updateProportions();
    resetGame();
    requestAnimationFrame(frame);
});
