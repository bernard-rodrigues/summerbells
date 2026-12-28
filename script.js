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
    const cameraAnchor = 45;              // Screen height (%) where the camera starts following the rabbit
                                          // (near the middle: it sees the new bells above and what is below)

    // --- Bell distribution ---
    const maxBoostRise = boostSpeed * boostSpeed / (2 * gravity);   // How high (%) a boost can take the rabbit
    const reactionTime = 150;             // Time (ms) we assume the player needs before starting to steer
    const edgeMargin = 6;                 // Bells never closer than this to the side walls (% of width)
    const minBellDistance = 10;           // Minimum distance between bells (% of height)
    const difficultyRampBells = 30;       // Bells needed to reach full difficulty

    // --- Moving bells, high up (heights in the score's unit) ---
    const motionStartHeight = 15000;      // From here on, new bells swing sideways, smoothly
    const twoBellsHeight = 25000;         // From here on, a touched bell splits into 2 moving bells
    const motionFullHeight = 30000;       // Bells reach their top speed here
    const bellSpeedMin = 0.004;           // Sideways speed (% of height per ms) at motionStartHeight...
    const bellSpeedMax = 0.026;           // ...and at motionFullHeight (~75% of the frog's, only mid-swing: hard, still catchable)

    // --- Effects ---
    const beamDuration = 420;             // Total duration of a light beam (ms)
    const beamTravel = 0.6;               // Fraction of the beam animation spent travelling to its bell
    const bellLightDelay = beamDuration * beamTravel;   // A new bell lights up (and can be touched) when its beam arrives
    const bellFlightTime = 450;           // Time (ms) a yellow bell takes to fly to its new spot after a rescue

    // --- Start ---
    const startX = 30;                    // The frog starts on the left: the first bell is up to the right,
                                          // so the player discovers that pressing right jumps right

    // --- Game state ---
    const state = {
        x: startX,                        // Rabbit horizontal center (% of width)
        y: 0,                             // Rabbit bottom (% of height above the ground)
        direction: 0,                     // -1 moving left, 1 moving right, 0 still
        isJumping: false,
        jumpElapsed: 0,                   // Time since the current jump (or boost) started (ms)
        jumpStartY: 0,                    // Height where the current jump started
        jumpVelocity: 0,                  // Upward speed when the current jump started
        bellsPoints: 0,                   // Bells touched this game
        maxHeight: 0,                     // Highest point reached this game
        combo: 0,                         // Bells in a row, each touched while still going up from the last one
        maxCombo: 0,                      // Best combo this game
    };
    let bells = [];                       // Live bells: { x, y (bottom), group, el, activeAt, expiring, motion, flight }
    let nextGroup = 0;                    // Each split creates a new group: bells in a group are siblings
    let held = [];                        // Directions held, in press order: { id (key or pointer), direction }
    let waitForRelease = false;           // After a game over: no new jump until every input is released
    let heightPerWidth = 4 / 3;           // Container height / width, updated on resize
    let lastFrameTime = null;
    let simulationTime = 0;               // Moment of the current physics step (ms), so bell motions match it
    // --- DOM Element References ---
    const container = document.getElementById('container');
    const world = document.getElementById('world');
    const rabbitEl = document.getElementById('rabbit');
    const bellsScore = document.getElementById('bells-score');
    const heightScore = document.getElementById('height-score');
    const comboScore = document.getElementById('combo-score');
    const scorePanel = document.getElementById('score');
    const title = document.getElementById('title');
    const records = document.getElementById('records');
    const heightRecordDisplay = document.querySelector('#height-record .record-value');
    const bellsRecordDisplay = document.querySelector('#bells-record .record-value');
    const comboRecordDisplay = document.querySelector('#combo-record .record-value');

    // --- Sky (see sky.js) ---
    const sky = createSky(container);
    const landscape = createLandscape(container);         // Parallax scenery (see landscape.js)
    const sound = createSound();                          // Synthesized sound effects (see sound.js)

    // Mute button (and the M key): its pointerdown must not reach the document, or it would jump
    const muteButton = document.getElementById('mute');
    const showMuteState = (muted) => {
        muteButton.classList.toggle('muted', muted);
        muteButton.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    };
    muteButton.addEventListener('pointerdown', (event) => event.stopPropagation());
    muteButton.addEventListener('click', () => {
        sound.toggleMute();
        muteButton.blur();                                // So the space bar keeps jumping
    });
    sound.onMuteChange(showMuteState);

    // Share button (title screen): a picture of the records with the sky at the best height (see share.js)
    const share = createShare(sky);
    const shareButton = document.getElementById('share');
    shareButton.addEventListener('pointerdown', (event) => event.stopPropagation());   // Not a move
    shareButton.addEventListener('click', async () => {
        shareButton.blur();
        if (shareButton.classList.contains('busy')) return;
        shareButton.classList.add('busy');
        try {
            await share(readRecords());
        } finally {
            shareButton.classList.remove('busy');
        }
    });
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

    /**
     * Beam that chases a moving target, so it bends: drawn frame by frame as a line through the
     * places its head has been (see updateCurvedBeams), then fades out.
     * @param {object|null} from - start (% coordinates); null with follow
     * @param {function} target - current target position
     * @param {object} options - travel (ms), fade (ms), follow: the head IS the target (a flying bell)
     */
    const curvedBeams = [];
    const drawCurvedBeam = (from, target, { travel, fade, follow = false }) => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', 'beam-curve');
        svg.setAttribute('viewBox', '0 0 100 100');
        svg.setAttribute('preserveAspectRatio', 'none');
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        svg.appendChild(line);
        world.appendChild(svg);
        const start = from || target();
        curvedBeams.push({ svg, line, from: start, target, travel, fade, follow, begin: performance.now(), points: [start] });
    };

    const updateCurvedBeams = (now) => {
        for (const beam of [...curvedBeams]) {
            const u = clamp((now - beam.begin) / beam.travel, 0, 1);
            const target = beam.target();
            const e = 1 - Math.pow(1 - u, 2);                 // ease-out
            const head = beam.follow ? target : { x: lerp(beam.from.x, target.x, e), y: lerp(beam.from.y, target.y, e) };
            beam.points.push(head);
            // SVG y points down; the world's y is height above the ground (both in % of the container)
            beam.line.setAttribute('points', beam.points.map(p => `${p.x.toFixed(2)},${(100 - p.y).toFixed(2)}`).join(' '));
            if (u >= 1) {
                curvedBeams.splice(curvedBeams.indexOf(beam), 1);
                beam.svg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: beam.fade, easing: 'ease-in' })
                    .onfinish = () => beam.svg.remove();
            }
        }
    };

    // =====================================================================
    // Bells
    // =====================================================================

    const bellCenter = (bell) => ({ x: bell.x, y: bell.y + bellSize / 2 });

    // --- Moving bells: a smooth swing between the side margins (slows down at the ends, like a pendulum) ---

    /** Top sideways speed (% of height per ms, in the middle of the swing) of a bell born at this height: 0 below motionStartHeight */
    const bellSpeedAt = (height) => {
        if (height < motionStartHeight) return 0;
        const t = clamp((height - motionStartHeight) / (motionFullHeight - motionStartHeight), 0, 1);
        return lerp(bellSpeedMin, bellSpeedMax, t);
    };

    /**
     * Swing that passes by `x` at the moment `time` (going either way):
     * x(t) = center + amplitude * sin(omega * t + phase), with its top speed (amplitude * omega) = speed
     */
    const bellMotion = (speed, x, time) => {
        const center = 50, amplitude = 50 - edgeMargin;
        const omega = speed * heightPerWidth / amplitude;   // speed in % of width per ms
        const angle = Math.asin(clamp((x - center) / amplitude, -1, 1));
        const passing = randomSide() > 0 ? angle : Math.PI - angle;   // Moving right or left at that moment
        return { center, amplitude, omega, phase: passing - omega * time };
    };

    const motionX = (motion, time) => motion.center + motion.amplitude * Math.sin(motion.omega * time + motion.phase);

    /**
     * Updates a bell's position at `time` (bell.x, used by the collisions) and where it is drawn
     * (visualX/visualY: during a flight it is on its way, not yet on its path)
     */
    const moveBell = (bell, time) => {
        if (bell.motion) bell.x = motionX(bell.motion, time);
        let x = bell.x, y = bell.y;
        if (bell.flight) {
            const u = clamp((time - bell.flight.start) / bell.flight.duration, 0, 1);
            const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;     // ease-in-out
            x = lerp(bell.flight.from.x, x, e);
            y = lerp(bell.flight.from.y, y, e);
            if (u >= 1) bell.flight = null;
        }
        if (x !== bell.visualX || y !== bell.visualY) {
            bell.visualX = x;
            bell.visualY = y;
            bell.el.style.left = `${x}%`;
            bell.el.style.bottom = `${y}%`;
        }
    };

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
    const boostTime = (rise, fraction) => {
        const discriminant = Math.sqrt(Math.max(boostSpeed * boostSpeed - 2 * gravity * rise, 0));
        const tUp = (boostSpeed - discriminant) / gravity;
        const tDown = (boostSpeed + discriminant) / gravity;
        return lerp(tUp, tDown, fraction);
    };

    const horizontalReach = (rise, fraction) =>
        Math.max(boostTime(rise, fraction) - reactionTime, 0) * horizontalSpeed * heightPerWidth;

    /** True if no live bell is too close to the given position */
    const isFreeSpot = (x, y) => bells.every(bell => {
        const dx = (bell.x - x) / heightPerWidth;            // Convert to % of height
        return Math.hypot(dx, bell.y - y) >= minBellDistance;
    });

    /**
     * Finds a spot reachable with a boost that starts at `from`
     * (the rabbit's bottom-center, or the bell the rabbit will touch).
     * The spot also says when (`time`, ms after the boost) the falling rabbit passes its height: the
     * rabbit can be under it before that, so a moving bell timed to pass by the spot at that moment
     * stays reachable (it meets the rabbit on the way down).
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
                time: boostTime(rise, 1),               // Falling through the spot's height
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

        // High up, the new bells move (faster and faster with the height)
        const height = state.y + skyPreviewOffset;
        const speed = bellSpeedAt(height);
        const now = simulationTime;                       // The boost starts at this very step
        // timed: passes by its spot exactly when the rabbit can be there; otherwise a random rhythm
        const motionFor = (spot, timed) => (speed === 0 ? null
            : timed ? bellMotion(speed, spot.x, now + spot.time) : bellMotion(speed, spot.x, now + Math.random() * 20000));

        // Each spot is filled right away, so the next one keeps its distance from it
        const fill = (spot, timed) => (flyingBells.length > 0
            ? flyBell(flyingBells.shift(), spot, group, motionFor(spot, timed))
            : spawnBell(origin, spot, group, motionFor(spot, timed)));

        const easyProfile = {
            rise: [20, lerp(30, 45, difficulty)],
            fraction: [0.05, lerp(0.25, 0.45, difficulty)],
        };
        const riskyProfile = {
            rise: [lerp(35, 45, difficulty), lerp(50, 70, difficulty)],
            fraction: [lerp(0.3, 0.5, difficulty), lerp(0.55, 0.8, difficulty)],
        };

        if (height >= twoBellsHeight) {
            // Two moving bells: one surely reachable, one that may or may not pass by in time
            fill(findReachableSpot(rabbitSpot, riskyProfile, firstSide), true);
            fill(findReachableSpot(rabbitSpot, easyProfile, -firstSide), false);
        } else {
            const easySpot = findReachableSpot(rabbitSpot, easyProfile, firstSide);
            fill(easySpot, true);
            const riskySpot = findReachableSpot(rabbitSpot, riskyProfile, -firstSide);
            fill(riskySpot, true);

            const anchor = Math.random() < 0.5 ? easySpot : riskySpot;
            fill(findReachableSpot(anchor, {
                rise: [lerp(25, 35, difficulty), lerp(40, 60, difficulty)],
                fraction: [lerp(0.2, 0.4, difficulty), lerp(0.5, 0.75, difficulty)],
            }, randomSide()), false);
        }

        flyingBells.forEach(dissolveBell);                 // Any extra (not expected) just dissolves
    };

    /** New bell at `spot`, revealed by a beam of light from `origin` and a small sparkle when it lights up */
    const spawnBell = (origin, spot, group, motion = null) => {
        const bell = createBell(spot.x, spot.y, group, bellLightDelay);
        if (motion) {
            // Moving bell: the beam chases it, so it bends
            bell.motion = motion;
            moveBell(bell, performance.now());
            drawCurvedBeam(origin, () => bellCenter(bell), { travel: bellLightDelay, fade: beamDuration - bellLightDelay });
        } else {
            drawBeam(origin, bellCenter(bell));
        }
        setTimeout(() => {
            const center = bellCenter(bell);
            if (bells.includes(bell)) burst(center.x, center.y, { count: 6, spread: 4, hue: 50, duration: 400 });
        }, bellLightDelay);
        return bell;
    };

    /** Existing bell flies to `spot` leaving a trail of light; it can be touched once it arrives */
    const flyBell = (bell, spot, group, motion = null) => {
        if (motion || bell.motion) return flyToMovingSpot(bell, spot, group, motion);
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

    /**
     * Flight to a moving spot (high up): the bell chases its new path, so the flight and its trail
     * bend. Drawn frame by frame (see moveBell); it can be touched once it arrives.
     */
    const flyToMovingSpot = (bell, spot, group, motion) => {
        const now = performance.now();
        const from = { x: bell.visualX ?? bell.x, y: bell.visualY ?? bell.y };
        bell.el.getAnimations().forEach(animation => animation.cancel());
        Object.assign(bell, {
            x: spot.x, y: spot.y, group, motion,
            activeAt: now + bellFlightTime,
            flight: { from, start: now, duration: bellFlightTime },
        });
        bells.push(bell);
        moveBell(bell, now);
        drawCurvedBeam(null, () => ({ x: bell.visualX, y: bell.visualY + bellSize / 2 }),
            { travel: bellFlightTime, fade: 200, follow: true });
        setTimeout(() => {
            const center = bellCenter(bell);
            if (bells.includes(bell)) burst(center.x, center.y, { count: 8, spread: 5, hue: 50, duration: 400 });
        }, bellFlightTime);
        return bell;
    };

    /**
     * Combo: a bell touched while the rabbit is still going up from the previous bell's boost
     * (before it starts losing height) continues the combo; any other bell starts a new one (1).
     * The counter shows from 2 on, at the top center, and fades when the rabbit starts to fall.
     */
    const comboDisplay = document.getElementById('combo');
    const comboCount = document.getElementById('combo-count');
    const countCombo = () => {
        const rising = state.jumpVelocity - gravity * state.jumpElapsed > 0;
        const fromABell = state.jumpVelocity === boostSpeed;
        state.combo = rising && fromABell ? state.combo + 1 : 1;
        state.maxCombo = Math.max(state.maxCombo, state.combo);
        if (state.combo >= 2) {
            comboCount.textContent = state.combo;
            comboDisplay.classList.add('visible');
            comboDisplay.animate([
                { transform: 'translateX(-50%) scale(1.45)' },
                { transform: 'translateX(-50%) scale(1)' },
            ], { duration: 320, easing: 'cubic-bezier(.2,1.6,.4,1)' });
        } else {
            comboDisplay.classList.remove('visible');
        }
    };

    /** The rabbit touched a bell: score, split it, update the other bells and boost the rabbit */
    const activateBell = (bell) => {
        state.bellsPoints += 1;
        countCombo();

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

    /**
     * True if a falling rabbit can still reach some bell below it: for each bell, the time left
     * until the rabbit falls past it, and how far it can move sideways in that time
     */
    const canReachABell = (now) => {
        const t = state.jumpElapsed;
        const velocity = state.jumpVelocity - gravity * t;            // Negative: falling
        const halfWidths = (rabbitSize + bellSize) / 2 * heightPerWidth;
        return bells.some(bell => {
            const drop = state.y - (bell.y - rabbitSize);             // Until the rabbit is below the bell
            if (drop < 0) return false;                               // Already passed it
            const timeLeft = (velocity + Math.sqrt(velocity * velocity + 2 * gravity * drop)) / gravity;
            const reach = (t) => halfWidths + t * horizontalSpeed * heightPerWidth;
            if (!bell.motion) return Math.abs(state.x - bell.x) <= reach(timeLeft);
            // A moving bell: can the rabbit be where it will be, at some moment before passing it?
            for (let k = 1; k <= 12; k++) {
                const t = timeLeft * k / 12;
                if (Math.abs(state.x - motionX(bell.motion, now + t)) <= reach(t)) return true;
            }
            return false;
        });
    };

    // Faces of the rabbit (sprites in assets/images), preloaded so the first swap doesn't flicker
    const FACES = ['boost', 'fall'];
    FACES.forEach(face => { new Image().src = `./assets/images/frog-${face}.png`; });
    const boostFaceTime = 450;            // ms of the "wow" face after touching a bell

    // Trails that show the speed: echoes of the frog left behind, fading out.
    //   - boost: golden echoes right after a bell pushes the frog up (stronger at first);
    //   - fall: pale "wind" echoes in free fall (stronger the faster it falls).
    const trailTime = 380;                // ms after a boost during which golden echoes are left
    const trailInterval = 35;             // ms between echoes
    let lastEchoAt = 0;

    const leaveTrail = (now, face) => {
        const boosting = state.isJumping && state.jumpVelocity === boostSpeed && state.jumpElapsed < trailTime;
        const falling = face === 'fall';
        if ((!boosting && !falling) || now - lastEchoAt < trailInterval) return;
        lastEchoAt = now;

        const speed = Math.abs(state.jumpVelocity - gravity * state.jumpElapsed);
        const strength = boosting
            ? 0.6 * (1 - state.jumpElapsed / trailTime) + 0.25
            : clamp(speed / boostSpeed, 0.15, 1) * 0.7;
        const echo = document.createElement('div');
        echo.className = boosting ? 'frog-echo' : 'frog-echo falling';
        echo.style.left = `${state.x}%`;
        echo.style.bottom = `${state.y}%`;
        world.appendChild(echo);
        echo.animate([
            { opacity: strength, transform: 'translateX(-50%) scale(1)' },
            { opacity: 0, transform: 'translateX(-50%) scale(0.75)' },
        ], { duration: 360, easing: 'ease-out' }).onfinish = () => echo.remove();
    };

    /** normal; boost: mouth open, just pushed up by a bell; fall: a bit desperate, no bell left to catch */
    const rabbitFace = (now) => {
        if (!state.isJumping) return 'normal';
        if (state.jumpVelocity === boostSpeed && state.jumpElapsed < boostFaceTime) return 'boost';
        const falling = state.jumpVelocity - gravity * state.jumpElapsed < 0;
        if (falling && state.bellsPoints > 0 && !canReachABell(now)) return 'fall';
        return 'normal';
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

    /** Best records on the title screen (hidden until there is one); a just-beaten one gets a "new!" badge */
    const readRecords = () => ({
        height: Math.floor(parseFloat(localStorage.getItem('heightRecord')) || 0),
        bells: parseInt(localStorage.getItem('bellsRecord')) || 0,
        combo: parseInt(localStorage.getItem('comboRecord')) || 0,
    });
    const showRecords = (newRecords = {}) => {
        const best = readRecords();
        heightRecordDisplay.textContent = best.height;
        bellsRecordDisplay.textContent = best.bells;
        comboRecordDisplay.textContent = best.combo >= 2 ? `×${best.combo}` : '–';
        heightRecordDisplay.parentElement.classList.toggle('new', !!newRecords.height);
        bellsRecordDisplay.parentElement.classList.toggle('new', !!newRecords.bells);
        comboRecordDisplay.parentElement.classList.toggle('new', !!newRecords.combo);
        records.hidden = best.height === 0 && best.bells === 0;
    };

    const hideCombo = () => comboDisplay.classList.remove('visible');

    /**
     * Resets the game to its initial state: saves records, clears bells,
     * puts the rabbit on the ground (where it landed) and creates the first bell
     */
    const resetGame = () => {
        // Save records (only for a real game: at least one bell)
        const played = state.bellsPoints > 0;
        const saveRecord = (key, value) => {
            const beaten = played && value > (parseFloat(localStorage.getItem(key)) || 0);
            if (beaten) localStorage.setItem(key, String(value));
            return beaten;
        };
        const newRecords = {
            height: saveRecord('heightRecord', +state.maxHeight.toFixed(2)),
            bells: saveRecord('bellsRecord', state.bellsPoints),
            combo: state.maxCombo >= 2 && saveRecord('comboRecord', state.maxCombo),
        };
        showRecords(newRecords);
        hideCombo();

        // Clear the bells
        bells.forEach(bell => bell.el.remove());
        bells = [];

        // Reset the rabbit and the scores (it stays where it landed: the next try starts from there)
        Object.assign(state, {
            y: 0, direction: 0, isJumping: false,
            jumpElapsed: 0, jumpStartY: 0, jumpVelocity: 0,
            bellsPoints: 0, maxHeight: 0, combo: 0, maxCombo: 0,
        });

        createBell(50, 20, ++nextGroup);                      // First bell
        waitForRelease = held.length > 0;                     // A held key/finger doesn't restart right away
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
        simulationTime = now;
        // --- Horizontal movement: the last direction pressed (key, finger or click) wins ---
        const move = horizontalSpeed * heightPerWidth * dt;
        const direction = inputDirection();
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
        bells.forEach(bell => { if (bell.motion) bell.x = motionX(bell.motion, now); });
        const isFalling = state.jumpVelocity - gravity * t < 0;
        const touched = bells.find(bell =>
            now >= bell.activeAt &&
            (!bell.expiring || isFalling) &&                 // Expiring bells only catch a falling rabbit
            touchesBell(bell));
        if (touched) activateBell(touched);
    };

    /**
     * The page around the game follows the sky: sunny on the ground, dusk around the sunset,
     * night when the sky goes black (sets --dusk and --night on <body>, see style.css)
     */
    let pageLight = null;
    const updatePage = (height) => {
        const smooth = (start, end) => {
            const t = clamp((height - start) / (end - start), 0, 1);
            return t * t * (3 - 2 * t);
        };
        const night = smooth(7500, 10500);
        const dusk = smooth(3500, 7000) * (1 - smooth(8500, 11000));
        const key = `${dusk.toFixed(2)} ${night.toFixed(2)}`;
        if (key === pageLight) return;
        pageLight = key;
        document.body.style.setProperty('--dusk', dusk.toFixed(2));
        document.body.style.setProperty('--night', night.toFixed(2));
    };

    /** Draws the current state */
    const render = (now) => {
        // Camera: keeps the rabbit at most at `cameraAnchor` % of the screen
        const cameraY = Math.max(0, state.y - cameraAnchor);
        world.style.transform = `translateY(${cameraY}%)`;

        bells.forEach(bell => { if (bell.motion || bell.flight) moveBell(bell, now); });
        updateCurvedBeams(now);

        const face = rabbitFace(now);
        if (state.combo >= 2 && state.jumpVelocity - gravity * state.jumpElapsed <= 0) hideCombo();   // Combo over
        if (rabbitEl.dataset.face !== face) rabbitEl.dataset.face = face;
        leaveTrail(now, face);
        rabbitEl.style.left = `${state.x}%`;
        rabbitEl.style.bottom = `${state.y}%`;
        rabbitEl.style.transform = state.direction === 0
            ? 'translateX(-50%)'
            : `translateX(-50%) rotate(${state.direction * 15}deg)`;

        // Title fades out as the rabbit goes up
        const height = state.y;
        title.style.opacity = height < 100 ? 1 - height / 100 : 0;
        title.classList.toggle('idle', !state.isJumping);     // Its buttons only work with the frog on the ground
        title.style.top = height < 100 ? `${30 - 15 * (height / 100)}%` : '0';

        // Sky (color, sun, moon, stars) follows the height
        const lightness = sky.update(height + skyPreviewOffset, now);
        landscape.update(cameraY + skyPreviewOffset, height + skyPreviewOffset, lightness, now);
        sound.setHeight(height + skyPreviewOffset);           // Music and bells sound further away up high
        container.classList.toggle('night', lightness < 45);   // Darker HUD chips on a dark sky
        updatePage(height + skyPreviewOffset);

        const heightText = String(Math.floor(state.maxHeight));
        const bellsText = String(state.bellsPoints);
        if (heightScore.textContent !== heightText) heightScore.textContent = heightText;
        if (bellsScore.textContent !== bellsText) bellsScore.textContent = bellsText;
        const comboText = String(state.maxCombo);
        if (comboScore.textContent !== comboText) comboScore.textContent = comboText;
        scorePanel.classList.toggle('visible', state.bellsPoints > 0);   // Hidden until the first bell
    };

    /** Main loop: simulates in small fixed-size steps, then draws */
    const frame = (now) => {
        const frameTime = lastFrameTime === null ? 0 : Math.min(now - lastFrameTime, maxFrameTime);
        lastFrameTime = now;

        // On the ground, pressing (or holding) a direction jumps that way
        if (held.length === 0) waitForRelease = false;
        if (!state.isJumping && held.length > 0 && !waitForRelease) startJump();

        let remaining = frameTime;
        while (state.isJumping && remaining > 0) {
            const dt = Math.min(remaining, maxStep);
            step(dt, now - remaining + dt);              // Each step at its own moment
            remaining -= dt;
        }

        render(now);
        requestAnimationFrame(frame);
    };

    // =====================================================================
    // Input
    // =====================================================================

    // Only two controls, the same everywhere: LEFT and RIGHT. On the ground, a direction also jumps.
    //   - Keyboard: A / D or the arrows.
    //   - Touch (or mouse): the left half of the screen is left, the right half is right, anywhere
    //     (the two buttons under the game on phones are just a guide). Sliding across the middle
    //     switches direction.
    // If several are held, the last one pressed wins.
    const controls = document.getElementById('controls');
    const KEY_DIRECTIONS = { a: -1, A: -1, ArrowLeft: -1, d: 1, D: 1, ArrowRight: 1 };

    const inputDirection = () => (held.length > 0 ? held[held.length - 1].direction : 0);

    /** Shows which control is pressed (the buttons under the game light up) */
    const showInput = () => {
        const direction = inputDirection();
        controls.dataset.pressed = direction < 0 ? 'left' : direction > 0 ? 'right' : '';
    };

    const press = (id, direction) => {
        held = held.filter(h => h.id !== id);
        held.push({ id, direction });
        showInput();
        // Jump right away (not on the next frame), so even a very quick tap hops
        if (!state.isJumping && !waitForRelease) startJump();
    };

    const release = (id) => {
        held = held.filter(h => h.id !== id);
        if (held.length === 0) waitForRelease = false;
        showInput();
    };

    const sideOf = (event) => (event.clientX < window.innerWidth / 2 ? -1 : 1);

    document.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;   // Left mouse button only
        press(`pointer${event.pointerId}`, sideOf(event));
    });

    document.addEventListener('pointermove', (event) => {
        const id = `pointer${event.pointerId}`;
        const entry = held.find(h => h.id === id);
        if (entry && entry.direction !== sideOf(event)) {
            entry.direction = sideOf(event);
            showInput();
        }
    });

    const releasePointer = (event) => release(`pointer${event.pointerId}`);
    document.addEventListener('pointerup', releasePointer);
    document.addEventListener('pointercancel', releasePointer);

    document.addEventListener('keydown', (event) => {
        const key = event.key;
        if (key in KEY_DIRECTIONS) {
            event.preventDefault();
            if (!event.repeat) press(key.toLowerCase(), KEY_DIRECTIONS[key]);
        } else if (key === 'm' || key === 'M') {
            sound.toggleMute();
        }
    });

    document.addEventListener('keyup', (event) => {
        if (event.key in KEY_DIRECTIONS) release(event.key.toLowerCase());
    });

    // Switching apps or tabs: forget everything held (its key/finger up may never arrive)
    window.addEventListener('blur', () => { held = []; showInput(); });

    // Long-press on mobile would otherwise open the context menu
    document.addEventListener('contextmenu', (event) => event.preventDefault());

    // Keep width/height conversions right when the screen rotates or the window is resized
    window.addEventListener('resize', updateProportions);

    // --- Start ---
    updateProportions();
    resetGame();
    requestAnimationFrame(frame);
});
