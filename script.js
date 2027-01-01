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
    //   - So there are never more than 5 bells on screen (plus a bought rescue bell).
    //   - Bells touched while still rising build a combo, and each combo bell
    //     launches the frog higher (see comboBoostFactor).
    //   - Falling with no bell in reach, the frog may trade bells for a rescue
    //     bell under it, in slow motion (see maybeOfferRescue).
    // =====================================================================

    // --- Physics ---
    const jumpSpeed = 0.15;               // Upward speed of a jump from the ground (% of height per ms)
    const boostFactor = 2;                // Multiplier applied to the jump speed when a bell is touched
    const baseBoostSpeed = jumpSpeed * boostFactor;   // Boost of a lone bell (combo 1); combos launch higher:
    const comboBoostStep = 0.12;          // +12% launch speed per combo bell beyond the first...
    const comboBoostCap = 1.5;            // ...up to 1.5x (reached at combo 6), so a long combo flies, not escapes
    /** Launch-speed multiplier of a combo: combo 1 = 1, combo 2 = 1.12, combo 5 = 1.48, combo 6+ = 1.5 */
    const comboBoostFactor = (combo) => Math.min(comboBoostCap, 1 + comboBoostStep * Math.max(combo - 1, 0));
    const boostSpeedForCombo = (combo) => baseBoostSpeed * comboBoostFactor(combo);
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
    const maxBoostRise = (speed) => speed * speed / (2 * gravity);   // How high (%) a boost at `speed` can take the rabbit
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

    // --- Rescue offer (see maybeOfferRescue) ---
    const rescueBaseCost = 50;            // First rescue of a game costs 50 bells, the next 100, then 150...
    const rescueOfferTime = 5000;         // Real ms to decide, while the fall runs in slow motion
    const rescueSlowMotion = 0.15;        // The simulation runs at this fraction of real time during the offer
    const rescueBellDrop = 6;             // The rescue bell appears this far (%) below the frog: close enough
                                          // that even steering away the whole way, the frog still lands on it

    // --- Start ---
    const startX = 30;                    // The frog starts on the left: the first bell is up to the right,
                                          // so the player discovers that pressing right jumps right

    // --- Game state ---
    const state = {
        x: startX,                        // Rabbit horizontal center (% of width)
        y: 0,                             // Rabbit bottom (% of height above the ground)
        direction: 0,                     // -1 moving left, 1 moving right, 0 still
        lastFacing: 0,                    // Most recent horizontal direction in the air (-1 or 1; 0 on ground)
        isJumping: false,
        jumpElapsed: 0,                   // Time since the current jump (or boost) started (ms)
        jumpStartY: 0,                    // Height where the current jump started
        jumpVelocity: 0,                  // Upward speed when the current jump started
        bellsPoints: 0,                   // Bells in hand: touched minus spent on rescues (the score, and the record)
        bellsTouched: 0,                  // Bells touched this game, never spent: drives the difficulty, and
                                          // tells a game in progress from hopping around before the first bell
        rescuesUsed: 0,                   // Rescues bought this game (each next one costs 50 more)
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
    let simulationTime = 0;               // Game clock (ms): advances only by simulated time, so slow motion
                                          // slows the bells' swing and their activation together with the frog.
                                          // (Visual effects still run on real time: they are only decoration.)
    let openingPhase = 'loading';         // Opening screen: loading -> ready -> revealing -> done (once per page load)
    let rescueOffer = null;               // Open rescue offer: { cost, expiresAt (real time) }, or null
    let rescueOfferedThisFall = false;    // One offer per fall: declining or letting it expire ends it for that fall
    // --- DOM Element References ---
    const container = document.getElementById('container');
    const world = document.getElementById('world');
    const rabbitEl = document.getElementById('rabbit');
    const frog = createFrog(rabbitEl);    // Vector frog (frog.js): poses crossfade/squash, no sprite swaps
    const frogReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const bellsScore = document.getElementById('bells-score');
    const heightScore = document.getElementById('height-score');
    const comboScore = document.getElementById('combo-score');
    const scorePanel = document.getElementById('score');
    const title = document.getElementById('title');
    const records = document.getElementById('records');
    const heightRecordDisplay = document.querySelector('#height-record .record-value');
    const bellsRecordDisplay = document.querySelector('#bells-record .record-value');
    const comboRecordDisplay = document.querySelector('#combo-record .record-value');
    const lastGameDisplay = document.getElementById('last-game');
    const lastHeightDisplay = document.getElementById('last-height');
    const lastBellsDisplay = document.getElementById('last-bells');
    const lastComboDisplay = document.getElementById('last-combo');
    const rescueModal = document.getElementById('rescue');
    const rescueText = document.getElementById('rescue-text');
    const rescueBarFill = document.getElementById('rescue-bar-fill');
    const rescueAcceptButton = document.getElementById('rescue-accept');
    const rescueDeclineButton = document.getElementById('rescue-decline');
    const bellClouds = document.getElementById('bell-clouds');
    const titleCard = document.querySelector('.title-card');
    const openingStatus = document.getElementById('opening-status');
    const openingText = document.getElementById('opening-text');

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
    let lastDaylight = -1;                 // Last --daylight written (see render())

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
     * Sparks from a touched bell: a little firework pop reaching about two
     * bell diameters out from the bell's centre, drawn on one screen-space
     * canvas from a fixed pool of pre-allocated particles.
     *
     * Economy, on purpose (this runs on weak phones):
     *   - no DOM element per particle, and no allocation per burst beyond a
     *     colour string per particle;
     *   - at most sparkPoolSize sparks alive, however fast bells are touched
     *     (a full pool recycles its oldest slots round-robin);
     *   - updateSparks() is called from render() but returns at once when
     *     nothing is alive, so an idle frame costs one comparison;
     *   - no shadowBlur: the glow is a second, larger, fainter circle, and
     *     additive blending ('lighter') makes it shine on the dark sky.
     * Sparks live in world coordinates, so they scroll with the camera like
     * the bell they came from; by day their alpha is lower, so they do not
     * wash out against the pale sky.
     */
    const comboHues = [45, 18, 338, 272, 205, 158, 92];   // Gold -> coral -> pink -> violet -> blue -> mint -> lime
                                          // (the combo trail's palette; combo sparks borrow a hue from it)
    const sparkCanvas = document.getElementById('sparks');
    const sparkCtx = sparkCanvas.getContext('2d');
    const sparkPoolSize = 120;            // Hard cap on live sparks
    const sparkPool = Array.from({ length: sparkPoolSize }, () => ({
        active: false, x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 0, size: 0, alpha: 0, color: '',
    }));
    let sparkAlive = 0;
    let sparkCursor = 0;                  // Next pool slot to (re)use
    let sparkLastDraw = null;             // Real time of the last spark frame (null: none drawn)
    let sparkWidth = 0, sparkHeight = 0;  // Canvas size in logical px

    /** Matches the canvas resolution to its size on screen (DPR capped at 2, like the stars) */
    const resizeSparks = () => {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        sparkWidth = sparkCanvas.clientWidth;
        sparkHeight = sparkCanvas.clientHeight;
        sparkCanvas.width = Math.round(sparkWidth * dpr);
        sparkCanvas.height = Math.round(sparkHeight * dpr);
        sparkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        sparkLastDraw = null;             // The resize cleared the bitmap: redraw next frame
    };
    window.addEventListener('resize', resizeSparks);
    resizeSparks();

    /**
     * Throws one burst from a touched bell's centre, spreading to roughly
     * 6% of the screen height (about two bell diameters) before fading.
     * @param {number} x - % of width
     * @param {number} y - % of height (world)
     * @param {boolean} expiring - purple bell (purple sparks) or yellow (golden)
     * @param {number|null} accentHue - combo trail hue mixed into a few sparks, or null
     * @param {number|null} count - sparks to throw (default: the touch burst);
     *                              the yellow -> purple turn asks for a smaller one
     * @param {number} speedScale - reach multiplier (the turn's burst stays close)
     */
    const burstSparks = (x, y, expiring, accentHue = null, count = null, speedScale = 1) => {
        count ??= accentHue === null ? 16 : 18;   // A combo burst is a touch fuller
        const daylight = lastDaylight < 0 ? 1 : clamp(lastDaylight, 0, 1);
        const alpha = lerp(1, 0.55, daylight);         // Full glow at night, gentler by day
        for (let i = 0; i < count; i++) {
            const spark = sparkPool[sparkCursor];
            sparkCursor = (sparkCursor + 1) % sparkPoolSize;
            if (!spark.active) sparkAlive++;
            const angle = Math.random() * Math.PI * 2;
            // % of height per second, before drag; sqrt bias puts most sparks
            // in the outer shell of the pop instead of clustering at the centre
            const speed = (11.5 + 8.5 * Math.sqrt(Math.random())) * speedScale;
            const accent = accentHue !== null && i % 4 === 3;
            const hue = accent ? accentHue
                : expiring ? randomBetween(262, 284) : randomBetween(38, 52);
            const light = accent ? 72 : expiring ? randomBetween(68, 80) : randomBetween(62, 76);
            spark.active = true;
            spark.x = x;
            spark.y = y;
            // vx in % of width, vy in % of height: the heightPerWidth factor
            // keeps the burst round on screen instead of stretched sideways
            spark.vx = Math.cos(angle) * speed * heightPerWidth;
            spark.vy = Math.sin(angle) * speed;
            spark.age = 0;
            spark.life = randomBetween(500, 750);
            spark.size = randomBetween(1.5, 2.8);       // Logical px, core radius
            spark.alpha = alpha;
            spark.color = `hsl(${hue.toFixed(0)} 100% ${light.toFixed(0)}%)`;
        }
    };

    /** Advances and draws the live sparks; costs one comparison when there are none */
    const updateSparks = (now, cameraY) => {
        if (sparkAlive === 0) return;
        const dt = sparkLastDraw === null ? 16 : Math.min(now - sparkLastDraw, 50);
        sparkLastDraw = now;
        const seconds = dt / 1000;
        const drag = Math.exp(-2.4 * seconds);        // Sparks rush out, then hang and fall
        sparkCtx.clearRect(0, 0, sparkWidth, sparkHeight);
        sparkCtx.globalCompositeOperation = 'lighter';
        for (const spark of sparkPool) {
            if (!spark.active) continue;
            spark.age += dt;
            if (spark.age >= spark.life) {
                spark.active = false;
                sparkAlive--;
                continue;
            }
            spark.vx *= drag;
            spark.vy = spark.vy * drag - 5 * seconds; // Light gravity (% of height per second^2)
            spark.x += spark.vx * seconds;
            spark.y += spark.vy * seconds;
            const screenX = spark.x / 100 * sparkWidth;
            const screenY = sparkHeight - (spark.y - cameraY) / 100 * sparkHeight;
            if (screenX < -8 || screenX > sparkWidth + 8 || screenY < -8 || screenY > sparkHeight + 8) continue;
            const fade = Math.pow(1 - spark.age / spark.life, 1.4);
            sparkCtx.fillStyle = spark.color;
            sparkCtx.globalAlpha = spark.alpha * fade * 0.28;   // Halo
            sparkCtx.beginPath();
            sparkCtx.arc(screenX, screenY, spark.size * 3.2, 0, Math.PI * 2);
            sparkCtx.fill();
            sparkCtx.globalAlpha = spark.alpha * fade;          // Core
            sparkCtx.beginPath();
            sparkCtx.arc(screenX, screenY, spark.size, 0, Math.PI * 2);
            sparkCtx.fill();
            sparkCtx.fillStyle = '#fff8e0';                     // White-hot centre
            sparkCtx.globalAlpha = spark.alpha * fade * 0.85;
            sparkCtx.beginPath();
            sparkCtx.arc(screenX, screenY, spark.size * 0.45, 0, Math.PI * 2);
            sparkCtx.fill();
        }
        sparkCtx.globalAlpha = 1;
        sparkCtx.globalCompositeOperation = 'source-over';
        if (sparkAlive === 0) {
            // Last spark died: leave a clean canvas and go back to costing nothing
            sparkCtx.clearRect(0, 0, sparkWidth, sparkHeight);
            sparkLastDraw = null;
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
        // Start the swing mid-cycle at a random point, so bells don't ring in unison
        el.firstChild.style.animationDelay = `${-Math.random() * 1.4}s`;
        el.style.left = `${x}%`;
        el.style.bottom = `${y}%`;
        world.appendChild(el);

        el.animate([
            { scale: 0, opacity: 0 },
            { scale: 1.5, opacity: 1, offset: 0.5 },
            { scale: 1, opacity: 1 },
        ], { delay: lightDelay, duration: 300, easing: 'ease-out', fill: 'backwards' });

        // activeAt is on the game clock, like the swing: slow motion delays both together
        const bell = { x, y, group, el, activeAt: simulationTime + lightDelay, expiring: false };
        bells.push(bell);
        return bell;
    };

    const removeBell = (bell) => {
        bells = bells.filter(other => other !== bell);
    };

    /**
     * Bell has one round left: it gets a different color (see .expiring in style.css).
     * It catches the rabbit rising or falling alike — Bernard's call, in test: the
     * yellow bells now fly to their new spots when a purple one is touched, so the
     * player can follow each bell with their eyes and there is no old confusion of
     * bells vanishing and respawning elsewhere. Touched rising, it builds the combo
     * like any other bell.
     */
    const markExpiring = (bell, animateTurn = true) => {
        if (bell.expiring) return;        // Already purple: never replays the turn
        bell.expiring = true;
        if (!animateTurn) {
            // Born purple (the rescue bell): no turn to show, and no colour
            // transition from yellow either — it simply is purple
            bell.el.classList.add('expiring', 'born-expiring');
            return;
        }
        // The turn itself (Bernard's ask, reinforced after the first version
        // read as almost imperceptible): the bell does a little spin — a coin
        // flip around its vertical axis, scaleX following a cosine through
        // profile (0) to mirrored (-1) and back, so it turns a full turn and
        // lands as itself. The colour swaps while it is edge-on: the filter
        // transition is delayed just past the first profile (see
        // .turning-purple .bell-sprite), the classic transformation trick, so
        // the bell that swings back into view is already purple. A purple
        // ring expands (.turning-purple::after) and a few small purple sparks
        // pop. The flip animates the sprite's individual `scale` property, so
        // it composes with the swing (transform rotate) instead of fighting
        // it, and with the parent's pop-in/dissolve scale. scaleY stretches
        // at each profile and the whole bell swells a touch mid-turn, so the
        // spin reads even at bell size.
        bell.el.classList.add('expiring', 'turning-purple');
        const center = bellCenter(bell);
        burstSparks(center.x, center.y, true, null, 7, 0.55);
        bell.el.firstChild.animate([
            { scale: '1 1' },
            { scale: '0.75 1.12', offset: 0.125 },
            { scale: '0 1.3', offset: 0.25 },        // Edge-on: the colour swaps here
            { scale: '-0.75 1.12', offset: 0.375 },
            { scale: '-1.16 1.16', offset: 0.5 },    // Mirrored, swollen a touch
            { scale: '-0.75 1.12', offset: 0.625 },
            { scale: '0 1.3', offset: 0.75 },        // Edge-on again, already purple
            { scale: '0.75 1.12', offset: 0.875 },
            { scale: '1 1' },
        ], { duration: 600, easing: 'linear' })
            .onfinish = () => bell.el.classList.remove('turning-purple');
    };

    /** Bell runs out of time and dissolves */
    const dissolveBell = (bell) => {
        removeBell(bell);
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
    const boostTime = (rise, fraction, speed) => {
        const discriminant = Math.sqrt(Math.max(speed * speed - 2 * gravity * rise, 0));
        const tUp = (speed - discriminant) / gravity;
        const tDown = (speed + discriminant) / gravity;
        return lerp(tUp, tDown, fraction);
    };

    const horizontalReach = (rise, fraction, speed) =>
        Math.max(boostTime(rise, fraction, speed) - reactionTime, 0) * horizontalSpeed * heightPerWidth;

    /** True if no live bell is too close to the given position */
    const isFreeSpot = (x, y) => bells.every(bell => {
        const dx = (bell.x - x) / heightPerWidth;            // Convert to % of height
        return Math.hypot(dx, bell.y - y) >= minBellDistance;
    });

    /**
     * Finds a spot reachable with a boost of `speed` that starts at `from`
     * (the rabbit's bottom-center, or the bell the rabbit will touch).
     * The spot also says when (`time`, ms after the boost) the falling rabbit passes its height: the
     * rabbit can be under it before that, so a moving bell timed to pass by the spot at that moment
     * stays reachable (it meets the rabbit on the way down).
     * @param {object} profile - { rise: [min, max], fraction: [min, max] }, rises written for the
     *                           base boost: they scale with speed² (like the height a boost reaches),
     *                           so a combo launch meets its bells at the same point of the arc,
     *                           only higher and further, instead of flying past bells placed for combo 1
     * @param {number} preferredSide - -1 left, 1 right
     * @param {number} speed - launch speed of the boost that will start at `from`
     */
    const findReachableSpot = (from, profile, preferredSide, speed) => {
        const riseScale = (speed / baseBoostSpeed) ** 2;
        let spot;
        for (let attempt = 0; attempt < 10; attempt++) {
            const rise = Math.min(randomBetween(...profile.rise) * riseScale, maxBoostRise(speed) * 0.85);
            const reach = horizontalReach(rise, randomBetween(...profile.fraction), speed);

            // Try the preferred side first (the other one if crowded), flip if it would leave the screen
            let side = attempt < 5 ? preferredSide : -preferredSide;
            const target = from.x + side * reach;
            if (target < edgeMargin || target > 100 - edgeMargin) side = -side;

            spot = {
                x: clamp(from.x + side * reach, edgeMargin, 100 - edgeMargin),
                y: from.y + rise,
                time: boostTime(rise, 1, speed),        // Falling through the spot's height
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
    const splitBell = (origin, flyingBells = [], boostSpeed = baseBoostSpeed) => {
        // Difficulty follows every bell ever touched this game, not the bells in hand:
        // spending bells on a rescue must not make the game easier again
        const difficulty = Math.min(state.bellsTouched / difficultyRampBells, 1);
        const group = ++nextGroup;
        const rabbitSpot = { x: state.x, y: state.y };
        const firstSide = randomSide();

        // High up, the new bells move (faster and faster with the height)
        const height = state.y + skyPreviewOffset;
        const bellSpeed = bellSpeedAt(height);
        const now = simulationTime;                       // The boost starts at this very step
        // timed: passes by its spot exactly when the rabbit can be there; otherwise a random rhythm
        const motionFor = (spot, timed) => (bellSpeed === 0 ? null
            : timed ? bellMotion(bellSpeed, spot.x, now + spot.time) : bellMotion(bellSpeed, spot.x, now + Math.random() * 20000));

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

        // Easy and risky are placed for the launch the frog is getting right now (combo included).
        // The bonus is placed for the base boost, on purpose: from its anchor bell the frog may
        // launch with the next combo (touched going up) or with a plain boost (touched falling,
        // combo reset), and only the smaller launch is guaranteed, so the bonus stays reachable
        // either way; a combo launch just meets it on the way down instead of on the way up.
        if (height >= twoBellsHeight) {
            // Two moving bells: one surely reachable, one that may or may not pass by in time
            fill(findReachableSpot(rabbitSpot, riskyProfile, firstSide, boostSpeed), true);
            fill(findReachableSpot(rabbitSpot, easyProfile, -firstSide, boostSpeed), false);
        } else {
            const easySpot = findReachableSpot(rabbitSpot, easyProfile, firstSide, boostSpeed);
            fill(easySpot, true);
            const riskySpot = findReachableSpot(rabbitSpot, riskyProfile, -firstSide, boostSpeed);
            fill(riskySpot, true);

            const anchor = Math.random() < 0.5 ? easySpot : riskySpot;
            fill(findReachableSpot(anchor, {
                rise: [lerp(25, 35, difficulty), lerp(40, 60, difficulty)],
                fraction: [lerp(0.2, 0.4, difficulty), lerp(0.5, 0.75, difficulty)],
            }, randomSide(), baseBoostSpeed), false);
        }

        flyingBells.forEach(dissolveBell);                 // Any extra (not expected) just dissolves
    };

    /** New bell at `spot`, revealed by a beam of light from `origin` when it lights up */
    const spawnBell = (origin, spot, group, motion = null) => {
        const bell = createBell(spot.x, spot.y, group, bellLightDelay);
        if (motion) {
            // Moving bell: the beam chases it, so it bends
            bell.motion = motion;
            moveBell(bell, simulationTime);
            drawCurvedBeam(origin, () => bellCenter(bell), { travel: bellLightDelay, fade: beamDuration - bellLightDelay });
        } else {
            drawBeam(origin, bellCenter(bell));
        }
        return bell;
    };

    /** Existing bell flies to `spot` leaving a trail of light; it can be touched once it arrives */
    const flyBell = (bell, spot, group, motion = null) => {
        if (motion || bell.motion) return flyToMovingSpot(bell, spot, group, motion);
        const from = bellCenter(bell);
        const offsetX = (bell.x - spot.x) / 100 * container.clientWidth;      // Where it was, seen from
        const offsetY = (spot.y - bell.y) / 100 * container.clientHeight;     // the new spot (px)

        bell.el.getAnimations().forEach(animation => animation.cancel());     // e.g. still popping in
        Object.assign(bell, { x: spot.x, y: spot.y, group, activeAt: simulationTime + bellFlightTime });
        bell.el.style.left = `${spot.x}%`;
        bell.el.style.bottom = `${spot.y}%`;
        bells.push(bell);

        bell.el.animate([
            { translate: `${offsetX}px ${offsetY}px` },
            { translate: '0px 0px' },
        ], { duration: bellFlightTime, easing: 'ease-in-out' });

        const center = bellCenter(bell);
        drawBeam(from, center, bellFlightTime / beamTravel);                  // Trail arrives with the bell
        return bell;
    };

    /**
     * Flight to a moving spot (high up): the bell chases its new path, so the flight and its trail
     * bend. Drawn frame by frame (see moveBell); it can be touched once it arrives.
     */
    const flyToMovingSpot = (bell, spot, group, motion) => {
        const now = simulationTime;                       // Game clock, like every bell timing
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
        return bell;
    };

    /**
     * Combo: a bell touched while the rabbit is still going up from the previous bell's boost
     * (before it starts losing height) continues the combo; any other bell starts a new one (1).
     * The counter shows from 2 on, at the top center, and stays through the apex and the
     * whole fall: it only goes away when a bell touched falling breaks the combo (here)
     * or the game ends (resetGame). Flying above every bell mid-combo is exactly when the
     * player needs to know the combo is still alive — and where to fall (see the cloud).
     */
    const comboDisplay = document.getElementById('combo');
    const comboCount = document.getElementById('combo-count');
    // The current arc came from a bell (any combo launch is at least the base boost,
    // and a hop from the ground is slower than that)
    const fromBellBoost = () => state.jumpVelocity >= baseBoostSpeed;
    const countCombo = () => {
        const rising = state.jumpVelocity - gravity * state.jumpElapsed > 0;
        const fromABell = fromBellBoost();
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

    /**
     * Speech clouds with a bell in each, low on the screen: while a combo is
     * running (x2 or more) and the frog is in the air, EVERY available bell
     * below the screen gets its own little cloud, lined up horizontally with
     * it, tail pointing down — even when other bells are on screen (those need
     * no cloud; they are already there). So the player can choose where to
     * fall to keep the combo instead of being steered to a single bell. The
     * little bell inside turns purple for an expiring bell. Depth reads by
     * opacity and stacking: the highest bell's cloud is fully opaque and in
     * front, and clouds fade the further their bell sits below the highest
     * one (fully faded 75% of a screen below it), so overlapping clouds still
     * sort themselves out. A cloud pops in fast, rising and growing like a
     * little balloon inflating, only when it appears (or changes bell);
     * repositioning never re-pops it. Clouds vanish instantly — no exit
     * animation — when their bell reaches the screen, the combo breaks, or a
     * rescue offer opens (the card owns the bottom of the screen then, and a
     * fatal fall has broken the combo anyway).
     *
     * Which bells count: a bell still flying to its spot after a rescue is not
     * available yet — its destination is set but it is not there, and pointing
     * at the destination would lie about where it is. A bell whose beam is
     * still travelling (activeAt in the future) already sits at its destination,
     * so it counts as available even before it lights up. A bell on screen
     * gets no cloud, lit or not: it is already where the player can see it
     * (or is about to light up there).
     *
     * The clouds are a fixed pool (there are never more than five bells),
     * created once here and only repositioned by render() — no DOM churn.
     */
    const bellCloudPool = Array.from({ length: 5 }, () => {
        const cloud = document.createElement('div');
        cloud.className = 'bell-cloud';
        cloud.innerHTML = '<span class="bell-cloud-bell"></span><span class="bell-cloud-tail"></span>';
        bellClouds.appendChild(cloud);
        return cloud;
    });
    let bellCloudKey = null;              // Last cloud state drawn, so render() only writes on change
    const bellCloudShown = bellCloudPool.map(() => null);   // Bell each pooled cloud currently points at
    const hideBellClouds = () => {
        bellCloudPool.forEach((cloud, index) => {
            cloud.classList.remove('visible');
            bellCloudShown[index] = null;
        });
        bellCloudKey = '';
    };
    const updateBellClouds = (cameraY) => {
        const below = [];                 // Available bells under the screen, highest last
        for (const bell of bells) {
            if (!bell.flight && bell.y - cameraY + bellSize <= 0) below.push(bell);
        }
        below.sort((a, b) => a.y - b.y);  // Lowest first: drawn first, faded most, behind
        const show = state.combo >= 2 && state.isJumping && !rescueOffer && below.length > 0;
        const highestY = show ? below[below.length - 1].y : 0;
        const key = show
            ? below.map(bell => `${bell.x.toFixed(2)},${(highestY - bell.y).toFixed(1)},${bell.expiring}`).join(' ')
            : '';
        if (key === bellCloudKey) return;
        bellCloudKey = key;
        bellCloudPool.forEach((cloud, index) => {
            const bell = show ? below[index] : null;
            const entering = !!bell && bellCloudShown[index] !== bell;
            bellCloudShown[index] = bell;
            cloud.classList.toggle('visible', !!bell);
            if (!bell) return;
            if (entering) {
                // Pop in like a notification: rise from below growing like a
                // little balloon, quick but slow enough to see it arrive, with
                // a gentle overshoot before settling. Only on entry (or a
                // change of bell) — plain repositioning below never re-triggers
                // it, and leaving is instant (no transition on .bell-cloud), so
                // a pop still running when the cloud hides is cancelled here
                // before the next one.
                cloud.getAnimations().forEach(animation => animation.cancel());
                cloud.animate([
                    { transform: 'translateX(-50%) translateY(calc(2 * var(--u))) scale(0.4)' },
                    { transform: 'translateX(-50%) translateY(calc(-0.18 * var(--u))) scale(1.07)', offset: 0.75 },
                    { transform: 'translateX(-50%) translateY(0) scale(1)' },
                ], { duration: 520, easing: 'cubic-bezier(.3,.65,.4,1)' });
            }
            // Keep the whole cloud inside the frame near the walls; the tail slides
            // sideways instead, so it still points at the bell's exact x
            const center = clamp(bell.x, 6, 94);
            cloud.style.left = `${center}%`;
            cloud.style.setProperty('--tail-offset', `${(bell.x - center).toFixed(2)}cqw`);
            // Highest bell opaque and in front; 75% of a screen below it, fully faded
            cloud.style.setProperty('--cloud-opacity', clamp(1 - (highestY - bell.y) / 75, 0.35, 1).toFixed(3));
            cloud.style.zIndex = index + 1;
            cloud.classList.toggle('expiring', bell.expiring);
        });
    };

    /** The rabbit touched a bell: score, split it, update the other bells and boost the rabbit */
    const activateBell = (bell) => {
        state.bellsPoints += 1;
        state.bellsTouched += 1;
        rescueOfferedThisFall = false;                    // A new arc: a later fall may be offered a rescue again
        countCombo();
        const boostSpeed = boostSpeedForCombo(state.combo);   // The combo launches higher (see comboBoostFactor)

        // Yellow bells play a note of the bell melody; expiring ones play the rescue sound.
        // A combo adds its own rising note on top, so a long combo is heard climbing.
        if (bell.expiring) sound.purpleBell();
        else sound.yellowBell();
        if (state.combo >= 2) sound.combo(state.combo);

        const center = bellCenter(bell);
        // A contained firework from the touched bell (golden, or purple for an
        // expiring/rescue bell; a combo mixes in a hue from the trail palette)
        burstSparks(center.x, center.y, bell.expiring,
            state.combo >= 2 ? comboHues[(state.combo - 2) % comboHues.length] : null);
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

        splitBell(center, flyingBells, boostSpeed);

        // Boost from the current height, at the combo's launch speed
        state.jumpElapsed = 0;
        state.jumpStartY = state.y;
        state.jumpVelocity = boostSpeed;
    };

    /**
     * True if a falling rabbit can still reach some bell below it: for each bell, the time left
     * until the rabbit falls past it, and how far it can move sideways in that time.
     * `now` is on the game clock, so a moving bell's future places match the simulation
     * (in slow motion the frog and the bells crawl together, and the answer stays true to both).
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

    // Frog poses (frog.js). The state logic is Bernard's pose system: idle
    // breathing on the ground, side jumps following vertical speed, a joyful
    // boost, a scared flailing fall, and reaching for a bell just out of reach.
    const boostFaceTime = 450;            // ms of the joyful boost pose after touching a bell
    const apexVelocityThreshold = 0.055;  // |vy| below this shows the floating apex pose
    const reachMaxGap = 13;               // Max vertical gap (%) above frog top to trigger reach
    const reachMaxMiss = 11;              // Max shortfall (%) below a bell's bottom that counts as near miss
    const reachSideMargin = 8;            // Extra horizontal tolerance (% of width) around a bell above
    const reachVelocityMax = 0.14;        // Starts reaching as the frog nears the peak from below...
    const reachVelocityMin = -0.085;      // ...and returns to jump-down shortly after passing it

    // Trails that show the speed: echoes of the frog left behind, fading out.
    //   - boost: golden echoes right after a bell pushes the frog up (stronger at first),
    //     turning multicoloured while a combo runs (each echo the next hue of the palette);
    //   - fall: pale "wind" echoes in free fall (stronger the faster it falls).
    const trailTime = 380;                // ms after a boost during which golden echoes are left
    const trailInterval = 35;             // ms between echoes
    let lastEchoAt = 0;
    let comboEchoCount = 0;

    const leaveTrail = (now, face) => {
        const boosting = state.isJumping && fromBellBoost() && state.jumpElapsed < trailTime;
        const falling = face === 'fall';
        if ((!boosting && !falling) || now - lastEchoAt < trailInterval) return;
        lastEchoAt = now;

        const speed = Math.abs(state.jumpVelocity - gravity * state.jumpElapsed);
        const strength = boosting
            ? 0.6 * (1 - state.jumpElapsed / trailTime) + 0.25
            : clamp(speed / baseBoostSpeed, 0.15, 1) * 0.7;
        const echo = document.createElement('div');
        const flip = falling ? 1 : (state.lastFacing < 0 ? -1 : 1);
        const inCombo = boosting && state.combo >= 2;
        echo.className = boosting ? (inCombo ? 'frog-echo combo' : 'frog-echo') : 'frog-echo falling';
        if (inCombo) {
            // One custom property per echo: the gradient and the glow read it (see style.css),
            // so colouring the trail costs no extra filter or animation
            echo.style.setProperty('--echo-hue', comboHues[comboEchoCount++ % comboHues.length]);
        }
        echo.style.left = `${state.x}%`;
        echo.style.bottom = `${state.y}%`;
        world.appendChild(echo);
        echo.animate([
            { opacity: strength, transform: `translateX(-50%) scaleX(${flip}) scale(1)` },
            { opacity: 0, transform: `translateX(-50%) scaleX(${flip}) scale(0.75)` },
        ], { duration: 360, easing: 'ease-out' }).onfinish = () => echo.remove();
    };

    /**
     * True when the frog approaches a bell from below with insufficient impulse
     * to reach it: the reaching pose (effort face, sweat drop) around the apex.
     * Also returns how hard it is stretching, 0..1, for the sweat drop.
     */
    const reachStretch = (velocity) => {
        if (velocity > reachVelocityMax || velocity < reachVelocityMin) return 0;
        const apexY = state.jumpStartY + (state.jumpVelocity * state.jumpVelocity) / (2 * gravity);
        const maxFrogTop = apexY + rabbitSize;
        const frogTop = state.y + rabbitSize;
        const halfWidths = (rabbitSize + bellSize) / 2 * heightPerWidth;
        let best = 0;
        for (const bell of bells) {
            if (bell.flight) continue;
            const gap = bell.y - frogTop;
            if (gap <= 0 || gap > reachMaxGap) continue;
            const shortfall = bell.y - maxFrogTop;
            if (shortfall <= 0 || shortfall > reachMaxMiss) continue;
            if (Math.abs(state.x - bell.x) > halfWidths + reachSideMargin) continue;
            // Stretch peaks as the frog nears its apex under the bell
            best = Math.max(best, 1 - Math.abs(velocity) / reachVelocityMax);
        }
        return best;
    };

    /** Current frog pose: idle | boost | combo | fall | reach | jump-up | jump-apex | jump-down */
    const rabbitFace = (now) => {
        if (!state.isJumping) return 'idle';
        const velocity = state.jumpVelocity - gravity * state.jumpElapsed;
        // In a combo (x2+) the frog climbs wide-eyed with excitement,
        // intensifying with the counter (frog.js); a lone bell (x1) keeps
        // the closed-eyes boost face. Near the apex a bell just out of
        // reach still wins the face -- effort is the more useful signal
        if (state.combo >= 2 && fromBellBoost() && velocity > 0 &&
            !(state.jumpElapsed >= boostFaceTime && reachStretch(velocity) > 0))
            return 'combo';
        if (fromBellBoost() && state.jumpElapsed < boostFaceTime) return 'boost';
        if (velocity < 0 && state.bellsTouched > 0 && !canReachABell(now)) return 'fall';
        if (reachStretch(velocity) > 0) return 'reach';
        if (velocity > apexVelocityThreshold) return 'jump-up';
        if (velocity < -apexVelocityThreshold) return 'jump-down';
        return 'jump-apex';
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
    /** The last finished game (height, final bells, best combo), or null before the first one */
    const readLastGame = () => {
        try {
            const last = JSON.parse(localStorage.getItem('lastGame'));
            return last && Number.isFinite(last.height) ? last : null;
        } catch {
            return null;                                  // A corrupted entry is just no last game
        }
    };
    const showRecords = (newRecords = {}) => {
        const best = readRecords();
        heightRecordDisplay.textContent = best.height;
        bellsRecordDisplay.textContent = best.bells;
        comboRecordDisplay.textContent = best.combo >= 2 ? `×${best.combo}` : '–';
        heightRecordDisplay.parentElement.classList.toggle('new', !!newRecords.height);
        bellsRecordDisplay.parentElement.classList.toggle('new', !!newRecords.bells);
        comboRecordDisplay.parentElement.classList.toggle('new', !!newRecords.combo);
        records.hidden = best.height === 0 && best.bells === 0;
        const last = readLastGame();
        lastGameDisplay.hidden = !last;                   // Nothing to show before the first game
        if (last) {
            lastHeightDisplay.textContent = last.height;
            lastBellsDisplay.textContent = last.bells;
            lastComboDisplay.textContent = last.combo;
        }
    };

    const hideCombo = () => {
        comboDisplay.classList.remove('visible');
        hideBellClouds();                                 // No combo, no clouds pointing at the next bells
    };

    // =====================================================================
    // Rescue offer: falling with no bell in reach, the frog may trade bells
    // for a purple bell right under it. The fall crawls in slow motion
    // while the player decides (5 real seconds, see frame()); one offer
    // per fall, and each rescue bought makes the next one 50 bells dearer.
    // =====================================================================

    const rescueCost = () => rescueBaseCost * (state.rescuesUsed + 1);

    const closeRescueOffer = () => {
        rescueOffer = null;                               // Slow motion ends with the offer, however it ends
        rescueModal.hidden = true;
        rescueModal.classList.remove('urgent');
        rescueAcceptButton.blur();                        // So Space keeps its meaning afterwards
        rescueDeclineButton.blur();
    };

    const acceptRescue = () => {
        if (!rescueOffer) return;                         // Already answered (button + key together)
        const { cost } = rescueOffer;
        closeRescueOffer();
        state.bellsPoints -= cost;                        // Paid at once; the record will be the final count
        state.rescuesUsed += 1;
        // A purple (expiring) bell right under the frog, active at once and in its own group,
        // so touching it follows the normal purple flow (the yellow bells fly to the new spots).
        // Same x and only rescueBellDrop below: canReachABell sees it, so no new offer opens
        // for this fall, and the falling frog is guaranteed to land on it.
        const bell = createBell(state.x, Math.max(0, state.y - rescueBellDrop), ++nextGroup);
        markExpiring(bell, false);        // Born purple: no turn animation
    };

    const declineRescue = () => {
        if (rescueOffer) closeRescueOffer();              // rescueOfferedThisFall stays: no second offer this fall
    };

    /**
     * Opens the offer when the fall is certainly fatal and the frog can pay for it.
     * Called from step(), so it opens the moment the last bell slips out of reach,
     * not a frame later. `now` is real time: the 5 seconds to decide are real,
     * even though the fall itself crawls.
     */
    const maybeOfferRescue = (now) => {
        if (rescueOffer || rescueOfferedThisFall || !state.isJumping) return;
        if (state.bellsTouched === 0) return;             // No game in progress yet (hopping by the first bell)
        if (state.jumpVelocity - gravity * state.jumpElapsed >= 0) return;   // Only while falling
        const cost = rescueCost();
        if (state.bellsPoints < cost) return;             // Can't pay: the fall is just a fall
        if (canReachABell(simulationTime)) return;        // A bell can still save the frog for free
        rescueOffer = { cost, expiresAt: now + rescueOfferTime };
        rescueOfferedThisFall = true;
        rescueText.textContent = `Você está caindo! Trocar ${cost} sinos por um sino de resgate?`;
        rescueAcceptButton.textContent = `Trocar ${cost} 🔔`;
        rescueBarFill.style.transform = 'scaleX(1)';
        rescueModal.classList.remove('urgent');
        rescueModal.hidden = false;
    };

    /** Counts the offer down in real time: empties the bar, pulses in the last second, expires */
    const updateRescueOffer = (now) => {
        if (!rescueOffer) return;
        const remaining = rescueOffer.expiresAt - now;
        if (remaining <= 0) {
            closeRescueOffer();                           // Expired: same as declining, no re-offer this fall
            return;
        }
        rescueBarFill.style.transform = `scaleX(${remaining / rescueOfferTime})`;
        rescueModal.classList.toggle('urgent', remaining <= 1000);
    };

    // The modal's taps are answers, not steering: they must not reach the document's
    // pointerdown, which would turn them into a direction (see Input below)
    rescueModal.addEventListener('pointerdown', (event) => event.stopPropagation());
    rescueAcceptButton.addEventListener('click', acceptRescue);
    rescueDeclineButton.addEventListener('click', declineRescue);

    /**
     * Resets the game to its initial state: saves records, clears bells,
     * puts the rabbit on the ground (where it landed) and creates the first bell
     */
    const resetGame = () => {
        // Save records (only for a real game: at least one bell touched, even if every
        // bell in hand was spent on rescues). The bells record is the final count.
        const played = state.bellsTouched > 0;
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
        if (played) {                                     // The game just finished, shown by the records
            localStorage.setItem('lastGame', JSON.stringify({
                height: Math.floor(state.maxHeight),
                bells: state.bellsPoints,
                combo: state.maxCombo,
            }));
        }
        showRecords(newRecords);
        hideCombo();
        closeRescueOffer();                               // The fall may have ended with the offer still open
        rescueOfferedThisFall = false;

        // Clear the bells
        bells.forEach(bell => bell.el.remove());
        bells = [];

        // Reset the rabbit and the scores (it stays where it landed: the next try starts from there)
        Object.assign(state, {
            y: 0, direction: 0, lastFacing: 0, isJumping: false,
            jumpElapsed: 0, jumpStartY: 0, jumpVelocity: 0,
            bellsPoints: 0, bellsTouched: 0, rescuesUsed: 0,
            maxHeight: 0, combo: 0, maxCombo: 0,
        });

        createBell(50, 20, ++nextGroup);                      // First bell
        waitForRelease = held.length > 0;                     // A held key/finger doesn't restart right away
    };

    const startJump = () => {
        if (state.isJumping) return;
        state.isJumping = true;
        state.lastFacing = inputDirection() || 1;
        state.jumpElapsed = 0;
        state.jumpStartY = 0;
        state.jumpVelocity = jumpSpeed;
        sound.jump();
    };

    /** Puts the rabbit back on the ground where it is, keeping the bells as they are */
    const land = () => {
        state.y = 0;
        state.direction = 0;
        state.lastFacing = 0;
        state.isJumping = false;
        rescueOfferedThisFall = false;
    };

    /**
     * Advances the simulation by `dt` game milliseconds. `now` is real time, only used
     * to start the rescue offer's real-time countdown; everything simulated (frog, bell
     * swing, bell activation) runs on the game clock, so slow motion slows it all together.
     */
    const step = (dt, now) => {
        simulationTime += dt;
        // --- Horizontal movement: the last direction pressed (key, finger or click) wins ---
        const move = horizontalSpeed * heightPerWidth * dt;
        const direction = inputDirection();
        state.x = clamp(state.x + direction * move, 0, 100);
        state.direction = direction;
        if (direction !== 0) state.lastFacing = direction;

        // --- Vertical movement (projectile motion since the jump/boost started) ---
        state.jumpElapsed += dt;
        const t = state.jumpElapsed;
        state.y = state.jumpStartY + state.jumpVelocity * t - 0.5 * gravity * t * t;

        if (state.y < 0) {                                   // Back on the ground
            if (state.bellsTouched === 0) land();            // Game hasn't started yet: just hop around
            else resetGame();                                // Game over (even with 0 bells in hand, after a rescue)
            return;
        }
        state.maxHeight = Math.max(state.maxHeight, state.y);

        // --- Bells ---
        bells.forEach(bell => { if (bell.motion) bell.x = motionX(bell.motion, simulationTime); });
        const isFalling = state.jumpVelocity - gravity * t < 0;
        if (!isFalling) rescueOfferedThisFall = false;       // Going up again: the next fall is a new fall
        const touched = bells.find(bell =>
            simulationTime >= bell.activeAt &&
            touchesBell(bell));                              // Purple bells catch rising too (see markExpiring)
        if (touched) activateBell(touched);
        else maybeOfferRescue(now);                          // A certainly fatal fall may be bought back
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

    /** Draws the current state (`now` is real time; the simulation itself is on the game clock) */
    const render = (now) => {
        updateRescueOffer(now);                           // The offer's countdown runs in real time

        // Camera: keeps the rabbit at most at `cameraAnchor` % of the screen
        const cameraY = Math.max(0, state.y - cameraAnchor);
        world.style.transform = `translateY(${cameraY}%)`;

        bells.forEach(bell => { if (bell.motion || bell.flight) moveBell(bell, simulationTime); });   // Game clock: slow motion slows them too
        updateCurvedBeams(now);

        const face = rabbitFace(simulationTime);
        updateBellClouds(cameraY);                        // Combo counter stays up; clouds point down if needed
        updateSparks(now, cameraY);                       // No-op unless a bell was just touched
        if (rabbitEl.dataset.face !== face) rabbitEl.dataset.face = face;
        const velocity = state.isJumping ? state.jumpVelocity - gravity * state.jumpElapsed : 0;
        frog.update(face, {
            now, velocity,
            stretch: face === 'reach' ? Math.max(0.35, reachStretch(velocity)) : 1,
            combo: state.combo,
            reducedMotion: frogReducedMotion,
        });
        leaveTrail(now, face);
        rabbitEl.style.left = `${state.x}%`;
        rabbitEl.style.bottom = `${state.y}%`;
        // Front poses (idle/fall/reach) never flip; side poses keep the most
        // recent direction, with a small tilt while steering that way
        const frontPose = face === 'idle' || face === 'fall' || face === 'reach';
        rabbitEl.style.transform = frontPose
            ? 'translateX(-50%)'
            : `translateX(-50%) scaleX(${state.lastFacing < 0 ? -1 : 1}) rotate(${state.direction === 0 ? 0 : 6}deg)`;

        // Title fades out as the rabbit goes up (but stands perfectly still
        // through the opening and its reveal: see the Opening section)
        const height = state.y;
        if (openingPhase === 'done') {
            title.style.opacity = height < 100 ? 1 - height / 100 : 0;
            title.style.top = height < 100 ? `${30 - 15 * (height / 100)}%` : '0';
        } else {
            title.style.opacity = 1;
        }
        title.classList.toggle('idle', !state.isJumping);     // Its buttons only work with the frog on the ground

        // Sky (color, sun, moon, stars) follows the height
        const lightness = sky.update(height + skyPreviewOffset, now);
        landscape.update(cameraY + skyPreviewOffset, height + skyPreviewOffset, lightness, now);
        sound.setHeight(height + skyPreviewOffset);           // Music and bells sound further away up high
        container.classList.toggle('night', lightness < 45);   // Darker HUD chips on a dark sky
        // Bells adapt to the sky: --daylight is 1 on the bright day sky (cream plate
        // behind each bell) and 0 once it is dark enough for the glow to carry them
        // (see .bell in style.css)
        const daylight = Math.min(1, Math.max(0, (lightness - 35) / 45));
        if (Math.abs(daylight - lastDaylight) > 0.002) {
            lastDaylight = daylight;
            container.style.setProperty('--daylight', daylight.toFixed(3));
        }
        updatePage(height + skyPreviewOffset);

        const heightText = String(Math.floor(state.maxHeight));
        const bellsText = String(state.bellsPoints);
        if (heightScore.textContent !== heightText) heightScore.textContent = heightText;
        if (bellsScore.textContent !== bellsText) bellsScore.textContent = bellsText;
        const comboText = String(state.maxCombo);
        if (comboScore.textContent !== comboText) comboScore.textContent = comboText;
        scorePanel.classList.toggle('visible', state.bellsTouched > 0);   // Hidden until the first bell (stays up at 0 after a rescue)
    };

    /** Main loop: simulates in small fixed-size steps, then draws */
    const frame = (now) => {
        const frameTime = lastFrameTime === null ? 0 : Math.min(now - lastFrameTime, maxFrameTime);
        lastFrameTime = now;

        // On the ground, pressing (or holding) a direction jumps that way
        if (held.length === 0) waitForRelease = false;
        if (!state.isJumping && held.length > 0 && !waitForRelease) startJump();

        // Slow motion while a rescue is on offer: the fall crawls, the countdown doesn't
        let remaining = frameTime * (rescueOffer ? rescueSlowMotion : 1);
        while (state.isJumping && remaining > 0) {
            const dt = Math.min(remaining, maxStep);
            step(dt, now);
            remaining -= dt;
        }

        render(now);
        requestAnimationFrame(frame);
    };

    // =====================================================================
    // Opening screen (once per page load)
    //
    // A full screen of its own, no game frame and no controls band: only
    // the title, tagline and records composed on the cream, prompt low on
    // the screen, while fonts, sprites, scenery and the music buffers load
    // behind them (the audio context is prepared suspended;
    // OfflineAudioContext needs no gesture). Last Game, the control hints
    // and Share wait hidden. The frame is born at its final layout size and
    // scaled up by transform to cover the screen (see measureOpening), so
    // nothing rebuilds; the title is counter-scaled to compose on the full
    // screen. When everything is ready the loading line becomes "Press any
    // button"; that press is consumed by the opening (never a jump) and the
    // frame forms — scale settling to 1, furniture fading in, controls
    // rising — as frog and scenery fade in and the already-rendered music
    // fades in with them, the title riding the frame in one continuous
    // motion. The title card grows smoothly when Last Game/hints/Share
    // return, anchored so the growth goes downwards. After the reveal the
    // game is exactly as it always was, and the opening never returns.
    // =====================================================================

    const openingRevealMs = 900;          // Scene fade (and master volume fade)
    const openingCardMs = 650;            // Title card growing to its new size
    const openingTimeoutMs = 6000;        // Nobody waits longer than this for the prompt
    const openingMinMs = 450;             // A breath of loading, even from cache
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cardAnimationTimer = null;

    /**
     * Changes the title card's content, animating its size from the old box
     * to the new one (FLIP): no layout jump, and because the title block is
     * anchored by its top (see setupOpening), the card only grows downwards.
     */
    const animateCard = (change, duration = openingCardMs) => {
        clearTimeout(cardAnimationTimer);
        titleCard.style.transition = 'none';
        titleCard.style.width = '';
        titleCard.style.height = '';
        titleCard.style.overflow = '';
        const from = titleCard.getBoundingClientRect();
        // While the frame is still settling from its opening cover scale, the
        // card's rect is its layout box times that scale: divide it back out,
        // so the explicit sizes below are layout sizes and the growth rides
        // the frame's own motion instead of fighting it
        const visualScale = titleCard.offsetWidth > 0 ? from.width / titleCard.offsetWidth : 1;
        change();
        const to = titleCard.getBoundingClientRect();
        if (reducedMotion || (Math.abs(to.width - from.width) < 1 && Math.abs(to.height - from.height) < 1)) return;
        titleCard.style.width = `${from.width / visualScale}px`;
        titleCard.style.height = `${from.height / visualScale}px`;
        titleCard.style.overflow = 'hidden';
        void titleCard.offsetWidth;                        // Commit the starting box
        titleCard.style.transition = `width ${duration}ms cubic-bezier(0.22, 1, 0.36, 1), height ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        titleCard.style.width = `${to.width / visualScale}px`;
        titleCard.style.height = `${to.height / visualScale}px`;
        cardAnimationTimer = setTimeout(() => {
            // Release the explicit size gently: the FLIP target was measured
            // through the frame/title scales (and offsetWidth rounds), so the
            // explicit box can sit a fraction of a pixel off the natural one,
            // and dropping it in one frame reads as a blink at the very end
            // of the reveal. Glide the last fraction, then let go.
            const held = titleCard.getBoundingClientRect();
            titleCard.style.transition = 'none';
            titleCard.style.width = '';
            titleCard.style.height = '';
            const natural = titleCard.getBoundingClientRect();
            const scaleNow = natural.width > 0 ? held.width / Math.max(titleCard.offsetWidth, 1) : 1;
            if (Math.abs(natural.width - held.width) < 0.05
                && Math.abs(natural.height - held.height) < 0.05) {
                titleCard.style.transition = '';
                titleCard.style.overflow = '';
                return;
            }
            titleCard.style.width = `${held.width / scaleNow}px`;
            titleCard.style.height = `${held.height / scaleNow}px`;
            void titleCard.offsetWidth;
            titleCard.style.transition = 'width 180ms ease-out, height 180ms ease-out';
            titleCard.style.width = `${natural.width / scaleNow}px`;
            titleCard.style.height = `${natural.height / scaleNow}px`;
            cardAnimationTimer = setTimeout(() => {
                titleCard.style.transition = '';
                titleCard.style.width = '';
                titleCard.style.height = '';
                titleCard.style.overflow = '';
            }, 230);
        }, duration + 50);
    };

    /** Everything the opening waits for, each piece allowed to fail quietly */
    const openingLoad = () => {
        const settle = (promise) => Promise.resolve(promise).catch(() => {});
        const fonts = document.fonts
            ? settle(Promise.all([
                document.fonts.load('700 40px Fredoka'),
                document.fonts.load('500 40px Fredoka'),
                document.fonts.load('40px Schoolbell'),
                document.fonts.ready,
            ]))
            : Promise.resolve();
        const images = Promise.all([
            './assets/images/bell.png',
        ].map((src) => settle(new Promise((resolve) => {
            const image = new Image();
            image.onload = image.onerror = resolve;
            image.src = src;
            if (image.decode) image.decode().then(resolve, resolve);
        }))));
        // The scenery is built synchronously at startup; two frames let it lay
        // out and paint (invisible) so the reveal never shows a half-built scene
        const scenery = new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const audio = settle(sound.prepare());             // Music + nature buffers, pre-rendered
        const all = Promise.all([fonts, images, scenery, audio]);
        const timeout = new Promise((resolve) => setTimeout(resolve, openingTimeoutMs));
        const minimum = new Promise((resolve) => setTimeout(resolve, openingMinMs));
        return Promise.all([Promise.race([all, timeout]), minimum]);
    };

    const openingReady = () => {
        if (openingPhase !== 'loading') return;
        openingPhase = 'ready';
        const coarse = window.matchMedia('(hover: none) and (pointer: coarse)').matches;
        // The prompt sits outside the card, so becoming ready changes no
        // layout: the bell stills and the text starts breathing in place
        openingStatus.classList.add('ready');
        openingText.textContent = coarse ? 'Tap to start' : 'Press any button';
    };

    /** The revealing press: the frame forms, scene and frog fade in, music with them, card grows back */
    const revealOpening = () => {
        if (openingPhase !== 'ready') return;
        openingPhase = 'revealing';
        document.body.classList.remove('opening');
        document.body.classList.add('revealing');
        sound.reveal(openingRevealMs / 1000);
        // The prompt bows out, then Last Game / hints / Share return and the
        // card grows smoothly to hold them (they fade in as it grows)
        openingStatus.animate(
            [{ opacity: 1 }, { opacity: 0 }],
            { duration: reducedMotion ? 0 : 250, easing: 'ease-out', fill: 'forwards' },
        ).onfinish = () => {
            animateCard(() => {
                openingStatus.remove();
                document.body.classList.add('card-returned');   // Last Game/hints/Share join, card grows
            });
            titleCard.querySelectorAll('.last-game:not([hidden]), .hint, .share').forEach((el) => {
                if (getComputedStyle(el).display !== 'none' && !reducedMotion) {
                    el.animate(
                        [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
                        { duration: 550, easing: 'ease-out' },
                    );
                }
            });
        };
        // Cleanup waits for EVERY transition, controls included (theirs run
        // 0.12s late, so they land at reveal+1020ms): removing 'revealing'
        // early cancels them mid-flight and snaps opacity/transform to the
        // base values — a blink right as the frame settles. The title gets
        // a tiny FLIP too: its opening anchor was measured before the fonts
        // landed, so the stylesheet's resting place can sit ~1px off, and
        // handing over in one frame jumps the whole title block.
        setTimeout(() => {
            const logoBefore = title.querySelector('.logo').getBoundingClientRect();
            document.body.classList.remove('revealing', 'card-returned');
            title.style.top = '';                          // Back to the stylesheet's anchor
            title.style.transform = '';
            for (const name of ['--opening-scale', '--opening-frame-top',
                '--opening-title-counter', '--opening-title-shift']) {
                document.body.style.removeProperty(name);
            }
            openingPhase = 'done';
            if (!reducedMotion) {
                const logoAfter = title.querySelector('.logo').getBoundingClientRect();
                const dx = logoBefore.x - logoAfter.x;
                const dy = logoBefore.y - logoAfter.y;
                if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
                    const base = getComputedStyle(title).transform;
                    const m = new DOMMatrixReadOnly(base === 'none' ? undefined : base);
                    title.animate([
                        { transform: `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e + dx}, ${m.f + dy})` },
                        { transform: base },
                    ], { duration: 220, easing: 'ease-out' });
                }
            }
        }, reducedMotion ? 50 : openingRevealMs + 320);
    };

    /**
     * Measures the final frame and derives the opening's full-screen pose:
     * the cover scale that stretches the frame over the whole viewport, and
     * the title's counter-scale/shift so it composes on that full screen
     * (a touch larger than final, upper area, never wider than the screen).
     * Measured with the opening class briefly off (same frame, nothing
     * paints in between); the results land in CSS variables the stylesheet
     * animates back to nothing at the reveal.
     */
    const measureOpening = () => {
        document.body.classList.add('measuring');
        document.body.classList.remove('opening', 'revealing');
        const frame = container.getBoundingClientRect();
        const logo = title.querySelector('.logo').getBoundingClientRect();
        const titleBox = title.getBoundingClientRect();
        const anchorPercent = (logo.top - frame.top) / frame.height * 100;
        const scale = Math.max(window.innerWidth / frame.width, window.innerHeight / frame.height) * 1.02;
        // Title at opening: up to ~18% larger than final, capped by screen
        // width and by leaving the lower screen to the prompt
        const titleScale = Math.max(0.8, Math.min(
            1.18,
            window.innerWidth * 0.92 / titleBox.width,
            window.innerHeight * 0.56 / Math.max(titleBox.height, 1),
        ));
        const desiredLogoTop = Math.min(window.innerHeight * 0.17, Math.max(56, window.innerHeight * 0.12));
        // The scaled frame's top sits at the screen top, so the logo would
        // land at (logo offset in frame) * scale; shift is in layout px,
        // which the frame scale then multiplies
        const shift = (desiredLogoTop - (logo.top - frame.top) * scale) / scale;
        document.body.style.setProperty('--opening-scale', scale.toFixed(4));
        document.body.style.setProperty('--opening-frame-top', `${frame.top}px`);
        document.body.style.setProperty('--opening-title-counter', (titleScale / scale).toFixed(4));
        document.body.style.setProperty('--opening-title-shift', `${shift.toFixed(1)}px`);
        title.style.top = `${anchorPercent}%`;
        document.body.classList.add('opening');
        void document.body.offsetWidth;                    // Settle invisible before transitions return
        document.body.classList.remove('measuring');
    };

    const setupOpening = () => {
        measureOpening();
        openingLoad().then(openingReady);
    };

    // The opening eats every press until it has revealed: loading presses do
    // nothing, the ready press reveals, and none of them ever jump or steer.
    // Capture phase, so mute/share/steering never see the revealing press.
    document.addEventListener('pointerdown', (event) => {
        if (openingPhase !== 'loading' && openingPhase !== 'ready') return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        if (openingPhase === 'ready') revealOpening();
    }, { capture: true });

    document.addEventListener('keydown', (event) => {
        if (openingPhase !== 'loading' && openingPhase !== 'ready') return;
        if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (openingPhase === 'ready' && !event.repeat) revealOpening();
    }, { capture: true });

    // A resize during the opening re-derives the full-screen pose for the
    // new viewport; mid-reveal it settles the frame at once (the timers in
    // revealOpening still finish the phase). Either way the explicit card
    // size is dropped and layout settles clean.
    window.addEventListener('resize', () => {
        if (openingPhase === 'done') return;
        clearTimeout(cardAnimationTimer);
        titleCard.style.transition = '';
        titleCard.style.width = '';
        titleCard.style.height = '';
        titleCard.style.overflow = '';
        if (openingPhase === 'loading' || openingPhase === 'ready') {
            measureOpening();
        } else if (openingPhase === 'revealing') {
            document.body.classList.add('measuring');
            void document.body.offsetWidth;
            document.body.classList.remove('measuring');
        }
    });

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
        // Rescue offer: Enter/Space buys it, Esc lets the frog fall. The direction keys
        // keep steering (in slow motion) and never answer the offer by accident.
        if (rescueOffer && (key === 'Enter' || key === ' ')) {
            event.preventDefault();
            if (!event.repeat) acceptRescue();
        } else if (rescueOffer && key === 'Escape') {
            event.preventDefault();
            declineRescue();
        } else if (key in KEY_DIRECTIONS) {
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

    // No browser zoom gestures: this is a fixed-screen game, and on iPhone a
    // fast double tap on the bottom controls made Safari double-tap-zoom and
    // stay zoomed. touch-action: none (style.css) is the first layer; these
    // handlers are the second, because iOS Safari ignores
    // maximum-scale/user-scalable. Game input rides on pointer events, which
    // fire before the touch events, so cancelling the touch defaults neither
    // delays nor eats a hop. Real buttons (mute/share/rescue) are exempt from
    // the touch cancelling so their click always lands; touch-action: none
    // and the dblclick/gesture guards still cover them.
    const isButtonTarget = (event) =>
        event.target instanceof Element && event.target.closest('button') !== null;
    for (const type of ['touchstart', 'touchmove', 'touchend']) {
        document.addEventListener(type, (event) => {
            if (!isButtonTarget(event)) event.preventDefault();
        }, { passive: false });
    }
    document.addEventListener('dblclick', (event) => event.preventDefault());
    // Safari's proprietary pinch events
    for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
        document.addEventListener(type, (event) => event.preventDefault(), { passive: false });
    }

    // Keep width/height conversions right when the screen rotates or the window is resized
    window.addEventListener('resize', updateProportions);

    // --- Start ---
    updateProportions();
    resetGame();                                           // Records on the card, first bell placed
    setupOpening();                                        // Title + records while everything loads
    requestAnimationFrame(frame);
});
