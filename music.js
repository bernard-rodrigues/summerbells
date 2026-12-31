/**
 * Generative ambient music and nature sounds, synthesized with the Web Audio API.
 *
 * Harmony only: slow pads that drift between open voicings drawn at random from the same
 * C major pentatonic as the bells (C D E G A), so every bell rings in tune with the music:
 * the bells are the melody. There are no named chords and no progression to follow — each
 * page load draws its own pool of voicings (see randomVoicing), so every session's cloud of
 * harmony is a little different.
 *
 * Nature, close to the ground: lapping water, frogs, birds and a breeze.
 *
 * Height changes everything (see setHeight):
 *   - nature fades out as the frog climbs (frogs and water first, birds, then the wind);
 *   - the music sounds further away: lowpass closing, more reverb, less direct sound;
 *   - voicings change more and more slowly (about 10 s on the ground, ~45 s in space).
 *
 * Cheap on weak phones: the pads and the continuous nature loops are pre-rendered once at
 * startup with OfflineAudioContext (the same synthesis as before, just done a single time)
 * and then played back as plain looping buffers, so the live graph is a handful of buffer
 * sources instead of dozens of oscillators, filters and LFOs running forever. If offline
 * rendering is unavailable (or this is itself an offline preview render), the same synths
 * run live instead, exactly as they used to.
 *
 * Usage: const ambience = SummerAmbience.create(ctx, destination, sharedReverb);
 *        await ambience.ready;            // buffers pre-rendered (opening screen)
 *        ambience.start(time); ambience.schedule(untilTime); ambience.setHeight(height);
 * Pre-rendering runs from create(), gesture or not (OfflineAudioContext needs
 * none), so the opening screen can wait for `ready` and the first press only
 * has to resume the live context and fade the music in.
 */
const SummerAmbience = (() => {
    // --- Harmony: random voicings from C D E G A only (MIDI note numbers, 60 = C4) ---
    const PENTATONIC = [0, 2, 4, 7, 9];            // Pitch classes of C D E G A
    const POOL_SIZE = 16;                          // Voicings drawn (and pre-rendered) per page load
    const PAD_SECONDS = 10;                        // Length of each pre-rendered pad loop
    const WATER_SECONDS = 18;                      // Length of the pre-rendered water loop
    const WIND_SECONDS = 24;                       // Length of the pre-rendered breeze loop (one slow gust)

    // How the music changes with distance (see SummerSynths.buildOutput): very far away in space
    const MUSIC_DISTANCE = {
        reverbSeconds: 2.5, reverbCurve: 2.2,      // Only used without a shared reverb (offline previews)
        cutoff: [9000, 700], dry: [0.85, 0.2], wet: [0.45, 1.1],
    };

    const MUSIC_LEVEL = 0.6;              // Pads sit a little under the yellow bells: they are the background
    const NATURE_LEVEL = 0.55;

    const lerp = (a, b, t) => a + (b - a) * t;
    const between = (min, max) => min + Math.random() * (max - min);
    const progress = (value, start, end) => Math.min(Math.max((value - start) / (end - start), 0), 1);
    const midiToFrequency = (note) => 440 * Math.pow(2, (note - 69) / 12);
    const isPentatonic = (note) => PENTATONIC.includes(note % 12);

    /**
     * One voicing: 4-6 notes drawn from the pentatonic, with just enough shape to stay musical.
     * The bass is weighted towards C and A (the "home" notes, so the cloud keeps some gravity),
     * and it is the only low note — everything else is spread above it with real gaps, because
     * close intervals in the low register turn to mud even when they are consonant on paper.
     */
    const randomVoicing = () => {
        const bassOptions = [];
        for (let note = 36; note <= 50; note++) {
            if (!isPentatonic(note)) continue;
            const pitchClass = note % 12;
            bassOptions.push({ note, weight: pitchClass === 0 || pitchClass === 9 ? 3 : 1 });   // C and A
        }
        let pick = Math.random() * bassOptions.reduce((sum, option) => sum + option.weight, 0);
        const bass = bassOptions.find(option => (pick -= option.weight) < 0).note;

        const upperCount = 3 + Math.floor(Math.random() * 3);          // 4-6 voices in total
        const candidates = [];
        for (let note = Math.max(52, bass + 7); note <= 69; note++) {
            if (isPentatonic(note)) candidates.push(note);
        }
        // Draw upper voices with a minimum gap between neighbours; relax the gap only if
        // the draw keeps failing to fit enough voices in.
        for (const minGap of [3, 2]) {
            for (let attempt = 0; attempt < 40; attempt++) {
                const shuffled = [...candidates].sort(() => Math.random() - 0.5);
                const upper = [];
                for (const note of shuffled) {
                    if (upper.every(other => Math.abs(other - note) >= minGap)) upper.push(note);
                    if (upper.length === upperCount) break;
                }
                if (upper.length === upperCount) return [bass, ...upper.sort((a, b) => a - b)];
            }
        }
        return [bass, 55, 60, 64];                                     // Practically unreachable safety net
    };

    const create = (ctx, destination, sharedReverb = null) => {
        const output = SummerSynths.buildOutput(ctx, destination, MUSIC_DISTANCE, sharedReverb);

        const musicBus = ctx.createGain();
        musicBus.gain.value = 0;                           // Fades in on start()
        musicBus.connect(output.input);

        const natureBus = ctx.createGain();
        natureBus.gain.value = 0;
        natureBus.connect(output.input);

        let height = 0;
        let distance = 0;
        let started = false;
        let nextChordAt = null;
        let nextFrogAt = null;
        let nextBirdAt = null;
        let currentVoicing = null;                         // Index into the pool (or note list, live fallback)

        // Pre-rendering needs OfflineAudioContext, and makes no sense inside an offline
        // preview render itself (schedule() there runs once, synchronously) — those cases
        // fall back to running the synths live.
        const OfflineContext = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
        let preRender = Boolean(OfflineContext) && typeof ctx.startRendering !== 'function';
        const pool = [];                                   // Pre-rendered pad buffers, filled in as they finish

        // How present each nature sound is (0..1), from the height
        const levels = {
            water: () => 1 - progress(height, 0, 900),
            frogs: () => 1 - progress(height, 0, 600),
            birds: () => 1 - progress(height, 150, 2600),
            wind: () => lerp(0.35, 1, progress(height, 0, 1500)) * (1 - progress(height, 3500, 8000)),
        };

        // =================================================================
        // Synths (shared by the pre-renderer and the live fallback)
        // =================================================================

        const noiseBuffer = (audioCtx, seconds, brown) => {
            const buffer = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * seconds), audioCtx.sampleRate);
            const data = buffer.getChannelData(0);
            let last = 0;
            for (let i = 0; i < data.length; i++) {
                const white = Math.random() * 2 - 1;
                if (brown) { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.5; }
                else data[i] = white;
            }
            return buffer;
        };

        const lfo = (audioCtx, frequency, depth, target, start, stopAt) => {
            const oscillator = audioCtx.createOscillator();
            oscillator.frequency.value = frequency;
            const gain = audioCtx.createGain();
            gain.gain.value = depth;
            oscillator.connect(gain).connect(target);
            oscillator.start(start);
            if (Number.isFinite(stopAt)) oscillator.stop(stopAt);
        };

        /** One voicing: detuned saw pairs through a slowly breathing lowpass, plus a warm sub */
        const buildPad = (audioCtx, destinationNode, notes, start, stopAt) => {
            const filter = audioCtx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = between(700, 1000);
            filter.Q.value = 0.6;
            filter.connect(destinationNode);

            // The filter "breathes" very slowly
            lfo(audioCtx, between(0.04, 0.09), 350, filter.frequency, start, stopAt);

            const voiceGain = 0.11 / notes.length;
            notes.forEach((note, i) => {
                for (const detune of [-8, 7]) {
                    const oscillator = audioCtx.createOscillator();
                    oscillator.type = 'sawtooth';
                    oscillator.frequency.value = midiToFrequency(note);
                    oscillator.detune.value = detune + between(-2, 2);
                    const gain = audioCtx.createGain();
                    gain.gain.value = voiceGain * (i === 0 ? 1.3 : 1);      // A little more bass
                    oscillator.connect(gain).connect(filter);
                    oscillator.start(start);
                    if (Number.isFinite(stopAt)) oscillator.stop(stopAt);
                }
            });
            // Soft sine an octave below the bass note, for warmth
            const sub = audioCtx.createOscillator();
            sub.frequency.value = midiToFrequency(notes[0] - 12);
            const subGain = audioCtx.createGain();
            subGain.gain.value = 0.05;
            sub.connect(subGain).connect(destinationNode);
            sub.start(start);
            if (Number.isFinite(stopAt)) sub.stop(stopAt);
        };

        /** Lapping water: band-passed noise with slow, irregular swells */
        const buildWater = (audioCtx, destinationNode, start, stopAt) => {
            const source = audioCtx.createBufferSource();
            source.buffer = noiseBuffer(audioCtx, 4, false);
            source.loop = true;
            const band = audioCtx.createBiquadFilter();
            band.type = 'bandpass';
            band.frequency.value = 700;
            band.Q.value = 0.9;
            const swell = audioCtx.createGain();
            swell.gain.value = 0.05;
            lfo(audioCtx, 0.23, 0.03, swell.gain, start, stopAt);
            lfo(audioCtx, 0.37, 0.02, swell.gain, start, stopAt);
            lfo(audioCtx, 0.11, 250, band.frequency, start, stopAt);
            source.connect(band).connect(swell).connect(destinationNode);
            source.start(start);
            if (Number.isFinite(stopAt)) source.stop(stopAt);
        };

        /** Breeze: deep brown noise with slow gusts */
        const buildWind = (audioCtx, destinationNode, start, stopAt) => {
            const source = audioCtx.createBufferSource();
            source.buffer = noiseBuffer(audioCtx, 6, true);
            source.loop = true;
            const low = audioCtx.createBiquadFilter();
            low.type = 'lowpass';
            low.frequency.value = 450;
            lfo(audioCtx, 0.06, 250, low.frequency, start, stopAt);
            const gust = audioCtx.createGain();
            gust.gain.value = 0.12;
            lfo(audioCtx, 0.045, 0.07, gust.gain, start, stopAt);
            source.connect(low).connect(gust).connect(destinationNode);
            source.start(start);
            if (Number.isFinite(stopAt)) source.stop(stopAt);
        };

        /**
         * Renders a synth into a seamless mono loop buffer. A little extra is rendered at
         * both ends: the head is warm-up (filters settling, oscillators leaving their
         * aligned start phases) and the tail is crossfaded over the loop point, so the
         * wrap is inaudible.
         */
        const renderLoop = async (build, seconds) => {
            const warmUp = 2;
            const crossfade = 2;
            const rate = ctx.sampleRate;
            const total = warmUp + seconds + crossfade;
            const offline = new OfflineContext(1, Math.ceil(total * rate), rate);
            build(offline, offline.destination, 0, total);
            const rendered = await offline.startRendering();
            const source = rendered.getChannelData(0);

            const buffer = ctx.createBuffer(1, Math.floor(seconds * rate), rate);
            const data = buffer.getChannelData(0);
            const head = Math.floor(warmUp * rate);
            const fadeSamples = Math.floor(crossfade * rate);
            for (let i = 0; i < data.length; i++) {
                if (i < fadeSamples) {
                    const t = i / fadeSamples;
                    data[i] = source[head + i] * t + source[head + data.length + i] * (1 - t);
                } else {
                    data[i] = source[head + i];
                }
            }
            return buffer;
        };

        // =================================================================
        // Pads
        // =================================================================

        /** Plays one pre-rendered voicing, faded in and out over the crossfade */
        const playPadBuffer = (buffer, start, hold, fade) => {
            const end = start + fade + hold + fade;
            const envelope = ctx.createGain();
            envelope.gain.setValueAtTime(0, start);
            envelope.gain.linearRampToValueAtTime(1, start + fade);
            envelope.gain.setValueAtTime(1, start + fade + hold);
            envelope.gain.linearRampToValueAtTime(0, end);
            envelope.connect(musicBus);

            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.loop = true;
            source.connect(envelope);
            // A random entry point, so a returning voicing never sounds like a repeat
            source.start(start, between(0, buffer.duration));
            source.stop(end + 0.1);
        };

        /** Live fallback: the same voicing synthesized on the spot */
        const playPadLive = (notes, start, hold, fade) => {
            const end = start + fade + hold + fade;
            const envelope = ctx.createGain();
            envelope.gain.setValueAtTime(0, start);
            envelope.gain.linearRampToValueAtTime(1, start + fade);
            envelope.gain.setValueAtTime(1, start + fade + hold);
            envelope.gain.linearRampToValueAtTime(0, end);
            envelope.connect(musicBus);
            buildPad(ctx, envelope, notes, start, end + 0.1);
        };

        const scheduleChords = (until) => {
            if (preRender && pool.length === 0) return;    // First voicing still rendering
            // Never catch up on a backlog (late pool, long hiccup): start from now
            if (nextChordAt < ctx.currentTime - 0.1) nextChordAt = ctx.currentTime + 0.05;
            while (nextChordAt < until) {
                // Higher up: longer voicings and longer crossfades
                const fade = lerp(4, 14, distance) * between(0.85, 1.15);
                const hold = lerp(6, 32, distance) * between(0.8, 1.2);
                if (preRender) {
                    let index = Math.floor(Math.random() * pool.length);
                    if (pool.length > 1 && index === currentVoicing) {
                        index = (index + 1 + Math.floor(Math.random() * (pool.length - 1))) % pool.length;
                    }
                    currentVoicing = index;
                    playPadBuffer(pool[index], nextChordAt, hold, fade);
                } else {
                    let notes = randomVoicing();
                    if (currentVoicing && notes.join() === currentVoicing.join()) notes = randomVoicing();
                    currentVoicing = notes;
                    playPadLive(notes, nextChordAt, hold, fade);
                }
                nextChordAt += fade + hold;                // The next voicing fades in while this one fades out
            }
        };

        // =================================================================
        // Nature
        // =================================================================

        const panned = (pan) => {
            const panner = ctx.createStereoPanner();
            panner.pan.value = pan;
            panner.connect(natureBus);
            return panner;
        };

        /**
         * A continuous nature loop (water or wind). With pre-rendering it is one buffer
         * source, and it is disconnected altogether while its level is zero high up —
         * a node at gain zero costs the same as an audible one. In the live fallback the
         * synth chain just runs, as before.
         */
        const makeNatureLoop = (pan, level) => {
            const levelGain = ctx.createGain();
            levelGain.gain.value = 0;
            levelGain.connect(panned(pan));
            return { levelGain, level, buffer: null, source: null, stopTimer: null, live: false };
        };
        const water = makeNatureLoop(-0.2, levels.water);
        const wind = makeNatureLoop(0.15, levels.wind);
        const frogsLevel = { value: 1 };
        const birdsLevel = { value: 1 };

        const updateNatureLoop = (loop, time) => {
            const level = loop.level();
            loop.levelGain.gain.setTargetAtTime(level, time, 0.8);
            if (!preRender || !loop.buffer) return;        // Live chain, or buffer still rendering
            if (level > 0.02) {
                if (loop.stopTimer) { clearTimeout(loop.stopTimer); loop.stopTimer = null; }
                if (started && !loop.source) {
                    const source = ctx.createBufferSource();
                    source.buffer = loop.buffer;
                    source.loop = true;
                    source.connect(loop.levelGain);
                    source.start(Math.max(time, ctx.currentTime));
                    loop.source = source;
                }
            } else if (level <= 0.001 && loop.source && !loop.stopTimer) {
                // Let the fade finish, then stop paying for the node until we descend again
                loop.stopTimer = setTimeout(() => {
                    loop.stopTimer = null;
                    if (loop.level() > 0.02 || !loop.source) return;
                    try { loop.source.stop(); } catch { /* already stopped */ }
                    loop.source.disconnect();
                    loop.source = null;
                }, 3000);
            }
        };

        const startNatureLive = (time, onlyMissing = false) => {
            if (!water.live && !(onlyMissing && water.buffer)) {
                water.live = true; buildWater(ctx, water.levelGain, time, Infinity);
            }
            if (!wind.live && !(onlyMissing && wind.buffer)) {
                wind.live = true; buildWind(ctx, wind.levelGain, time, Infinity);
            }
        };

        /** A frog: 2-3 low buzzy pulses, slightly falling in pitch */
        const croak = (time, level) => {
            const out = panned(between(-0.8, 0.8));
            const base = between(85, 125);
            const pulses = Math.random() < 0.5 ? 2 : 3;
            for (let p = 0; p < pulses; p++) {
                const start = time + p * between(0.1, 0.13);
                const oscillator = ctx.createOscillator();
                oscillator.type = 'sawtooth';
                oscillator.frequency.setValueAtTime(base, start);
                oscillator.frequency.exponentialRampToValueAtTime(base * 0.85, start + 0.08);
                const band = ctx.createBiquadFilter();
                band.type = 'bandpass';
                band.frequency.value = between(450, 650);
                band.Q.value = 3;
                const envelope = ctx.createGain();
                envelope.gain.setValueAtTime(0.0001, start);
                envelope.gain.exponentialRampToValueAtTime(0.35 * level, start + 0.012);
                envelope.gain.exponentialRampToValueAtTime(0.0001, start + 0.09);
                oscillator.connect(band).connect(envelope).connect(out);
                oscillator.start(start);
                oscillator.stop(start + 0.12);
            }
        };

        /** A bird: a short phrase of quick whistled chirps */
        const chirp = (time, level) => {
            const out = panned(between(-0.9, 0.9));
            const base = between(2300, 3600);
            const count = 2 + Math.floor(Math.random() * 4);
            const rising = Math.random() < 0.6;
            let start = time;
            for (let i = 0; i < count; i++) {
                const from = base * between(0.9, 1.15);
                const to = from * (rising ? between(1.2, 1.6) : between(0.6, 0.8));
                const length = between(0.04, 0.08);
                const oscillator = ctx.createOscillator();
                oscillator.frequency.setValueAtTime(from, start);
                oscillator.frequency.exponentialRampToValueAtTime(to, start + length);
                const envelope = ctx.createGain();
                envelope.gain.setValueAtTime(0.0001, start);
                envelope.gain.exponentialRampToValueAtTime(0.05 * level, start + 0.008);
                envelope.gain.exponentialRampToValueAtTime(0.0001, start + length);
                oscillator.connect(envelope).connect(out);
                oscillator.start(start);
                oscillator.stop(start + length + 0.02);
                start += length + between(0.03, 0.09);
            }
        };

        const scheduleNature = (until) => {
            if (nextFrogAt < ctx.currentTime - 0.1) nextFrogAt = ctx.currentTime + between(1, 3);
            if (nextBirdAt < ctx.currentTime - 0.1) nextBirdAt = ctx.currentTime + between(0.5, 2);
            while (nextFrogAt < until) {
                if (frogsLevel.value > 0.02) croak(nextFrogAt, frogsLevel.value);
                nextFrogAt += between(2.5, 7);
            }
            while (nextBirdAt < until) {
                if (birdsLevel.value > 0.02) chirp(nextBirdAt, birdsLevel.value);
                nextBirdAt += between(1.5, 5);
            }
        };

        // =================================================================
        // Pre-rendering (sequential, so a weak phone is never asked for sixteen
        // renders at once; the music starts as soon as the first voicing lands)
        // =================================================================

        // Resolves when every buffer is rendered (or the live fallback has taken
        // over): the opening screen waits on this before saying "press any button"
        let markReady;
        const ready = new Promise((resolve) => { markReady = resolve; });
        if (preRender) {
            (async () => {
                try {
                    water.buffer = await renderLoop(
                        (offline, destinationNode, start, stopAt) => buildWater(offline, destinationNode, start, stopAt),
                        WATER_SECONDS);
                    if (started) updateNatureLoop(water, ctx.currentTime);
                    wind.buffer = await renderLoop(
                        (offline, destinationNode, start, stopAt) => buildWind(offline, destinationNode, start, stopAt),
                        WIND_SECONDS);
                    if (started) updateNatureLoop(wind, ctx.currentTime);

                    const seen = new Set();
                    while (pool.length < POOL_SIZE) {
                        const notes = randomVoicing();
                        if (seen.has(notes.join())) continue;      // No twin voicings in the pool
                        seen.add(notes.join());
                        pool.push(await renderLoop(
                            (offline, destinationNode, start, stopAt) =>
                                buildPad(offline, destinationNode, notes, start, stopAt),
                            PAD_SECONDS));
                    }
                } catch {
                    // Offline rendering refused somewhere along the way: keep whatever
                    // finished, and run the rest live rather than going silent.
                    if (pool.length === 0) {
                        preRender = false;
                        currentVoicing = null;
                        if (started) startNatureLive(ctx.currentTime);
                    } else if ((!water.buffer || !wind.buffer) && started) {
                        startNatureLive(ctx.currentTime, true);
                    }
                } finally {
                    markReady();
                }
            })();
        } else {
            markReady();                                   // Live synths: nothing to wait for
        }

        // =================================================================
        // Public
        // =================================================================

        const applyHeight = (time) => {
            updateNatureLoop(water, time);
            updateNatureLoop(wind, time);
            frogsLevel.value = levels.frogs();
            birdsLevel.value = levels.birds();
            output.setDistance(distance);
        };

        /**
         * Starts the music (fading in) and the continuous nature sounds.
         * `fade` is the music's fade-in in seconds (nature a touch quicker);
         * the opening reveal passes a shorter one than the old first-tap start,
         * because the buffers are already rendered by then.
         */
        const start = (time, fade = 4) => {
            if (started) return;
            started = true;
            nextChordAt = time;
            nextFrogAt = time + between(1, 3);
            nextBirdAt = time + between(0.5, 2);
            musicBus.gain.setValueAtTime(0, time);
            musicBus.gain.linearRampToValueAtTime(MUSIC_LEVEL, time + fade);
            natureBus.gain.setValueAtTime(0, time);
            natureBus.gain.linearRampToValueAtTime(NATURE_LEVEL, time + fade * 0.75);
            if (!preRender) startNatureLive(time);
            applyHeight(time);
        };

        /** Schedules voicings and nature events up to `until` (AudioContext time) */
        const schedule = (until) => {
            if (nextChordAt === null) return;
            scheduleChords(until);
            scheduleNature(until);
        };

        /** Height in the score's unit: nature fades, the music goes far away and slows down */
        const setHeight = (value) => {
            height = value;
            distance = SummerSynths.distanceAt(value);
            applyHeight(ctx.currentTime);
        };

        /** How many buffers are rendered so far (water + wind + pad pool) */
        const buffersReady = () => (water.buffer ? 1 : 0) + (wind.buffer ? 1 : 0) + pool.length;

        return { start, schedule, setHeight, ready, buffersReady, isStarted: () => started };
    };

    return { create };
})();
