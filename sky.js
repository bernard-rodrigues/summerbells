/**
 * Sky background, driven by the frog's height (same unit as the "Height" score:
 * 1 = 1% of the screen height).
 *
 *   0      -> 10000 : sky color fades from pale blue (almost white) to black
 *   0      -> 9500  : the sun sets along an arc, from the top-center out through the bottom-left
 *                      (yellow -> orange/red, a bit bigger as it goes down)
 *   7500   -> 12500 : the moon rises along the mirrored arc, from the bottom-right to the top-center
 *   10000  -> 15000 : stars appear, more and more as the frog climbs
 *   12500+          : occasional shooting stars, more frequent the higher it gets
 *
 * Everything here is background: it is fixed to the screen (not to the world),
 * with a slow parallax for the stars.
 *
 * Usage: const sky = createSky(container); ...; sky.update(height, now) every frame.
 */
function createSky(container) {
    // --- Milestones (height) ---
    const SKY_BLACK = 10000;              // Sky is completely black from here on
    const SKY_LIGHTNESS_START = 91;       // Pale blue at the ground, almost white; the step to black is gentler
    const SUNSET_END = 9500;              // Sun is gone below the screen
    const MOON_START = 7500;              // Moon starts rising
    const MOON_END = 12500;               // Moon reaches its highest point
    const STARS_START = 10000;            // First stars
    const STARS_FULL = 15000;             // All stars visible
    const SHOOTING_START = 12500;         // Shooting stars may appear
    const SHOOTING_FULL = 20000;          // Shooting stars at their most frequent

    // --- Stars ---
    const STAR_COUNT = 180;
    const STAR_FADE = 400;                // Height over which each star fades in
    const STAR_PARALLAX = 0.0002;         // Screen heights the stars move per unit of height climbed
    const STAR_COLORS = ['#ffffff', '#ffffff', '#fff4d6', '#dbe8ff'];

    // --- Elements (see #sky in index.html) ---
    const sun = document.getElementById('sun');
    const moon = document.getElementById('moon');
    const canvas = document.getElementById('stars');
    const ctx = canvas.getContext('2d');

    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const lerp = (a, b, t) => a + (b - a) * t;
    const randomBetween = (min, max) => min + Math.random() * (max - min);
    const progress = (value, start, end) => clamp((value - start) / (end - start), 0, 1);
    const lightnessAt = (height) => height < SKY_BLACK ? SKY_LIGHTNESS_START * (1 - height / SKY_BLACK) : 0;

    // Each star appears at its own height, so they show up gradually (more of them near the end)
    const stars = Array.from({ length: STAR_COUNT }, () => ({
        x: Math.random(),                                  // 0..1 of the width
        y: Math.random() * 1.1,                            // 0..1.1 of the height (wraps, see drawStars)
        radius: 0.5 + Math.pow(Math.random(), 2) * 1.5,    // Mostly small, a few bigger ones
        appearAt: STARS_START + Math.pow(Math.random(), 1.3) * (STARS_FULL - STARS_START),
        twinkleSpeed: 0.001 + Math.random() * 0.003,
        phase: Math.random() * Math.PI * 2,
        color: STAR_COLORS[Math.floor(Math.random() * STAR_COLORS.length)],
    }));

    let shootingStars = [];
    let nextShootingStarAt = null;
    let canvasIsEmpty = true;
    let lastHeight = null;

    /** Matches the canvas resolution to its size on screen (sharp on high-DPI phones) */
    const resize = () => {
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(canvas.clientWidth * dpr);
        canvas.height = Math.round(canvas.clientHeight * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        lastHeight = null;                                 // Force a full redraw
    };
    window.addEventListener('resize', resize);
    resize();

    // --- Sun and moon ---

    // Sun and moon travel on the same ellipse, centered horizontally, with its center just below
    // the screen. Angle 90° is the top-center of the screen, 180° the bottom-left edge, 0° the bottom-right.
    const ORBIT = { centerX: 50, centerTop: 110, radiusX: 45, radiusY: 91 };   // % of the screen

    /** Places an element on the orbit at the given angle (degrees) */
    const placeOnOrbit = (element, angleDegrees) => {
        const angle = angleDegrees * Math.PI / 180;
        element.style.left = `${ORBIT.centerX + ORBIT.radiusX * Math.cos(angle)}%`;
        element.style.top = `${ORBIT.centerTop - ORBIT.radiusY * Math.sin(angle)}%`;
    };

    /** Where the sun and the moon are at a height (shared by the live sky and the snapshots) */
    const skyAt = (height) => {
        // Sun: from the top-center down the left side of the arc; slowly at first, then faster,
        // changing color as it sets. Still low on the screen while the moon starts rising (7500-9000).
        const sunset = progress(height, 0, SUNSET_END);
        const sunsetEased = sunset * sunset;
        // Moon: the mirrored path, from the bottom-right up to the top-center, slowing down near the top
        const moonrise = progress(height, MOON_START, MOON_END);
        return {
            lightness: lightnessAt(height),
            sun: { visible: sunset < 1, angle: lerp(90, 180, sunsetEased), hue: lerp(52, 10, sunsetEased), scale: lerp(1, 1.35, sunset) },
            moon: { visible: moonrise > 0, angle: lerp(0, 90, 1 - Math.pow(1 - moonrise, 2)), opacity: progress(height, MOON_START, MOON_START + 800) },
        };
    };

    const updateSunAndMoon = (height) => {
        const { sun: s, moon: m } = skyAt(height);
        sun.style.display = s.visible ? '' : 'none';
        placeOnOrbit(sun, s.angle);
        sun.style.setProperty('--sun-hue', s.hue.toFixed(1));
        sun.style.transform = `translate(-50%, -50%) scale(${s.scale.toFixed(3)})`;

        moon.style.display = m.visible ? '' : 'none';
        placeOnOrbit(moon, m.angle);
        moon.style.opacity = m.opacity.toFixed(3);
    };

    // --- Stars and shooting stars (canvas) ---

    /** Time (ms) until the next shooting star: shorter the higher the frog is */
    const shootingStarInterval = (height) =>
        lerp(7000, 2000, progress(height, SHOOTING_START, SHOOTING_FULL)) * randomBetween(0.5, 1.5);

    const spawnShootingStar = (now) => {
        const direction = Math.random() < 0.5 ? -1 : 1;
        const angle = randomBetween(0.25, 0.6);           // Radians below the horizon
        shootingStars.push({
            x: randomBetween(0.15, 0.85),                  // Start (fraction of width / height)
            y: randomBetween(0.05, 0.5),
            dx: direction * Math.cos(angle),
            dy: Math.sin(angle),
            speed: randomBetween(0.0008, 0.0014),          // Screen heights per ms
            length: randomBetween(0.08, 0.16),             // Trail length (screen heights)
            start: now,
            life: randomBetween(600, 1000),
        });
    };

    const updateShootingStars = (height, now) => {
        if (height < SHOOTING_START) {
            nextShootingStarAt = null;
        } else if (nextShootingStarAt === null) {
            nextShootingStarAt = now + shootingStarInterval(height);
        } else if (now >= nextShootingStarAt) {
            spawnShootingStar(now);
            nextShootingStarAt = now + shootingStarInterval(height);
        }
        shootingStars = shootingStars.filter(star => now - star.start < star.life);
    };

    const drawStars = (height, now) => {
        const width = canvas.clientWidth;
        const screenHeight = canvas.clientHeight;
        const scale = screenHeight / 800;                  // Star sizes follow the screen size
        ctx.clearRect(0, 0, width, screenHeight);

        for (const star of stars) {
            const fade = clamp((height - star.appearAt) / STAR_FADE, 0, 1);
            if (fade === 0) continue;

            // Slow parallax: stars drift down as the frog climbs, wrapping around off-screen
            const y = (((star.y + height * STAR_PARALLAX) % 1.1) - 0.05) * screenHeight;
            const twinkle = 0.65 + 0.35 * Math.sin(now * star.twinkleSpeed + star.phase);

            ctx.globalAlpha = fade * twinkle;
            ctx.fillStyle = star.color;
            ctx.beginPath();
            ctx.arc(star.x * width, y, star.radius * scale, 0, Math.PI * 2);
            ctx.fill();
        }

        for (const star of shootingStars) {
            const elapsed = now - star.start;
            const travelled = star.speed * elapsed * screenHeight;
            const headX = star.x * width + star.dx * travelled;
            const headY = star.y * screenHeight + star.dy * travelled;
            const tailX = headX - star.dx * star.length * screenHeight;
            const tailY = headY - star.dy * star.length * screenHeight;

            const trail = ctx.createLinearGradient(tailX, tailY, headX, headY);
            trail.addColorStop(0, 'rgba(255, 255, 255, 0)');
            trail.addColorStop(1, 'rgba(255, 255, 255, 1)');

            ctx.globalAlpha = Math.sin(Math.PI * elapsed / star.life);   // Fade in and out
            ctx.strokeStyle = trail;
            ctx.lineWidth = 2 * scale;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(tailX, tailY);
            ctx.lineTo(headX, headY);
            ctx.stroke();

            ctx.fillStyle = '#ffffff';
            ctx.beginPath();
            ctx.arc(headX, headY, 2 * scale, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.globalAlpha = 1;
    };

    /**
     * Updates the whole sky for the given height.
     * @returns {number} sky lightness (0..100), so the UI can pick a readable text color
     */
    const update = (height, now) => {
        const lightness = lightnessAt(height);

        if (height !== lastHeight) {
            container.style.backgroundColor = `hsl(200, 100%, ${lightness.toFixed(2)}%)`;
            updateSunAndMoon(height);
            lastHeight = height;
        }

        updateShootingStars(height, now);
        const hasStars = height > STARS_START || shootingStars.length > 0;
        if (hasStars) {
            drawStars(height, now);                        // Redrawn every frame: stars twinkle
            canvasIsEmpty = false;
        } else if (!canvasIsEmpty) {
            ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight);
            canvasIsEmpty = true;
        }

        return lightness;
    };

    /**
     * Paints the sky as it looks at `height` on a canvas (width W, height H): sky color, sun or moon
     * on their arcs, stars. Used for the share card, so the picture proves the height reached.
     */
    const drawSnapshot = (g, W, H, height) => {
        const { lightness, sun: s, moon: m } = skyAt(height);
        g.fillStyle = `hsl(200, 100%, ${lightness.toFixed(2)}%)`;
        g.fillRect(0, 0, W, H);
        const onOrbit = (angleDegrees) => {
            const angle = angleDegrees * Math.PI / 180;
            return { x: (ORBIT.centerX + ORBIT.radiusX * Math.cos(angle)) / 100 * W, y: (ORBIT.centerTop - ORBIT.radiusY * Math.sin(angle)) / 100 * H };
        };
        const glow = (x, y, radius, color) => {
            const halo = g.createRadialGradient(x, y, 0, x, y, radius);
            halo.addColorStop(0, color);
            halo.addColorStop(1, 'transparent');
            g.fillStyle = halo;
            g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
        };

        // Stars (frozen mid-twinkle)
        const scale = H / 800;
        for (const star of stars) {
            const fade = clamp((height - star.appearAt) / STAR_FADE, 0, 1);
            if (fade === 0) continue;
            const y = (((star.y + height * STAR_PARALLAX) % 1.1) - 0.05) * H;
            g.globalAlpha = fade * (0.65 + 0.35 * Math.sin(star.phase));
            g.fillStyle = star.color;
            g.beginPath();
            g.arc(star.x * W, y, star.radius * scale, 0, Math.PI * 2);
            g.fill();
        }
        g.globalAlpha = 1;

        if (m.visible) {
            const { x, y } = onOrbit(m.angle);
            const r = H * 0.04;
            g.globalAlpha = m.opacity;
            glow(x, y, r * 3.2, 'rgba(255, 255, 230, 0.35)');
            const face = g.createRadialGradient(x - r * 0.2, y - r * 0.2, 0, x, y, r * 1.2);
            face.addColorStop(0, '#fffdf0');
            face.addColorStop(1, '#e6e2cc');
            g.fillStyle = face;
            g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
            g.fillStyle = 'rgba(0, 0, 0, 0.08)';
            for (const [cx, cy, cr] of [[-0.32, -0.32, 0.18], [0.26, 0.14, 0.26], [-0.16, 0.48, 0.12]]) {
                g.beginPath(); g.arc(x + cx * r, y + cy * r, cr * r, 0, Math.PI * 2); g.fill();
            }
            g.globalAlpha = 1;
        }

        if (s.visible) {
            const { x, y } = onOrbit(s.angle);
            const r = H * 0.055 * s.scale;
            glow(x, y, r * 4, `hsla(${s.hue}, 100%, 60%, 0.45)`);
            const face = g.createRadialGradient(x, y, 0, x, y, r);
            face.addColorStop(0, `hsl(${s.hue}, 100%, 78%)`);
            face.addColorStop(0.7, `hsl(${s.hue}, 100%, 58%)`);
            face.addColorStop(1, `hsl(${s.hue}, 100%, 58%)`);
            g.fillStyle = face;
            g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
        }
    };

    return { update, drawSnapshot };
}
