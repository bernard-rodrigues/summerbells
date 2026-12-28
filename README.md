# Summer Bells — Frog Time

A small browser game: a frog jumps from the ground and keeps climbing by touching bells.
Each bell boosts the frog upwards and splits into three new bells. The game ends when the
frog falls back to the ground. It tracks the maximum height and the number of bells, with
records saved in `localStorage`.

Plain HTML/CSS/JS, no build step. To run locally, serve the folder (e.g. `npx http-server`)
and open it in a browser; on a phone, use the computer's local IP on the same Wi-Fi.

## Controls
- **Click**, **Spacebar** or **tap**: jump (when the frog is on the ground)
- **A / D** or **Left / Right arrows**: move sideways
- **Touch screens**: hold and drag a finger to steer — the frog moves towards the finger
- **M** or the speaker button (top-left): sound on/off (remembered between visits)

## Bell Rules
- The game starts with a single bell.
- Touching a bell destroys it and splits it into **3 new bells**, shown as beams of light
  going out to where each one appears. A new bell can only be touched once its beam arrives.
- The **2 siblings** of the touched bell (the bells born together with it) survive **one more
  round**: they turn purple and translucent (`.expiring`). **Every other bell dissolves.**
- Expiring bells only catch the frog while it is **falling**: going up, the frog passes through
  them, so it can't accidentally wipe out the newer bells.
- When a leftover saves the frog, the yellow bells don't vanish: they **fly** to the 3 new spots
  (reachable from the frog), leaving a trail of light. The rules are the same; only the visuals change.
- So there are never more than 5 bells on screen, and a missed bell is at most one second chance.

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
- **Jump from the ground**: a short rising "bloop".

Browsers only allow audio after a user gesture, so the audio starts on the first tap, click or key.

### Ambient music (`music.js`)
Generative and harmonic only — the bells are the melody. Slow pads drift between open chords
built from the same pentatonic as the bells (C6/9, Am7, D7sus4, Em7(11), G6sus4, Csus2), so every
bell is in tune with the music. Close to the ground there is nature: lapping water, frogs, birds
and a breeze, all synthesized.

As the frog climbs:
- nature fades out (frogs and water first, then birds, the wind last);
- music and bells sound further away: a lowpass closes, there is more reverb and less direct sound
  (the bells less so, to stay clear);
- chords change more and more slowly (about 10 s on the ground, ~45 s in space).

`index.html?sky=N` also previews the audio at that height.

## Code Structure (`script.js`)
- **World coordinates**: `x` in % of the container width, `y` in % of the container height above
  the ground. Everything that moves lives inside `#world`; the camera is a single
  `translateY` on that layer, keeping the frog at most at `cameraAnchor` % of the screen.
- **State**: the frog lives in `state`; bells in `bells` (`{ x, y, group, el, activeAt }`).
  Bells created by the same split share a `group` — that is how siblings are found.
- **Main loop** (`frame`): simulates in small steps (`step`, at most `maxStep` ms each, so the
  frog can't pass through a bell on a slow frame), then draws (`render`).
- **Physics**: projectile motion since the jump or last boost
  (`y = startY + velocity·t − ½·gravity·t²`); sideways movement is time-based.
- **Collisions**: computed from the numbers (`touchesBell`), never by measuring the page.
- **Bells**: `activateBell` (score, siblings expire, others dissolve, boost), `splitBell`
  (the 3 new bells), `findReachableSpot` / `horizontalReach` (placement).
- **Effects**: `burst` (particles), `drawBeam` (light beams), bell pop-in and dissolve — all with
  the Web Animations API, so they run at the same speed on any refresh rate.

## Mobile Support
- The game area is 3:4 on wide screens and fills the whole screen on phones in portrait.
- Horizontal speed is defined in % of container height per millisecond, so movement feels the
  same on any screen shape and refresh rate (60 Hz, 120 Hz...).
- Scrolling, zoom, text selection and the long-press menu are disabled inside the game.
