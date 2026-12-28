/**
 * Sound effects, synthesized with the Web Audio API (no audio files).
 *
 *   - Yellow bell: an ethereal bell with long overlapping tails and its own big reverb (only a hint
 *     of metallic partials, a slow shimmer on top). Each bell plays a note
 *     drawn from a 6-note major pentatonic (C D E G A C), never the same note twice in a row and
 *     preferring nearby notes, so a run of bells "dances" like a little melody.
 *   - Purple (expiring) bell: a glassy, "magical" rescue: a quick rising Am7 arpeggio (same scale) with vibrato
 *     and slightly detuned voices.
 *   - Jump from the ground: a short rising "bloop".
 *
 * Browsers only allow audio after a user gesture, so the audio context is created/resumed on the
 * first tap, click or key press. Mute state is saved in localStorage.
 *
 * The synth functions take (context, output, time) so they can also be rendered offline.
 */
const SummerSynths = (() => {
    const semitones = (frequency, steps) => frequency * Math.pow(2, steps / 12);

    /** One oscillator with an attack/decay envelope (and an optional pitch glide or vibrato) */
    const voice = (ctx, output, {
        type = 'sine', frequency, start, attack = 0.005, decay, gain,
        detune = 0, glideTo = null, glideTime = 0, vibrato = 0,
    }) => {
        const oscillator = ctx.createOscillator();
        oscillator.type = type;
        oscillator.detune.value = detune;
        oscillator.frequency.setValueAtTime(frequency, start);
        if (glideTo) oscillator.frequency.exponentialRampToValueAtTime(glideTo, start + glideTime);

        if (vibrato > 0) {
            const lfo = ctx.createOscillator();
            const depth = ctx.createGain();
            lfo.frequency.value = 6;
            depth.gain.value = frequency * vibrato;
            lfo.connect(depth).connect(oscillator.frequency);
            lfo.start(start);
            lfo.stop(start + attack + decay + 0.1);
        }

        const envelope = ctx.createGain();
        envelope.gain.setValueAtTime(0.0001, start);
        envelope.gain.exponentialRampToValueAtTime(gain, start + attack);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);

        oscillator.connect(envelope).connect(output);
        oscillator.start(start);
        oscillator.stop(start + attack + decay + 0.1);
    };

    // Major pentatonic from C5 up to the next C (semitones above the tonic)
    const SCALE = [0, 2, 4, 7, 9, 12];
    const TONIC = 523.25;

    /**
     * Picks the next note (index into SCALE): never the current one, and nearby notes are more
     * likely than big leaps, which is how singable melodies move
     */
    const nextNote = (current) => {
        const LEAP_WEIGHTS = [0, 5, 3, 2, 1, 1];          // By distance in scale steps
        const options = SCALE.map((_, index) => ({ index, weight: current === null ? 1 : LEAP_WEIGHTS[Math.abs(index - current)] }));
        let pick = Math.random() * options.reduce((sum, option) => sum + option.weight, 0);
        return options.find(option => (pick -= option.weight) < 0).index;
    };

    /**
     * Ethereal bell; `note` is an index into the pentatonic SCALE.
     * Long tails that overlap with the next bells, a slow shimmer on top, and only a hint of the
     * metallic (inharmonic) partials, so it blends with the ambient pads.
     */
    const BELL_LEVEL = 0.8;               // Overall volume of the yellow bells (balanced with the music)

    const yellowBell = (ctx, output, time, note = 0) => {
        const frequency = semitones(TONIC, SCALE[note]);

        const partials = [
            { ratio: 1, gain: 0.075, attack: 0.006, decay: 4.8 },                 // Body
            { ratio: 1, gain: 0.04, attack: 0.006, decay: 4.2, detune: 6 },       // Slow, gentle beating
            { ratio: 2, gain: 0.03, attack: 0.008, decay: 2.8 },                  // Octave
            { ratio: 2.76, gain: 0.012, attack: 0.004, decay: 0.7 },              // A hint of bell metal
            { ratio: 4.07, gain: 0.005, attack: 0.003, decay: 0.35 },
            { ratio: 4, gain: 0.01, attack: 0.18, decay: 2.2 },                   // Airy shimmer, fades in
        ];
        for (const p of partials) {
            voice(ctx, output, {
                frequency: frequency * p.ratio, detune: p.detune || 0,
                start: time, attack: p.attack, decay: p.decay, gain: p.gain * BELL_LEVEL,
            });
        }
        // Strike: a soft touch at the start
        voice(ctx, output, { type: 'triangle', frequency: frequency * 6, start: time, attack: 0.002, decay: 0.03, gain: 0.008 * BELL_LEVEL });
    };

    /**
     * Glassy rescue: rising Am7 arpeggio (A C E G C), detuned pairs with vibrato.
     * Every note is in the bells' pentatonic, so it blends with the music too.
     */
    const purpleBell = (ctx, output, time) => {
        const root = 440;                  // A4: below most of the yellow bells
        [0, 3, 7, 10, 15].forEach((step, i) => {
            const start = time + i * 0.055;
            const frequency = semitones(root, step);
            for (const detune of [-9, 9]) {
                voice(ctx, output, {
                    type: 'triangle', frequency, start, attack: 0.025, decay: 0.9 - i * 0.08,
                    gain: 0.085, detune, vibrato: 0.006,
                });
            }
            voice(ctx, output, { frequency: frequency * 2, start, attack: 0.02, decay: 0.5, gain: 0.035 });
        });
    };

    /** Short rising "bloop" for a jump from the ground */
    const jump = (ctx, output, time) => {
        voice(ctx, output, { frequency: 200, glideTo: 640, glideTime: 0.11, start: time, attack: 0.004, decay: 0.17, gain: 0.3 });
        voice(ctx, output, { type: 'triangle', frequency: 300, glideTo: 960, glideTime: 0.11, start: time, attack: 0.004, decay: 0.12, gain: 0.06 });
    };

    /** Synthetic reverb: decaying stereo noise (each channel different, for width) */
    const buildReverb = (ctx, seconds, curve) => {
        const length = Math.floor(ctx.sampleRate * seconds);
        const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
        for (let channel = 0; channel < 2; channel++) {
            const data = impulse.getChannelData(channel);
            for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, curve);
        }
        const reverb = ctx.createConvolver();
        reverb.buffer = impulse;
        return reverb;
    };

    // How the sound effects (purple bell, jump) change with distance: a bit muffled and roomier
    const EFFECTS_DISTANCE = {
        reverbSeconds: 2.5, reverbCurve: 3,
        cutoff: [18000, 3500], dry: [1, 0.6], wet: [0.22, 0.6],
    };

    // Yellow bells: a big, present reverb from the start (ethereal), further away up high but still clear
    const BELL_DISTANCE = {
        reverbSeconds: 4.5, reverbCurve: 2.5,
        cutoff: [14000, 3500], dry: [0.85, 0.5], wet: [0.6, 1],
    };

    // The one reverb shared by everything in the game (a convolver is the heaviest node in Web Audio:
    // three long ones overloaded phones, and the sound crackled and dropped out)
    const SHARED_REVERB = { seconds: 4.5, curve: 2.5 };

    /**
     * Output chain that sounds near on the ground and far away up high:
     *   input -> lowpass (closes with distance: the air takes the highs first) -> dry -> destination
     *   input -> wet (more of it with distance: more "room", less source) -> reverb -> destination
     * @param {object} profile - cutoff/dry/wet as [ground, space] pairs, plus the reverb shape
     * @param {AudioNode} [sharedReverb] - a reverb already connected to the destination; without
     *   one, the chain builds its own (offline renders)
     * @returns {{ input: AudioNode, setDistance: (distance: number) => void }} distance from 0 to 1
     */
    const buildOutput = (ctx, destination, profile = EFFECTS_DISTANCE, sharedReverb = null) => {
        const input = ctx.createGain();
        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = profile.cutoff[0];
        const dry = ctx.createGain();
        dry.gain.value = profile.dry[0];
        input.connect(lowpass).connect(dry).connect(destination);

        const wet = ctx.createGain();
        wet.gain.value = profile.wet[0];
        let reverb = sharedReverb;
        if (!reverb) {
            reverb = buildReverb(ctx, profile.reverbSeconds, profile.reverbCurve);
            reverb.connect(destination);
        }
        input.connect(wet).connect(reverb);

        const setDistance = (distance) => {
            const time = ctx.currentTime;
            const [nearCutoff, farCutoff] = profile.cutoff;
            lowpass.frequency.setTargetAtTime(nearCutoff * Math.pow(farCutoff / nearCutoff, distance), time, 0.5);
            dry.gain.setTargetAtTime(profile.dry[0] + (profile.dry[1] - profile.dry[0]) * distance, time, 0.5);
            wet.gain.setTargetAtTime(profile.wet[0] + (profile.wet[1] - profile.wet[0]) * distance, time, 0.5);
        };
        return { input, setDistance };
    };

    /** Height (same unit as the score) -> distance from the ground, 0..1. Changes are felt early. */
    const distanceAt = (height) => Math.pow(Math.min(Math.max(height / 11000, 0), 1), 0.7);

    return { yellowBell, purpleBell, jump, buildOutput, buildReverb, distanceAt, nextNote, BELL_DISTANCE, SHARED_REVERB };
})();

function createSound() {
    const VOLUME = 1;                     // Master volume (the synths are mixed to stay well below clipping)
    let ctx = null;
    let master = null;
    let effects = null;                   // Output chain of the purple bell and the jump
    let bells = null;                     // Output chain of the yellow bells (big ethereal reverb)
    let ambience = null;                  // Background music and nature (see music.js)
    let muted = localStorage.getItem('muted') === '1';
    let currentNote = null;               // Last yellow bell note (index into the scale)
    let height = 0;
    let lastDistanceStep = null;
    const listeners = [];

    /** Creates (or resumes) the audio context; must first happen inside a user gesture */
    const unlock = () => {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return null;
        if (!ctx) {
            // 'balanced': a slightly bigger audio buffer than the default, so a busy moment on a phone
            // doesn't run out of time (crackles); still quick enough for the bells
            try {
                ctx = new AudioContextClass({ latencyHint: 'balanced' });
            } catch {
                ctx = new AudioContextClass();
            }
            master = ctx.createGain();
            master.gain.value = muted ? 0 : VOLUME;
            master.connect(ctx.destination);
            const { seconds, curve } = SummerSynths.SHARED_REVERB;
            const reverb = SummerSynths.buildReverb(ctx, seconds, curve);
            reverb.connect(master);
            effects = SummerSynths.buildOutput(ctx, master, undefined, reverb);
            bells = SummerSynths.buildOutput(ctx, master, SummerSynths.BELL_DISTANCE, reverb);

            // Background music: keeps scheduling a few seconds ahead
            ambience = SummerAmbience.create(ctx, master, reverb);
            ambience.setHeight(height);
            ambience.start(ctx.currentTime + 0.1);
            setInterval(() => ambience.schedule(ctx.currentTime + 3), 500);
            lastDistanceStep = null;
            setHeight(height);
        }
        if (ctx.state === 'suspended' && !document.hidden) ctx.resume();
        return ctx;
    };
    for (const type of ['pointerdown', 'keydown', 'touchend']) {
        document.addEventListener(type, unlock, { capture: true });
    }

    // Pause all audio while the page is in the background (saves battery on phones)
    document.addEventListener('visibilitychange', () => {
        if (!ctx) return;
        if (document.hidden) ctx.suspend();
        else ctx.resume();
    });

    /** Tells the audio how high the frog is: music and bells sound further away up high */
    const setHeight = (value) => {
        height = value;
        const step = Math.round(value / 25);               // Small steps, not every frame
        if (!ctx || step === lastDistanceStep) return;
        lastDistanceStep = step;
        effects.setDistance(SummerSynths.distanceAt(value));
        bells.setDistance(SummerSynths.distanceAt(value));
        ambience.setHeight(value);
    };

    /** Plays a synth now through one of the output chains, if audio is available and not muted */
    const play = (synth, chain, ...args) => {
        if (muted || !unlock()) return;
        synth(ctx, chain().input, ctx.currentTime + 0.01, ...args);
    };

    const setMuted = (value) => {
        muted = value;
        localStorage.setItem('muted', muted ? '1' : '0');
        if (master) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ctx.currentTime, 0.02);
        listeners.forEach(listener => listener(muted));
    };

    return {
        yellowBell: () => {
            currentNote = SummerSynths.nextNote(currentNote);
            play(SummerSynths.yellowBell, () => bells, currentNote);
        },
        purpleBell: () => play(SummerSynths.purpleBell, () => effects),
        jump: () => play(SummerSynths.jump, () => effects),
        setHeight,
        toggleMute: () => setMuted(!muted),
        isMuted: () => muted,
        onMuteChange: (listener) => listeners.push(listener),
    };
}
