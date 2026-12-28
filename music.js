/**
 * Generative ambient music and nature sounds, synthesized with the Web Audio API.
 *
 * Harmony only: slow pads that drift between open chords built from the same C major pentatonic
 * as the bells (C D E G A), so every bell rings in tune with the music: the bells are the melody.
 *
 * Nature, close to the ground: lapping water, frogs, birds and a breeze.
 *
 * Height changes everything (see setHeight):
 *   - nature fades out as the frog climbs (frogs and water first, birds, then the wind);
 *   - the music sounds further away: lowpass closing, more reverb, less direct sound;
 *   - chords change more and more slowly (about 10 s on the ground, ~45 s in space).
 *
 * Works with a live AudioContext (schedule() is called a few seconds ahead, repeatedly)
 * or an OfflineAudioContext (schedule() once until the end) to render previews.
 *
 * Usage: const ambience = SummerAmbience.create(ctx, destination, sharedReverb);
 *        ambience.start(time); ambience.schedule(untilTime); ambience.setHeight(height);
 */
const SummerAmbience = (() => {
    // --- Harmony: open voicings using only C D E G A (MIDI note numbers, 60 = C4) ---
    const CHORDS = {
        'C6/9': [48, 55, 62, 64, 69],
        'Am7': [45, 52, 55, 60, 64],
        'D7sus4': [50, 57, 60, 67],
        'Em7(11)': [40, 52, 62, 67, 69],
        'G6sus4': [43, 50, 60, 64],
        'Csus2': [36, 48, 55, 62, 67],
    };
    // C and Am feel like "home", so they come back more often
    const CHORD_WEIGHTS = { 'C6/9': 3, 'Am7': 3, 'D7sus4': 2, 'Em7(11)': 2, 'G6sus4': 2, 'Csus2': 2 };

    // How the music changes with distance (see SummerSynths.buildOutput): very far away in space
    const MUSIC_DISTANCE = {
        reverbSeconds: 6, reverbCurve: 2.2,
        cutoff: [9000, 700], dry: [0.85, 0.2], wet: [0.45, 1.1],
    };

    const MUSIC_LEVEL = 0.7;              // Pads, about level with the yellow bells (they blend in)
    const NATURE_LEVEL = 0.55;

    const lerp = (a, b, t) => a + (b - a) * t;
    const between = (min, max) => min + Math.random() * (max - min);
    const progress = (value, start, end) => Math.min(Math.max((value - start) / (end - start), 0), 1);
    const midiToFrequency = (note) => 440 * Math.pow(2, (note - 69) / 12);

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
        let currentChord = null;
        let nextChordAt = null;
        let nextFrogAt = null;
        let nextBirdAt = null;

        // How present each nature sound is (0..1), from the height
        const levels = {
            water: () => 1 - progress(height, 0, 900),
            frogs: () => 1 - progress(height, 0, 600),
            birds: () => 1 - progress(height, 150, 2600),
            wind: () => lerp(0.35, 1, progress(height, 0, 1500)) * (1 - progress(height, 3500, 8000)),
        };

        // =================================================================
        // Pads
        // =================================================================

        const pickChord = () => {
            const options = Object.keys(CHORDS).filter(name => name !== currentChord);
            let pick = Math.random() * options.reduce((sum, name) => sum + CHORD_WEIGHTS[name], 0);
            return options.find(name => (pick -= CHORD_WEIGHTS[name]) < 0);
        };

        /** One chord: detuned saw pairs through a slowly breathing lowpass, faded in and out */
        const playChord = (notes, start, hold, fade) => {
            const end = start + fade + hold + fade;

            const envelope = ctx.createGain();
            envelope.gain.setValueAtTime(0, start);
            envelope.gain.linearRampToValueAtTime(1, start + fade);
            envelope.gain.setValueAtTime(1, start + fade + hold);
            envelope.gain.linearRampToValueAtTime(0, end);
            envelope.connect(musicBus);

            const filter = ctx.createBiquadFilter();
            filter.type = 'lowpass';
            filter.frequency.value = between(700, 1000);
            filter.Q.value = 0.6;
            filter.connect(envelope);

            // The filter "breathes" very slowly
            const breath = ctx.createOscillator();
            const breathDepth = ctx.createGain();
            breath.frequency.value = between(0.04, 0.09);
            breathDepth.gain.value = 350;
            breath.connect(breathDepth).connect(filter.frequency);
            breath.start(start);
            breath.stop(end + 0.1);

            const voiceGain = 0.11 / notes.length;
            notes.forEach((note, i) => {
                for (const detune of [-8, 7]) {
                    const oscillator = ctx.createOscillator();
                    oscillator.type = 'sawtooth';
                    oscillator.frequency.value = midiToFrequency(note);
                    oscillator.detune.value = detune + between(-2, 2);
                    const gain = ctx.createGain();
                    gain.gain.value = voiceGain * (i === 0 ? 1.3 : 1);      // A little more bass
                    oscillator.connect(gain).connect(filter);
                    oscillator.start(start);
                    oscillator.stop(end + 0.1);
                }
            });
            // Soft sine an octave below the bass note, for warmth
            const sub = ctx.createOscillator();
            sub.frequency.value = midiToFrequency(notes[0] - 12);
            const subGain = ctx.createGain();
            subGain.gain.value = 0.05;
            sub.connect(subGain).connect(envelope);
            sub.start(start);
            sub.stop(end + 0.1);
        };

        const scheduleChords = (until) => {
            while (nextChordAt < until) {
                currentChord = pickChord();
                // Higher up: longer chords and longer crossfades
                const fade = lerp(4, 14, distance) * between(0.85, 1.15);
                const hold = lerp(6, 32, distance) * between(0.8, 1.2);
                playChord(CHORDS[currentChord], nextChordAt, hold, fade);
                nextChordAt += fade + hold;                // The next chord fades in while this one fades out
            }
        };

        // =================================================================
        // Nature
        // =================================================================

        const noiseBuffer = (seconds, brown) => {
            const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
            const data = buffer.getChannelData(0);
            let last = 0;
            for (let i = 0; i < data.length; i++) {
                const white = Math.random() * 2 - 1;
                if (brown) { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.5; }
                else data[i] = white;
            }
            return buffer;
        };

        const lfo = (frequency, depth, target, start) => {
            const oscillator = ctx.createOscillator();
            oscillator.frequency.value = frequency;
            const gain = ctx.createGain();
            gain.gain.value = depth;
            oscillator.connect(gain).connect(target);
            oscillator.start(start);
        };

        const panned = (pan) => {
            const panner = ctx.createStereoPanner();
            panner.pan.value = pan;
            panner.connect(natureBus);
            return panner;
        };

        const waterLevel = ctx.createGain();
        const windLevel = ctx.createGain();
        const frogsLevel = { value: 1 };
        const birdsLevel = { value: 1 };

        /** Lapping water: band-passed noise with slow, irregular swells */
        const startWater = (start) => {
            const source = ctx.createBufferSource();
            source.buffer = noiseBuffer(4, false);
            source.loop = true;
            const band = ctx.createBiquadFilter();
            band.type = 'bandpass';
            band.frequency.value = 700;
            band.Q.value = 0.9;
            const swell = ctx.createGain();
            swell.gain.value = 0.05;
            lfo(0.23, 0.03, swell.gain, start);
            lfo(0.37, 0.02, swell.gain, start);
            lfo(0.11, 250, band.frequency, start);
            source.connect(band).connect(swell).connect(waterLevel).connect(panned(-0.2));
            source.start(start);
        };

        /** Breeze: deep brown noise with slow gusts */
        const startWind = (start) => {
            const source = ctx.createBufferSource();
            source.buffer = noiseBuffer(6, true);
            source.loop = true;
            const low = ctx.createBiquadFilter();
            low.type = 'lowpass';
            low.frequency.value = 450;
            lfo(0.06, 250, low.frequency, start);
            const gust = ctx.createGain();
            gust.gain.value = 0.12;
            lfo(0.045, 0.07, gust.gain, start);
            source.connect(low).connect(gust).connect(windLevel).connect(panned(0.15));
            source.start(start);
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
        // Public
        // =================================================================

        /** Starts the music (fading in) and the continuous nature sounds */
        const start = (time) => {
            nextChordAt = time;
            nextFrogAt = time + between(1, 3);
            nextBirdAt = time + between(0.5, 2);
            musicBus.gain.setValueAtTime(0, time);
            musicBus.gain.linearRampToValueAtTime(MUSIC_LEVEL, time + 4);
            natureBus.gain.setValueAtTime(0, time);
            natureBus.gain.linearRampToValueAtTime(NATURE_LEVEL, time + 3);
            startWater(time);
            startWind(time);
            applyHeight(time);
        };

        /** Schedules chords and nature events up to `until` (AudioContext time) */
        const schedule = (until) => {
            if (nextChordAt === null) return;
            scheduleChords(until);
            scheduleNature(until);
        };

        const applyHeight = (time) => {
            waterLevel.gain.setTargetAtTime(levels.water(), time, 0.8);
            windLevel.gain.setTargetAtTime(levels.wind(), time, 0.8);
            frogsLevel.value = levels.frogs();
            birdsLevel.value = levels.birds();
            output.setDistance(distance);
        };

        /** Height in the score's unit: nature fades, the music goes far away and slows down */
        const setHeight = (value) => {
            height = value;
            distance = SummerSynths.distanceAt(value);
            applyHeight(ctx.currentTime);
        };

        return { start, schedule, setHeight };
    };

    return { create };
})();
