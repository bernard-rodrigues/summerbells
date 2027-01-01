# Summer Bells — Frog Time

A small browser game: a frog jumps from the ground and keeps climbing by touching bells.
Each bell boosts the frog upwards and splits into three new bells. The game ends when the
frog falls back to the ground. It tracks the maximum height and the number of bells, with
records and the last game saved in `localStorage`. A combo launches the frog higher, and a
falling frog with enough bells can buy a rescue bell instead of falling.

Plain HTML/CSS/JS, no build step. To run locally, serve the folder (e.g. `npx http-server`)
and open it in a browser; on a phone, use the computer's local IP on the same Wi-Fi.

## Opening Screen
On page load, a full screen of its own — no game frame, no controls band — with
only the title, tagline and records composed on the cream while fonts, sprites,
scenery and the music/nature buffers load behind them: the audio context is
prepared suspended and the buffers pre-render with `OfflineAudioContext`, which
needs no user gesture. Last Game, the control hints and Share wait hidden. A
swinging little bell marks the loading, low on the screen; when everything is
ready (6s timeout, so nobody is ever stuck) it becomes **Press any button** /
**Tap to start**. That press is consumed by the opening — it never jumps — and
the frame forms: the game box, born at its final size and scaled up by transform
to cover the screen, settles back over ~900ms as frog and scenery fade in, the
already-rendered music fades in, the controls rise into place and the title rides
the frame in one continuous motion. The title card grows smoothly when Last
Game/hints/Share return, anchored so the growth goes downwards. The opening
happens once per page load and never returns, not even after a game over.

## Controls
Only two controls, LEFT and RIGHT, the same on every device. There is no jump button: on the
ground, pressing a direction hops that way (holding it keeps hopping); in the air it steers.
- **A / D** or **Left / Right arrows** on a keyboard.
- **Touch screens** (or a mouse): the left half of the screen is left, the right half is right —
  anywhere, not only on the two guide buttons. Sliding across the middle switches direction.
- If several are held, the last one pressed wins. After a game over, release everything before
  the next hop (so a held key doesn't restart by accident).
- The frog starts on the left and the first bell is up to its right: the player discovers that
  pressing right hops right.
- **M** or the speaker button (top-left): sound on/off (remembered between visits)

## Bell Rules
- The game starts with a single bell.
- Touching a bell destroys it and splits it into **3 new bells**, shown as beams of light
  going out to where each one appears. A new bell can only be touched once its beam arrives.
- The **2 siblings** of the touched bell (the bells born together with it) survive **one more
  round**: they turn purple and translucent (`.expiring`) — the turn itself is animated
  (a 600ms coin-flip spin with the colour swapping while the bell is edge-on, an expanding
  purple ring and a few small purple sparks), so the player sees which bells just became the
  predictable leftovers. **Every other bell dissolves.**
- Expiring bells catch the frog **rising or falling** alike (Bernard's call, in test): they used
  to only catch a falling frog, back when touching one made the yellow bells vanish and respawn
  elsewhere, which confused the player's map of the screen. Now the yellow bells **fly** to the
  3 new spots (reachable from the frog), leaving a trail of light, so each bell can be followed
  with the eyes and the old confusion is gone. Touched rising, a purple bell builds the combo
  like any other bell.
- So there are never more than 5 bells on screen (plus a bought rescue bell, below), and a missed
  bell is at most one second chance.

## Combo
- A bell touched while the frog is **still going up** from the previous bell's boost (before it
  starts losing height) continues the combo; any other bell (touched while falling, or the first
  one after a hop from the ground) starts a new one at 1 (`countCombo()`).
- From ×2 on, the combo shows at the top center and pops on each new bell; it stays through
  the apex and the whole fall, and only goes away when a bell touched falling breaks the
  combo (or the game ends). A purple bell touched rising continues the combo like any bell;
  touched falling, it breaks it like any bell.
- While a combo runs, a little speech cloud for **every** bell below the screen sits low
  on the screen, each lined up with its bell (purple inside for an expiring one), tail
  pointing down at it — even when other bells are visible, so the player can choose where
  to fall to keep the combo instead of being steered to a single bell
  (`updateBellClouds()`). The highest bell's cloud is opaque and in front; lower bells'
  clouds fade with distance. Each cloud pops in fast, rising and growing like a little
  balloon, and vanishes instantly when its bell reaches the screen or the combo ends.
- **A combo launches higher**: +12% launch speed per combo bell beyond the first, capped at
  1.5× (×1 = 1, ×2 = 1.12, ×5 = 1.48, ×6 and beyond = 1.5; `comboBoostFactor()`). The new
  easy/risky bells are placed for that launch (their heights scale with speed², like the height
  a boost reaches), so the frog meets them at the same point of the arc, only higher and further.
  The bonus bell is placed for the plain boost instead: from its anchor the frog may launch with
  the next combo or with a plain boost (touched falling), and only the smaller launch is
  guaranteed, so the bonus stays reachable either way.
- Each combo bell also plays a discreet extra note, one pentatonic step higher per combo bell
  (`sound.combo()` in `sound.js`), on top of the bell's own note.
- The best combo of the game is saved as a record (`comboRecord` in `localStorage`).
- Touching a bell throws a little firework pop of **sparks**, spreading about two bell
  diameters out — golden, purple for an expiring (or rescue) bell, with a hue from the
  trail palette mixed in during a combo. They are drawn on one canvas from a fixed pool
  of 120 pre-allocated particles (16–18 per touch, ~0.6s of life, additive glow, no
  shadow blur), and the draw step is a no-op while none
  are alive, so they cost nothing between bells (`burstSparks()` / `updateSparks()`).
  Sparks only happen on a touch, never when a bell pops in.

## Rescue Offer
- Falling with **no bell in reach** (`canReachABell()` is false) in a game in progress, if the
  frog holds enough bells, the fall drops into **slow motion** (the simulation runs at 0.15×)
  and a compact card low on the screen offers a trade: *"Você está caindo! Trocar 50 sinos por
  um sino de resgate?"* — **Trocar 50 🔔** / **Deixar cair** (Enter/Space accepts, Esc declines;
  the direction keys keep steering in slow motion and never answer by accident, and tapping the
  card is not a direction).
- The player has **5 real seconds** to decide; a bar empties over that time and pulses in the
  last second. Accepting, declining or letting it expire all end the slow motion.
- The first rescue of a game costs **50 bells**, the next **100**, then 150... (per rescue
  *bought*; declining doesn't raise the price). The cost is paid at once from the bells in hand,
  so the bells record is the final count; the difficulty keeps following every bell ever touched
  this game (`bellsTouched`), so spending bells never makes the game easier again.
- Accepting spawns a **purple (expiring) bell right under the frog**, same x, active at once:
  the falling frog is guaranteed to land on it, and touching it follows the normal purple flow
  (the yellow bells fly to the new spots, combo restarts at 1).
- **One offer per fall**: declining or letting it expire doesn't bring it back during that fall,
  and it never opens on the ground or before the first bell. After the rescue bell (or any bell)
  is touched, a later fatal fall can be offered again, at the next price.
- The frog, the bells' swing and their activation all run on a **game clock** (`simulationTime`,
  advanced only by simulated time), so slow motion slows them together; only decoration
  (beams, sparks, pop-ins) runs on real time, and the offer's countdown is real time.

## Moving Bells (high up)
- From **15000**, new bells swing sideways, smoothly (slowing down at the edges, like a pendulum).
  Their top speed grows with the height they are born at, up to **30000**, where it is about 75%
  of the frog's sideways speed (only mid-swing): hard, but still catchable.
- The beam from the touched bell chases the moving bell, so it bends (and so do the rescue flights).
- Still fair: a "reachable" bell is timed to pass by its reachable spot exactly when the falling
  frog crosses that height, and the frog can be there in time (same rule as the still bells).
- From **25000**, a touched bell splits into only **2** moving bells: one timed to be reachable,
  the other on a random rhythm (it may or may not pass by in time).
- Bells keep the motion they were born with. `index.html?sky=N` also previews this.

## Bell Distribution
Every split creates:
- an **easy** bell: close, almost straight up — reachable from the frog;
- a **risky** bell: higher and further, usually on the other side — reachable from the frog;
- a **bonus** bell: reachable from the easy *or* the risky bell, not necessarily from the frog.

"Reachable" comes from the jump physics (`horizontalReach`): for a given height above the
starting point it computes how far sideways the frog can travel before passing that height
on the way down, minus a reaction time. Bells get higher and further as more bells are
collected (full difficulty at `difficultyRampBells`), and they keep a minimum distance from
each other and from the side walls.

## Sky (`sky.js`)
The background follows the frog's height (same unit as the "Height" score):

| Height | What happens |
|---|---|
| 0 → 10000 | Sky color fades from white/blue to black |
| 0 → 9500 | The sun sets along an arc, from the top-center out through the bottom-left: slowly at first, turning from yellow to red-orange |
| 7500 → 12500 | The moon rises along the mirrored arc, from the bottom-right to the top-center |
| 10000 → 15000 | Stars appear, more and more as the frog climbs (slow parallax, twinkling) |
| 12500+ | Occasional shooting stars, more frequent the higher it gets |

To preview the sky and the landscape without climbing that high, open `index.html?sky=12500`:
they behave as if the frog were 12500 higher than it is.

## Landscape (`landscape.js`)
A parallax scene between the sky and the game: a lake in the countryside. Each layer scrolls
down at its own speed (far layers slower), giving depth and a feeling of altitude:

| Layer (back to front) | Gone at height |
|---|---|
| Mountains with snow caps | 10000 |
| Far hills | 7000 |
| Hills with little trees | 4500 |
| Forest on the far shore | 2200 |
| Lake (shore reflection, shimmering glints) | 900 |
| Lily pads, lotus flowers and cattails | 250 |

Clouds float at altitudes up to ~8000 and drift sideways; the frog passes them on the way up.
Six butterflies of different colors flutter over the lake, close to the ground, and leave with
the near scenery (~400).

Bells stand out from the scenery with a thin dark outline (for light skies), a golden glow (for
dark backgrounds) and a pulsing halo; expiring bells get the same in purple.
Nothing of the ground is left by the time the stars appear.

Lighting: colors blend through day → golden hour (5000) → dusk (7500) → night (9500), and
far layers are mixed with the sky color (haze). Shapes are SVG generated from fixed random
seeds for the container's size (rebuilt on resize); colors are CSS variables on `#landscape`.

## Sound (`sound.js`)
All sounds are synthesized with the Web Audio API — there are no audio files:
- **Yellow bell**: an ethereal bell with long tails (~5 s) that overlap, its own big reverb, a slow
  shimmer on top and only a hint of metallic partials, to blend with the music. Each yellow bell plays
  a note drawn from a 6-note major pentatonic (C D E G A C): never the current note again, and
  nearby notes are more likely than big leaps, so a run of bells "dances" like a little melody.
- **Purple bell** (rescue): a glassy rising Am7 arpeggio (A C E G C, same pentatonic as everything
  else) with vibrato and slightly detuned voices.
- **Combo**: a short, quiet extra note over the bell, one pentatonic step higher per combo bell
  (from ×2 on, capped two octaves up), so a long combo is heard climbing.
- **Jump from the ground**: a short rising "bloop".

Browsers only allow audio after a user gesture, so the audio starts on the first tap, click or key.

### Ambient music (`music.js`)
Generative and harmonic only — the bells are the melody. Slow pads drift between open voicings
drawn at random from the same pentatonic as the bells (4–6 notes each, a fresh pool every page
load, no named chords), so every bell is in tune with the music. The pads and the continuous
nature loops are pre-rendered once at startup and played back as buffers, so weak phones only
render a handful of nodes live. Close to the ground there is nature: lapping water, frogs, birds
and a breeze, all synthesized.

As the frog climbs:
- nature fades out (frogs and water first, then birds, the wind last);
- music and bells sound further away: a lowpass closes, there is more reverb and less direct sound
  (the bells less so, to stay clear);
- chords change more and more slowly (about 10 s on the ground, ~45 s in space).

`index.html?sky=N` also previews the audio at that height.

## Look & UI (`index.html`, `styles/style.css`)
- Cozy summer palette (cream, peach, honey, leaf green) in CSS variables on `:root`.
- The game sits in a 3:4 "postcard": cream frame, rounded corners and a warm shadow on a sunny
  page with a faint polka-dot pattern (on every screen, see Mobile Support).
- The page around it follows the sky: sunny on the ground, dusk colors around the sunset and a
  starry night when the sky goes black (`--dusk` / `--night` on `<body>`, set by `updatePage()`).
- The ground is grass: blades of different heights, leans and greens, with a few daisies, drawn
  as SVG by `landscape.js` (`buildGrass`) and rebuilt on resize.
- Title screen: rounded golden logo (Fredoka) with a swinging bell, a handwritten "Frog Time"
  tagline (Schoolbell) and a frosted card with the records and the controls (as keycaps).
  Records (height, bells, combo) stay hidden until the first game; a record just beaten gets a
  "new!" badge. Under them, the **last game** (height, final bells, best combo, `lastGame` in
  `localStorage`) shows from the first finished game on, and survives a reload.
- **Share** (title screen, `share.js`): a 1080×1440 picture of the records with the sky drawn
  exactly as it looks at the best height (`sky.drawSnapshot()`: sky color, sun or moon on their
  arcs, stars), so the picture shows how high the frog went. Touch screens open the share sheet
  (HTTPS only); computers download the picture. The button only works with the frog on the ground.
  The link to the game goes in the message and on the picture: it is the page's own address, or
  the published one when running locally (`gameUrl()`).
- The frog is vector art (`frog.js`): Bernard's own big-headed design redrawn as smooth SVG
  shapes in the scenery's language (cream belly so the bell's gold stays the only warm yellow,
  and a soft deep-green outline baked into every pose -- a dilated silhouette copy behind the
  art, built once, no per-frame filter -- so the green body never melts into the forest), in
  the same 5% box the old sprite had, so gameplay is unchanged. The pose
  system is his: idle breathing and blinking on the ground (front paws planted in front of the
  body, like a sitting frog), three-quarter side jumps that follow vertical speed and flip with
  the last direction steered (`jump-up` / `jump-apex` / `jump-down`, same head as idle), a joyful
  closed-eyes `boost` for a moment after a bell pushes it up -- from combo ×2 the boost
  face turns wide-eyed with excitement instead, intensifying with the counter (×2 it is
  born, ×4 happy brows, ×6 golden sparkles at the launch cap, eased continuously between
  stages; a broken combo returns to the plain boost face) -- (leaving golden echoes behind,
  `leaveTrail()`; in free fall, pale "wind" echoes too), a scared wide-eyed flailing `fall` when
  no bell is left within reach (see `canReachABell()`), and a `reach` — gritted teeth, anime
  sweat drop growing with the effort — when a bell sits just out of reach near the apex.
  Poses crossfade and squash/stretch continuously with the physics instead of swapping frames
  (the crossfade is asymmetric -- incoming pose rises fast, outgoing holds then fades, combo
  stages stack cumulatively -- so the composite stays opaque and the background never leaks
  through the body mid-transition, which read as a colour flicker; blinking is eyelids over
  the idle pose for the same reason);
  `prefers-reduced-motion` stills the decoration (and hides the combo sparkles). The share
  card and favicon carry the same baked outline; the echo masks keep the plain silhouette,
  being glows. The old sprite PNGs are no longer used
  (kept in the repo for now); the favicon is the new frog (`assets/images/frog.svg`).
- HUD: height and bells in small frosted chips; a round sound button. On a dark sky the chips
  turn into dark glass (`#container.night`, set by `render()`).
- UI sizes use `--u` (about 1% of the game height, capped by the width on tall phones), so the
  UI scales with the game. The HUD respects the phone's safe areas (notch).

## Code Structure (`script.js`)
- **World coordinates**: `x` in % of the container width, `y` in % of the container height above
  the ground. Everything that moves lives inside `#world`; the camera is a single
  `translateY` on that layer, keeping the frog at most at `cameraAnchor` % of the screen
  (45%, near the middle: it sees what is above and below).
- **State**: the frog lives in `state` (bells in hand, bells ever touched, rescues bought);
  bells in `bells` (`{ x, y, group, el, activeAt }`). Bells created by the same split share a
  `group` — that is how siblings are found. `simulationTime` is the game clock (see Rescue Offer).
- **Main loop** (`frame`): simulates in small steps (`step`, at most `maxStep` ms each, so the
  frog can't pass through a bell on a slow frame), then draws (`render`).
- **Physics**: projectile motion since the jump or last boost
  (`y = startY + velocity·t − ½·gravity·t²`); sideways movement is time-based.
- **Collisions**: computed from the numbers (`touchesBell`), never by measuring the page.
- **Bells**: `activateBell` (score, combo launch, siblings expire, others dissolve, boost),
  `splitBell` (the 3 new bells, placed for the current launch speed), `findReachableSpot` /
  `horizontalReach` (placement), `maybeOfferRescue` (the slow-motion rescue offer).
- **Effects**: `burst` (particles), `drawBeam` (light beams), bell pop-in and dissolve — all with
  the Web Animations API, so they run at the same speed on any refresh rate.

## Mobile Support
- The game is always a 3:4 box, on every screen, so everybody plays in the same space (the
  physics work in % of the game height, so a wider or narrower box would change the difficulty).
- Phones standing up: the game edge to edge on top (no frame, below the notch), with only a cream
  band at its bottom, and the two control guides under it, so fingers never cover the game.
  On very short phones the game gets a little narrower, to leave room for the controls. Lying down (phones, tablets): one control on each side.
- Horizontal speed is defined in % of container height per millisecond, so movement feels the
  same on any screen shape and refresh rate (60 Hz, 120 Hz...).
- Scrolling, zoom, text selection and the long-press menu are disabled inside the game.
  The zoom defence is layered, because iOS Safari ignores `maximum-scale`/`user-scalable`
  (since iOS 10, for accessibility) and a fast double tap on the bottom controls used to
  trigger its double-tap zoom on iPhone: `touch-action: none` covers the whole game tree
  (not just `<body>`), and `script.js` cancels the touch defaults outside real buttons,
  plus `dblclick` and Safari's `gesture*` pinch events. Game input uses pointer events,
  so none of this delays a hop, and mute/share/rescue clicks are exempt from the touch
  cancelling. The viewport meta still carries `maximum-scale=1, user-scalable=no` as a
  signal for browsers/webviews that honour it.

<!-- Pages deploy trigger: 2026-12-30 -->
