/**
 * Share card for the records: a 1080x1440 picture with the sky exactly as it looks at the best
 * height (drawn by sky.js), so it shows how high the frog really went, the frog flying up, and the
 * records. On touch screens it opens the share sheet; on computers it downloads the picture.
 *
 * Usage: const share = createShare(sky); share({ height, bells, combo });
 */
function createShare(sky) {
    const W = 1080, H = 1440;
    const BARK = '#6b4423';

    // Link to the game: the page's own address (so it follows the game if it moves to another server),
    // without ?sky=... or #...; when running locally, nobody else could open it, so the published one
    const PUBLISHED_URL = 'https://bernard-rodrigues.github.io/summerbells/';
    const gameUrl = () => {
        const { protocol, hostname, origin, pathname } = location;
        const local = protocol === 'file:' || hostname === 'localhost' || hostname.endsWith('.local')
            || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/.test(hostname);
        return local ? PUBLISHED_URL : origin + pathname.replace(/index\.html$/, '');
    };
    /** The link as printed on the card: no "https://", no trailing slash */
    const shortUrl = (url) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');

    const loadImage = (src) => new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = src;
    });

    const roundRect = (g, x, y, w, h, r) => {
        g.beginPath();
        g.moveTo(x + r, y);
        g.arcTo(x + w, y, x + w, y + h, r);
        g.arcTo(x + w, y + h, x, y + h, r);
        g.arcTo(x, y + h, x, y, r);
        g.arcTo(x, y, x + w, y, r);
        g.closePath();
    };

    /** The sprite as a golden silhouette (for the echoes) */
    const goldenSilhouette = (image, size) => {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const g = c.getContext('2d');
        g.imageSmoothingEnabled = false;
        g.drawImage(image, 0, 0, size, size);
        g.globalCompositeOperation = 'source-in';
        const gold = g.createLinearGradient(0, 0, 0, size);
        gold.addColorStop(0, '#fffbe0');
        gold.addColorStop(0.55, '#ffe066');
        gold.addColorStop(1, '#ffb627');
        g.fillStyle = gold;
        g.fillRect(0, 0, size, size);
        return c;
    };

    const drawCard = async ({ height, bells, combo }) => {
        await Promise.all([
            document.fonts.load('700 120px Fredoka'),
            document.fonts.load('600 40px Fredoka'),
        ]).catch(() => {});
        const [frog, bell] = await Promise.all([
            loadImage('./assets/images/frog-boost.png'),
            loadImage('./assets/images/bell.png'),
        ]);

        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const g = canvas.getContext('2d');

        // The sky at the record height
        sky.drawSnapshot(g, W, H, height);
        const night = height > 6500;

        // Logo
        g.textAlign = 'center';
        g.textBaseline = 'alphabetic';
        g.font = '700 132px Fredoka';
        g.lineJoin = 'round';
        g.lineWidth = 18;
        g.strokeStyle = BARK;
        g.shadowColor = 'rgba(107, 68, 35, 0.35)';
        g.shadowOffsetY = 10;
        g.strokeText('Summer Bells', W / 2, 170);
        g.shadowColor = 'transparent';
        const gold = g.createLinearGradient(0, 60, 0, 180);
        gold.addColorStop(0.1, '#ffe58a');
        gold.addColorStop(0.85, '#f5b43c');
        g.fillStyle = gold;
        g.fillText('Summer Bells', W / 2, 170);       // High enough to leave the moon (top-center up there) free

        // The frog flying up, leaving golden echoes behind
        const size = 250, frogX = W / 2 - size / 2, frogY = 450;
        const echo = goldenSilhouette(frog, size);
        g.shadowColor = 'rgba(255, 205, 60, 0.9)';
        g.shadowBlur = 30;
        [[3, 0.18], [2, 0.32], [1, 0.5]].forEach(([i, alpha]) => {
            g.globalAlpha = alpha;
            const s = 1 - i * 0.07;
            g.drawImage(echo, W / 2 - size * s / 2, frogY + i * 105, size * s, size * s);
        });
        g.globalAlpha = 1;
        g.shadowBlur = 0;
        g.shadowColor = 'transparent';
        g.imageSmoothingEnabled = false;
        g.drawImage(frog, frogX, frogY, size, size);
        g.imageSmoothingEnabled = true;

        // Records on a cream card
        const cardX = 90, cardY = 900, cardW = W - 180, cardH = 420;
        g.shadowColor = 'rgba(120, 70, 30, 0.3)';
        g.shadowBlur = 40;
        g.shadowOffsetY = 14;
        roundRect(g, cardX, cardY, cardW, cardH, 56);
        g.fillStyle = 'rgba(255, 248, 234, 0.93)';
        g.fill();
        g.shadowColor = 'transparent';
        g.shadowBlur = 0;
        g.shadowOffsetY = 0;
        g.lineWidth = 6;
        g.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        g.stroke();

        g.fillStyle = '#8a6242';
        g.font = '600 40px Fredoka';
        g.fillText('B E S T   H E I G H T', W / 2, cardY + 82);
        g.fillStyle = BARK;
        g.font = '700 150px Fredoka';
        g.fillText(height.toLocaleString('en-US'), W / 2, cardY + 225);

        // Bells and combo, side by side
        const small = (x, icon, value, label) => {
            g.textAlign = 'left';
            g.font = '700 76px Fredoka';
            const valueWidth = g.measureText(value).width;
            const iconSize = 70, gap = 18;
            const start = x - (iconSize + gap + valueWidth) / 2;
            icon(start, cardY + 268, iconSize);
            g.fillStyle = BARK;
            g.fillText(value, start + iconSize + gap, cardY + 328);
            g.textAlign = 'center';
            g.font = '600 32px Fredoka';
            g.fillStyle = '#8a6242';
            g.fillText(label, x, cardY + 378);
        };
        small(W / 2 - 200, (x, y, s) => g.drawImage(bell, x, y, s, s), String(bells), 'BELLS');
        small(W / 2 + 200, (x, y, s) => {
            g.font = '700 64px Fredoka';
            g.fillStyle = '#ef7d57';
            g.textAlign = 'center';
            g.fillText('×', x + s / 2, y + 58);
            g.textAlign = 'left';
            g.font = '700 76px Fredoka';
        }, combo >= 2 ? String(combo) : '–', 'BEST COMBO');

        g.textAlign = 'center';
        g.font = '600 34px Fredoka';
        g.fillStyle = night ? 'rgba(255, 238, 196, 0.85)' : 'rgba(107, 68, 35, 0.75)';
        g.fillText('Frog Time ~ how high can your frog go?', W / 2, H - 66);
        // The link, also on the picture: some apps (e.g. stories) keep only the image
        g.font = '600 28px Fredoka';
        g.fillStyle = night ? 'rgba(255, 229, 138, 0.9)' : 'rgba(107, 68, 35, 0.6)';
        g.fillText(shortUrl(gameUrl()), W / 2, H - 24);

        return canvas;
    };

    /** Builds the card and shares it (share sheet if the device can, otherwise a download) */
    return async (records) => {
        const canvas = await drawCard(records);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        const file = new File([blob], 'summer-bells-record.png', { type: 'image/png' });
        // The link goes inside the text: with a file attached, many apps drop a separate `url`
        const text = `My frog reached ${records.height.toLocaleString('en-US')} in Summer Bells! 🐸🔔 ${gameUrl()}`;
        const shareSheet = async (data) => {
            try {
                await navigator.share(data);
            } catch (error) {
                if (error.name !== 'AbortError') console.warn(error);   // Closing the share sheet is fine
            }
        };
        // Phones and tablets: the share sheet (to send it to a chat, a story...); if the device can't
        // share pictures, just the text with the link. Computers: the picture is downloaded.
        // (The share sheet only exists on HTTPS pages.)
        const touchScreen = matchMedia('(hover: none) and (pointer: coarse)').matches;
        if (touchScreen && navigator.canShare && navigator.canShare({ files: [file] })) {
            return shareSheet({ files: [file], title: 'Summer Bells', text });
        }
        if (touchScreen && navigator.share) {
            return shareSheet({ title: 'Summer Bells', text });
        }
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = file.name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    };
}
