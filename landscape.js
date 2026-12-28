/**
 * Parallax landscape behind the game: a lake in the countryside, seen by a frog that climbs
 * higher and higher. Each layer scrolls down at its own speed (far layers slower), so the
 * scene gives a feeling of depth and altitude, and everything is gone before the night sky.
 *
 * Layers, from the back to the front (and the height at which each one is gone):
 *   mountains with snow (10000) -> far hills (7000) -> hills with little trees (4500)
 *   -> forest on the far shore (2200) -> lake (900) -> lily pads, lotus and cattails (250)
 * Clouds float at different altitudes (up to ~8000) and are crossed by the frog on the way up.
 * Butterflies flutter close to the ground and leave with the near scenery (400).
 *
 * Lighting: every color goes through day -> golden hour -> dusk -> night as the frog climbs,
 * and far layers are mixed with the sky color (haze), like real distant mountains.
 *
 * Shapes are SVG built for the container's pixel size (rebuilt on resize), from fixed random
 * seeds, so the scene is always the same. Colors are CSS variables set on #landscape.
 *
 * Usage: const landscape = createLandscape(container);
 *        landscape.update(cameraY, lightHeight, skyLightness, now) every frame.
 */
function createLandscape(container) {
    // =====================================================================
    // Lighting
    // =====================================================================

    // Which palette applies at which height (in between, colors are blended)
    const LIGHT_STOPS = [
        [0, 'day'],
        [2500, 'day'],
        [5000, 'golden'],
        [7500, 'dusk'],
        [9500, 'night'],
    ];

    const PALETTES = {
        day: {
            mountain: '#7f94b8', snow: '#eef3fa', farHills: '#7fa89a', hills: '#6aa35a', hillTrees: '#4b8a45',
            forest: '#357a40', forestDark: '#2a6334', waterTop: '#8fd0ef', waterBottom: '#3d8cc0', glint: '#ffffff',
            reed: '#4f8a32', cattail: '#6b4426', lily: '#3f9a3f', lilyDark: '#2f7a30', flower: '#ff9fcf',
            cloud: '#ffffff', cloudShade: '#d9e6f0',
        },
        golden: {
            mountain: '#a891a8', snow: '#ffe9c9', farHills: '#9a9a78', hills: '#8f9a4a', hillTrees: '#6f7a35',
            forest: '#55602c', forestDark: '#434c22', waterTop: '#f2c98a', waterBottom: '#5f7fa5', glint: '#fff1c0',
            reed: '#6f7a32', cattail: '#5a3820', lily: '#5f8a35', lilyDark: '#4a6d2a', flower: '#ffb59a',
            cloud: '#fff2d8', cloudShade: '#f0c79a',
        },
        dusk: {
            mountain: '#6e4e78', snow: '#f3a9a6', farHills: '#5a4466', hills: '#4a3a52', hillTrees: '#3a2d42',
            forest: '#2e2638', forestDark: '#231d2c', waterTop: '#d98a9a', waterBottom: '#3a3460', glint: '#ffd0c0',
            reed: '#3a3240', cattail: '#2a2030', lily: '#3a4040', lilyDark: '#2a3030', flower: '#c07090',
            cloud: '#f4a8a8', cloudShade: '#8d6b9e',
        },
        night: {
            mountain: '#1d2440', snow: '#5f6b8c', farHills: '#161d33', hills: '#121829', hillTrees: '#0e1422',
            forest: '#0b1019', forestDark: '#080c14', waterTop: '#2c3658', waterBottom: '#0c1328', glint: '#c8d4ff',
            reed: '#0f1520', cattail: '#0a0e16', lily: '#102018', lilyDark: '#0a1610', flower: '#40304a',
            cloud: '#3a4468', cloudShade: '#252c48',
        },
    };

    // How much each material is mixed with the sky color (atmospheric haze: far = more)
    const HAZE = {
        mountain: 0.4, snow: 0.15, farHills: 0.32, hills: 0.18, hillTrees: 0.18,
        forest: 0.08, forestDark: 0.08, waterTop: 0.05,
    };

    // =====================================================================
    // Layers: `top` is where the layer's highest point sits (% of screen height from the bottom)
    // when the camera is on the ground; `exit` is the camera height at which it has left the screen.
    // =====================================================================
    const LAYERS = [
        { name: 'mountains', top: 55, exit: 10000, seed: 11, build: (W, H, rand) => buildMountains(W, H, rand) },
        { name: 'far-hills', top: 38, exit: 7000, seed: 23, build: (W, H, rand) => buildFarHills(W, H, rand) },
        { name: 'hills', top: 29, exit: 4500, seed: 37, build: (W, H, rand) => buildHills(W, H, rand) },
        { name: 'forest', top: 22, exit: 2200, seed: 41, build: (W, H, rand) => buildForest(W, H, rand) },
        { name: 'lake', top: 15, exit: 900, seed: 53, build: (W, H, rand) => buildLake(W, H, rand) },
        { name: 'foreground', top: 17, exit: 250, seed: 67, build: (W, H, rand) => buildForeground(W, H, rand) },
    ];

    const CLOUD_COUNT = 12;

    // Butterflies fly close to the ground and leave the screen with the near scenery
    const BUTTERFLY_LAYER = { top: 22, exit: 400 };
    const BUTTERFLY_COLORS = [
        { wing: '#ff9a1f', edge: '#3a1f0a', spots: '#ffffff' },   // Monarch orange
        { wing: '#3fa9ff', edge: '#0d2a5c', spots: '#c8ecff' },   // Blue
        { wing: '#ffe14d', edge: '#6b5200', spots: '#fff8c8' },   // Yellow
        { wing: '#ff7fbf', edge: '#6b1f45', spots: '#ffe0f0' },   // Pink
        { wing: '#b98cff', edge: '#3b1f6b', spots: '#efe3ff' },   // Violet
        { wing: '#ffffff', edge: '#6a7a8a', spots: '#ffd75e' },   // White
    ];

    // =====================================================================
    // Helpers
    // =====================================================================

    /** Small seeded random generator (same seed = same scene) */
    const seededRandom = (seed) => () => {
        seed = (seed + 0x6D2B79F5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
    const between = (rand, min, max) => min + rand() * (max - min);
    const hexToRgb = (hex) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const mixRgb = (a, b, t) => a.map((value, i) => value + (b[i] - value) * t);
    const rgbToCss = (rgb) => `rgb(${rgb.map(Math.round).join(' ')})`;
    const fill = (material) => `style="fill: var(--${material})"`;
    const points = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

    const hslToRgb = (h, s, l) => {
        s /= 100; l /= 100;
        const k = n => (n + h / 30) % 12;
        const a = s * Math.min(l, 1 - l);
        const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
        return [f(0) * 255, f(8) * 255, f(4) * 255];
    };

    // Palettes as RGB, parsed once
    const PALETTES_RGB = Object.fromEntries(Object.entries(PALETTES).map(([name, colors]) =>
        [name, Object.fromEntries(Object.entries(colors).map(([material, hex]) => [material, hexToRgb(hex)]))]));

    // =====================================================================
    // Layer builders (return SVG markup in pixels; y grows downwards)
    // =====================================================================

    /** Mountain range: overlapping peaks with jagged ridges, snow caps and shaded faces */
    const buildMountains = (W, H, rand) => {
        const peaks = Array.from({ length: 5 }, (_, i) => ({
            x: W * (-0.05 + (i + between(rand, 0.2, 0.8)) * 1.1 / 5),
            height: H * between(rand, 0.38, 0.55),
            slope: between(rand, 0.55, 1.0),
        }));
        const phases = [rand(), rand(), rand()].map(p => p * Math.PI * 2);
        // Irregular ridge: a few waves whose sizes follow the screen width (not pixel-sized teeth)
        const wave = (x, cycles, phase) => Math.sin(x / W * Math.PI * 2 * cycles + phase);
        const jagged = (x) => H * 0.012 * (wave(x, 5, phases[0]) + 0.45 * wave(x, 13, phases[1]) + 0.2 * wave(x, 29, phases[2]));

        const ridge = [];
        for (let x = -4; x <= W + 4; x += W / 120) {
            const top = peaks.reduce((highest, peak) => Math.max(highest, peak.height - peak.slope * Math.abs(x - peak.x)), H * 0.14);
            ridge.push({ x, top: top + jagged(x) });
        }

        const outline = `M -4 ${H} ` + ridge.map(p => `L ${p.x.toFixed(1)} ${(H - p.top).toFixed(1)}`).join(' ') + ` L ${W + 4} ${H} Z`;

        // Snow: everything above one irregular snow line for the whole range (only the tallest peaks get it)
        const snowLine = (x) => H * (0.445 + 0.012 * wave(x, 7, phases[2]) + 0.007 * wave(x, 19, phases[0]) + 0.004 * wave(x, 37, phases[1]));
        const snowTop = ridge.map(p => [p.x, H - p.top]);
        const snowBottom = ridge.map(p => [p.x, H - Math.min(p.top, snowLine(p.x))]).reverse();

        // Shaded right face of each peak
        const shadows = peaks.map(peak => {
            const foot = peak.x + peak.height / peak.slope;
            return `<polygon points="${points([[peak.x, H - peak.height], [foot, H], [peak.x + (foot - peak.x) * 0.15, H]])}"/>`;
        }).join('');

        return `
            <defs><clipPath id="mountain-clip"><path d="${outline}"/></clipPath></defs>
            <path d="${outline}" ${fill('mountain')}/>
            <g clip-path="url(#mountain-clip)" fill="#000" opacity="0.12">${shadows}</g>
            <polygon points="${points([...snowTop, ...snowBottom])}" ${fill('snow')}/>`;
    };

    /** Smooth rolling hills built from a few sine waves */
    const rollingPath = (W, H, base, waves) => {
        let d = `M -4 ${H}`;
        for (let x = -4; x <= W + 4; x += W / 100) {
            const height = base + waves.reduce((sum, w) => sum + w.amplitude * Math.sin(x / W * Math.PI * 2 * w.frequency + w.phase), 0);
            d += ` L ${x.toFixed(1)} ${(H - H * height).toFixed(1)}`;
        }
        return `${d} L ${W + 4} ${H} Z`;
    };

    const buildFarHills = (W, H, rand) => {
        const outline = rollingPath(W, H, 0.29, [
            { amplitude: 0.04, frequency: 1.3, phase: rand() * 6.28 },
            { amplitude: 0.025, frequency: 3.1, phase: rand() * 6.28 },
            { amplitude: 0.01, frequency: 7.3, phase: rand() * 6.28 },
        ]);
        return `<path d="${outline}" ${fill('farHills')}/>`;
    };

    /** Closer hills, with little round trees along the top */
    const buildHills = (W, H, rand) => {
        const waves = [
            { amplitude: 0.035, frequency: 1.7, phase: rand() * 6.28 },
            { amplitude: 0.02, frequency: 4.3, phase: rand() * 6.28 },
        ];
        const heightAt = (x) => 0.215 + waves.reduce((sum, w) => sum + w.amplitude * Math.sin(x / W * Math.PI * 2 * w.frequency + w.phase), 0);

        let trees = '';
        for (let i = 0; i < 16; i++) {
            const x = rand() * W;
            const ground = H - H * heightAt(x) + H * 0.004;
            const radius = H * between(rand, 0.007, 0.013);
            const trunk = H * 0.01;
            trees += `<rect x="${(x - H * 0.0015).toFixed(1)}" y="${(ground - trunk).toFixed(1)}" width="${(H * 0.003).toFixed(1)}" height="${trunk.toFixed(1)}"/>`;
            trees += `<circle cx="${x.toFixed(1)}" cy="${(ground - trunk - radius * 0.6).toFixed(1)}" r="${radius.toFixed(1)}"/>`;
        }
        return `<path d="${rollingPath(W, H, 0.215, waves)}" ${fill('hills')}/><g ${fill('hillTrees')}>${trees}</g>`;
    };

    /** Forest on the far shore of the lake: two rows of round crowns and some pines */
    const buildForest = (W, H, rand) => {
        const y = (percent) => H * (1 - percent / 100);
        const row = (crownBase, crownSpread, minRadius, maxRadius, withPines) => {
            let shapes = '';
            for (let x = -W * 0.02; x < W * 1.02; x += W * between(rand, 0.018, 0.032)) {
                if (withPines && rand() < 0.22) {
                    const height = H * between(rand, 0.035, 0.055);
                    const half = H * between(rand, 0.009, 0.014);
                    const base = y(crownBase - 1);
                    shapes += `<polygon points="${points([[x - half, base], [x, base - height], [x + half, base]])}"/>`;
                } else {
                    const radius = H * between(rand, minRadius, maxRadius);
                    shapes += `<circle cx="${x.toFixed(1)}" cy="${y(crownBase + rand() * crownSpread).toFixed(1)}" r="${radius.toFixed(1)}"/>`;
                }
            }
            return shapes;
        };
        return `
            <g ${fill('forestDark')}>${row(17.5, 2, 0.013, 0.02, true)}</g>
            <g ${fill('forest')}>${row(16, 1.2, 0.01, 0.016, false)}<rect x="0" y="${y(16.5)}" width="${W}" height="${H}"/></g>`;
    };

    /** Lake: water gradient, a dark reflection of the far shore, and shimmering glints */
    const buildLake = (W, H, rand) => {
        const y = (percent) => H * (1 - percent / 100);
        const waterline = y(15);

        // Reflection of the far shore: a dark band with a wavy lower edge
        let reflection = `M 0 ${waterline}`;
        for (let x = 0; x <= W; x += W / 60) {
            reflection += ` L ${x.toFixed(1)} ${(waterline + H * (0.012 + 0.006 * Math.sin(x * 0.09) + 0.004 * Math.sin(x * 0.23))).toFixed(1)}`;
        }
        reflection += ` L ${W} ${waterline} Z`;

        // Glints: half spread over the lake, half gathered in a column (reflection of the sky light)
        let glints = '';
        for (let i = 0; i < 34; i++) {
            const gathered = i % 2 === 0;
            const x = gathered ? W * (0.5 + (rand() + rand() + rand() - 1.5) * 0.12) : rand() * W;
            const width = W * between(rand, gathered ? 0.02 : 0.01, gathered ? 0.07 : 0.04);
            glints += `<rect class="glint" x="${(x - width / 2).toFixed(1)}" y="${y(between(rand, 3, 14)).toFixed(1)}" width="${width.toFixed(1)}" height="${Math.max(1.5, H * 0.0025).toFixed(1)}" rx="1" style="fill: var(--glint); animation-delay: ${(-rand() * 3).toFixed(2)}s"/>`;
        }

        return `
            <defs><linearGradient id="lake-gradient" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" style="stop-color: var(--waterTop)"/>
                <stop offset="0.15" style="stop-color: var(--waterBottom)"/>
            </linearGradient></defs>
            <rect x="0" y="${waterline}" width="${W}" height="${H - waterline + 2}" fill="url(#lake-gradient)"/>
            <path d="${reflection}" ${fill('forestDark')} opacity="0.35"/>
            ${glints}`;
    };

    /** Foreground: lily pads (one with a lotus) on the water and cattails on both sides */
    const buildForeground = (W, H, rand) => {
        const y = (percent) => H * (1 - percent / 100);

        // Lily pads: flattened discs with a notch, avoiding the middle where the frog jumps
        let pads = '';
        const flowerPads = new Set([1, 4]);
        for (let i = 0; i < 7; i++) {
            const side = i % 2 === 0 ? -1 : 1;
            const cx = W * (0.5 + side * between(rand, 0.14, 0.46));
            const cy = y(between(rand, 3.5, 10));
            const rx = W * between(rand, 0.035, 0.065);
            const ry = rx * 0.32;
            const notch = rand() * Math.PI * 2;
            const a1 = notch - 0.25, a2 = notch + 0.25;
            const edge = (a) => `${(cx + rx * Math.cos(a)).toFixed(1)} ${(cy + ry * Math.sin(a)).toFixed(1)}`;
            pads += `<ellipse cx="${cx.toFixed(1)}" cy="${(cy + ry * 0.25).toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" ${fill('lilyDark')}/>`;
            pads += `<path d="M ${cx.toFixed(1)} ${cy.toFixed(1)} L ${edge(a2)} A ${rx.toFixed(1)} ${ry.toFixed(1)} 0 1 1 ${edge(a1)} Z" ${fill('lily')}/>`;

            if (flowerPads.has(i)) {
                const size = rx * 0.32;
                let petals = '';
                for (let p = 0; p < 6; p++) {
                    const angle = -150 + p * 24;
                    petals += `<ellipse cx="0" cy="${(-size * 0.55).toFixed(1)}" rx="${(size * 0.28).toFixed(1)}" ry="${(size * 0.6).toFixed(1)}" transform="rotate(${angle + 90})"/>`;
                }
                pads += `<g transform="translate(${(cx + rx * 0.2).toFixed(1)} ${(cy - ry * 0.3).toFixed(1)})" ${fill('flower')}>${petals}<circle r="${(size * 0.18).toFixed(1)}" fill="#ffd75e"/></g>`;
            }
        }

        // Cattails: clusters of curved blades, some with a brown head
        let reeds = '';
        const cluster = (from, to) => {
            for (let i = 0; i < 9; i++) {
                const x = W * between(rand, from, to);
                const height = H * between(rand, 0.07, 0.15);
                const lean = W * between(rand, -0.03, 0.03);
                const base = y(2);
                const tipX = x + lean, tipY = base - height;
                reeds += `<path d="M ${x.toFixed(1)} ${base.toFixed(1)} Q ${(x + lean * 0.2).toFixed(1)} ${(base - height * 0.6).toFixed(1)} ${tipX.toFixed(1)} ${tipY.toFixed(1)}" style="stroke: var(--reed)" stroke-width="${between(rand, 1.5, 3).toFixed(1)}" stroke-linecap="round" fill="none"/>`;
                if (rand() < 0.45) {
                    const headHeight = H * 0.022, headWidth = Math.max(3, H * 0.006);
                    const headX = x + lean * 0.75, headY = base - height * 0.82;
                    reeds += `<rect x="${(headX - headWidth / 2).toFixed(1)}" y="${(headY - headHeight / 2).toFixed(1)}" width="${headWidth.toFixed(1)}" height="${headHeight.toFixed(1)}" rx="${(headWidth / 2).toFixed(1)}" ${fill('cattail')}/>`;
                }
            }
        };
        cluster(-0.02, 0.14);
        cluster(0.86, 1.02);

        return pads + reeds;
    };

    /** A fluffy cloud (its own small SVG, sized in % of the container width) */
    const buildCloud = (rand) => {
        const puffs = [[18, 27, 10], [34, 21, 14], [53, 17, 17], [71, 22, 13], [86, 27, 9]]
            .map(([x, y, r]) => [x + between(rand, -2, 2), y + between(rand, -2, 2), r * between(rand, 0.85, 1.15)]);
        const shape = puffs.map(([x, y, r]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}"/>`).join('')
            + '<rect x="10" y="25" width="82" height="12" rx="6"/>';
        return `<svg viewBox="0 0 100 42">
            <g ${fill('cloudShade')} transform="translate(0 3)">${shape}</g>
            <g ${fill('cloud')}>${shape}</g></svg>`;
    };

    /**
     * A butterfly seen from above: two wing groups (upper + lower wing) that flap by
     * squeezing horizontally around the body (see .butterfly .wing in style.css)
     */
    const buildButterfly = ({ wing, edge, spots }) => {
        const wingShapes = `
            <path d="M -1 -1 C -6 -15, -19 -14, -17 -4 C -16 1, -8 2, -1 0 Z"/>
            <path d="M -1 1 C -8 2, -14 9, -9 13 C -5 15, -2 8, -1 2 Z"/>
            <circle cx="-12" cy="-7" r="1.8" fill="${spots}" stroke="none"/>
            <circle cx="-15.5" cy="-4" r="1" fill="${spots}" stroke="none"/>
            <circle cx="-8" cy="8.5" r="1.3" fill="${spots}" stroke="none"/>`;
        const wingStyle = `fill="${wing}" stroke="${edge}" stroke-width="1.5" stroke-linejoin="round"`;
        return `<svg viewBox="0 0 40 32">
            <g class="wing"><g transform="translate(20 16)" ${wingStyle}>${wingShapes}</g></g>
            <g class="wing"><g transform="translate(20 16) scale(-1 1)" ${wingStyle}>${wingShapes}</g></g>
            <g fill="none" stroke="${edge}" stroke-width="0.9" stroke-linecap="round">
                <path d="M 19.5 9.5 Q 17.5 5 15.5 4"/><path d="M 20.5 9.5 Q 22.5 5 24.5 4"/>
            </g>
            <ellipse cx="20" cy="16.5" rx="1.6" ry="7" fill="${edge}"/>
        </svg>`;
    };

    // =====================================================================
    // DOM
    // =====================================================================

    const root = document.getElementById('landscape');
    const layerElements = LAYERS.map(layer => {
        const element = document.createElement('div');
        element.className = `landscape-layer landscape-${layer.name}`;
        root.appendChild(element);
        return element;
    });

    // Butterflies: each one wanders around its own spot with a mix of slow and quick waves
    const butterflyLayer = document.createElement('div');
    butterflyLayer.className = 'landscape-layer butterflies';
    root.appendChild(butterflyLayer);

    const butterflies = BUTTERFLY_COLORS.map((colors, i) => {
        const rand = seededRandom(200 + i);
        const element = document.createElement('div');
        element.className = 'butterfly';
        element.style.setProperty('--flap', `${between(rand, 0.14, 0.26).toFixed(2)}s`);
        element.innerHTML = buildButterfly(colors);
        butterflyLayer.appendChild(element);
        return {
            element,
            homeX: 8 + i * 84 / (BUTTERFLY_COLORS.length - 1) + between(rand, -5, 5),   // Spread across the width
            homeY: between(rand, 5, 15),
            rangeX: between(rand, 6, 12),
            rangeY: between(rand, 2, 4.5),
            speedX: between(rand, 0.00025, 0.0005),
            speedY: between(rand, 0.0007, 0.0013),
            phases: [rand(), rand(), rand(), rand()].map(p => p * Math.PI * 2),
        };
    });

    const clouds = Array.from({ length: CLOUD_COUNT }, (_, i) => {
        const rand = seededRandom(100 + i);
        const element = document.createElement('div');
        element.className = 'cloud';
        element.style.width = `${between(rand, 28, 50)}%`;
        element.innerHTML = buildCloud(rand);
        root.appendChild(element);
        return {
            element,
            altitude: 700 + i * 620 + rand() * 300,          // Camera height where it crosses mid-screen
            parallax: between(rand, 0.35, 0.8),               // How fast it passes by
            startX: rand() * 160 - 30,
            drift: (rand() < 0.5 ? -1 : 1) * between(rand, 0.0004, 0.0012),   // % of width per ms
        };
    });

    // =====================================================================
    // Grass on the ground (#floor, which scrolls with the game world)
    // =====================================================================

    const GRASS = {
        soil: ['#6cbf45', '#3f8f2f'],                           // Ground: top -> bottom
        blades: ['#2f7a2c', '#3f8f2f', '#57a83c', '#74c24c'],   // Back (darker) -> front (lighter)
        petals: ['#ffffff', '#ffffff', '#fff3a8', '#ffd0e4'],
        center: '#ffc93c',
    };

    /** Tufts of grass blades sticking up from the ground, with a few little daisies */
    const buildGrass = () => {
        const floor = container.querySelector('#floor');
        if (!floor) return;
        const W = floor.clientWidth, ground = floor.clientHeight;
        if (!W || !ground) return;
        const H = ground * 2.2;                                 // The blades stick up above the floor
        const top = H - ground;                                 // Where the ground starts
        const rand = seededRandom(91);

        // Ground with a slightly bumpy top edge
        let edge = `M 0 ${H} L 0 ${top.toFixed(1)}`;
        for (let x = 0; x <= W; x += ground * 0.8) {
            edge += ` L ${x.toFixed(1)} ${(top + between(rand, -0.06, 0.1) * ground).toFixed(1)}`;
        }
        edge += ` L ${W} ${top.toFixed(1)} L ${W} ${H} Z`;

        // Blades in layers: darker and shorter behind, lighter in front
        const layers = GRASS.blades.map(() => '');
        const count = Math.round(W / Math.max(2.2, ground * 0.16));
        for (let i = 0; i < count; i++) {
            const layer = Math.floor(rand() * layers.length);
            const x = rand() * W;
            const base = top + ground * between(rand, 0.15, 0.55);
            const height = ground * between(rand, 0.45, 1.1) * (0.75 + layer * 0.1);
            const width = ground * between(rand, 0.1, 0.2);
            const lean = ground * between(rand, -0.5, 0.5);
            const tipX = x + lean, tipY = base - height;
            layers[layer] += `<path d="M ${(x - width / 2).toFixed(1)} ${base.toFixed(1)} ` +
                `Q ${(x + lean * 0.2).toFixed(1)} ${(base - height * 0.55).toFixed(1)} ${tipX.toFixed(1)} ${tipY.toFixed(1)} ` +
                `Q ${(x + lean * 0.35 + width * 0.2).toFixed(1)} ${(base - height * 0.5).toFixed(1)} ${(x + width / 2).toFixed(1)} ${base.toFixed(1)} Z"/>`;
        }

        // A few little daisies on short stems
        let flowers = '';
        const flowerCount = Math.max(3, Math.round(W / (ground * 5)));
        for (let i = 0; i < flowerCount; i++) {
            const x = rand() * W;
            const y = top - ground * between(rand, 0.1, 0.5);
            const r = ground * between(rand, 0.1, 0.15);
            const petal = GRASS.petals[Math.floor(rand() * GRASS.petals.length)];
            flowers += `<path d="M ${x.toFixed(1)} ${(top + ground * 0.3).toFixed(1)} L ${x.toFixed(1)} ${y.toFixed(1)}" stroke="${GRASS.blades[1]}" stroke-width="${(r * 0.35).toFixed(1)}"/>`;
            for (let p = 0; p < 5; p++) {
                const angle = p * Math.PI * 2 / 5 + rand();
                flowers += `<circle cx="${(x + Math.cos(angle) * r).toFixed(1)}" cy="${(y + Math.sin(angle) * r).toFixed(1)}" r="${(r * 0.62).toFixed(1)}" fill="${petal}"/>`;
            }
            flowers += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 0.5).toFixed(1)}" fill="${GRASS.center}"/>`;
        }

        floor.innerHTML = `<svg viewBox="0 0 ${W} ${H.toFixed(1)}" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="soil" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stop-color="${GRASS.soil[0]}"/><stop offset="1" stop-color="${GRASS.soil[1]}"/>
            </linearGradient></defs>
            ${layers.slice(0, 2).map((d, i) => `<g fill="${GRASS.blades[i]}">${d}</g>`).join('')}
            <path d="${edge}" fill="url(#soil)"/>
            ${layers.slice(2).map((d, i) => `<g fill="${GRASS.blades[i + 2]}">${d}</g>`).join('')}
            ${flowers}
        </svg>`;
    };

    /** (Re)builds every layer for the current container size */
    const build = () => {
        const W = container.clientWidth, H = container.clientHeight;
        if (!W || !H) return;
        LAYERS.forEach((layer, i) => {
            layerElements[i].innerHTML =
                `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${layer.build(W, H, seededRandom(layer.seed))}</svg>`;
        });
        buildGrass();
    };

    let resizeTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(build, 150);
    });
    build();

    // =====================================================================
    // Update
    // =====================================================================

    /** Blended palette for the given height */
    const paletteAt = (height) => {
        for (let i = 1; i < LIGHT_STOPS.length; i++) {
            const [toHeight, toName] = LIGHT_STOPS[i];
            const [fromHeight, fromName] = LIGHT_STOPS[i - 1];
            if (height <= toHeight) {
                const t = clamp((height - fromHeight) / (toHeight - fromHeight), 0, 1);
                const from = PALETTES_RGB[fromName], to = PALETTES_RGB[toName];
                return Object.fromEntries(Object.keys(from).map(material => [material, mixRgb(from[material], to[material], t)]));
            }
        }
        return PALETTES_RGB.night;
    };

    let lastLightStep = null;
    let lastCameraY = null;

    const applyLighting = (lightHeight, skyLightness) => {
        const step = Math.round(lightHeight / 20);               // Colors change in small steps, not every frame
        if (step === lastLightStep) return;
        lastLightStep = step;

        const sky = hslToRgb(200, 100, skyLightness);
        const palette = paletteAt(lightHeight);
        for (const [material, rgb] of Object.entries(palette)) {
            root.style.setProperty(`--${material}`, rgbToCss(mixRgb(rgb, sky, HAZE[material] || 0)));
        }
    };

    const moveLayers = (cameraY) => {
        if (cameraY === lastCameraY) return;
        lastCameraY = cameraY;
        LAYERS.forEach((layer, i) => {
            const offset = cameraY * (layer.top + 2) / layer.exit;   // % of the screen height
            const element = layerElements[i];
            element.style.display = offset > layer.top + 4 ? 'none' : '';
            element.style.transform = `translateY(${offset}%)`;
        });
    };

    const moveButterflies = (cameraY, now) => {
        const offset = cameraY * (BUTTERFLY_LAYER.top + 2) / BUTTERFLY_LAYER.exit;
        const gone = offset > BUTTERFLY_LAYER.top + 4;
        butterflyLayer.style.display = gone ? 'none' : '';
        if (gone) return;
        butterflyLayer.style.transform = `translateY(${offset}%)`;

        for (const b of butterflies) {
            const [p1, p2, p3, p4] = b.phases;
            // Wandering: a slow wide wave plus a quicker one sideways, a gentle bob up and down
            const x = b.homeX + b.rangeX * Math.sin(now * b.speedX + p1) + b.rangeX * 0.4 * Math.sin(now * b.speedX * 2.7 + p2);
            const y = b.homeY + b.rangeY * Math.sin(now * b.speedY + p3) + 0.8 * Math.sin(now * 0.005 + p4);
            // Lean towards where it's flying
            const velocityX = b.rangeX * b.speedX * (Math.cos(now * b.speedX + p1) + 1.08 * Math.cos(now * b.speedX * 2.7 + p2));
            const tilt = clamp(velocityX * 4000, -30, 30);

            b.element.style.left = `${x}%`;
            b.element.style.bottom = `${y}%`;
            b.element.style.transform = `translate(-50%, 50%) rotate(${tilt.toFixed(1)}deg)`;
        }
    };

    const moveClouds = (cameraY, now) => {
        for (const cloud of clouds) {
            const bottom = 50 + (cloud.altitude - cameraY) * cloud.parallax;
            const visible = bottom > -40 && bottom < 110;
            cloud.element.style.display = visible ? '' : 'none';
            if (!visible) continue;
            const x = ((((cloud.startX + now * cloud.drift) + 30) % 160) + 160) % 160 - 30;
            cloud.element.style.left = `${x}%`;
            cloud.element.style.bottom = `${bottom}%`;
        }
    };

    /**
     * @param {number} cameraY - how far the camera has climbed (% of screen height)
     * @param {number} lightHeight - height used for the lighting (same as the sky)
     * @param {number} skyLightness - current sky lightness (0..100), for the haze
     * @param {number} now - current time (ms), for the cloud drift
     */
    const update = (cameraY, lightHeight, skyLightness, now) => {
        applyLighting(lightHeight, skyLightness);
        moveLayers(cameraY);
        moveButterflies(cameraY, now);
        moveClouds(cameraY, now);
    };

    return { update };
}
