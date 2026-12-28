/**
 * Sound effects, synthesized with the Web Audio API (no audio files).
 *
 *   - Yellow bell: a bright bell (inharmonic partials + a light reverb). Each bell plays a note
 *     drawn from a 6-note major pentatonic (C D E G A C), never the same note twice in a row and
 *     preferring nearby notes, so a run of bells "dances" like a little melody.
 *   - Purple (expiring) bell: a glassy, "magical" rescue: a quick rising arpeggio with vibrato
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

    /** Bright bell; `note` is an index into the pentatonic SCALE */
    const yellowBell = (ctx, output, time, note = 0) => {
        const frequency = semitones(TONIC, SCALE[note]);

        // Bell partials: not exact multiples of the fundamental, which gives the metallic color
        const partials = [
            { ratio: 1, gain: 0.16, decay: 1.4 },
            { ratio: 2.01, gain: 0.08, decay: 0.9 },
            { ratio: 2.76, gain: 0.055, decay: 0.6 },
            { ratio: 4.07, gain: 0.03, decay: 0.4 },
            { ratio: 5.4, gain: 0.018, decay: 0.25 },
        ];
        for (const p of partials) {
            voice(ctx, output, { frequency: frequency * p.ratio, start: time, attack: 0.002, decay: p.decay, gain: p.gain });
        }
        // Strike: a very short bright click at the start
        voice(ctx, output, { type: 'triangle', frequency: frequency * 8, start: time, attack: 0.001, decay: 0.05, gain: 0.03 });
    };

    /** Glassy rescue: rising minor-seventh arpeggio, detuned pairs with vibrato */
    const purpleBell = (ctx, output, time) => {
        const root = 392;                  // G4: lower than the yellow bells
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

    /**
     * Output chain: dry signal plus a small synthetic reverb (decaying noise impulse)
     * @returns {AudioNode} the node sounds should connect to
     */
    const buildOutput = (ctx, destination) => {
        const input = ctx.createGain();
        input.connect(destination);

        const length = Math.floor(ctx.sampleRate * 1.6);
        const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
        for (let channel = 0; channel < 2; channel++) {
            const data = impulse.getChannelData(channel);
            for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3);
        }
        const reverb = ctx.createConvolver();
        reverb.buffer = impulse;
        const wet = ctx.createGain();
        wet.gain.value = 0.22;
        input.connect(reverb).connect(wet).connect(destination);
        return input;
    };

    return { yellowBell, purpleBell, jump, buildOutput, nextNote };
})();

function createSound() {
    const VOLUME = 1;                     // Master volume (the synths are mixed to stay well below clipping)
    let ctx = null;
    let master = null;
    let output = null;
    let muted = localStorage.getItem('muted') === '1';
    let currentNote = null;               // Last yellow bell note (index into the scale)
    const listeners = [];

    /** Creates (or resumes) the audio context; must first happen inside a user gesture */
    const unlock = () => {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return null;
        if (!ctx) {
            ctx = new AudioContextClass();
            master = ctx.createGain();
            master.gain.value = muted ? 0 : VOLUME;
            master.connect(ctx.destination);
            output = SummerSynths.buildOutput(ctx, master);
        }
        if (ctx.state === 'suspended') ctx.resume();
        return ctx;
    };
    for (const type of ['pointerdown', 'keydown', 'touchend']) {
        document.addEventListener(type, unlock, { capture: true });
    }

    /** Plays a synth now, if audio is available and not muted */
    const play = (synth, ...args) => {
        if (muted || !unlock()) return;
        synth(ctx, output, ctx.currentTime + 0.01, ...args);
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
            play(SummerSynths.yellowBell, currentNote);
        },
        purpleBell: () => play(SummerSynths.purpleBell),
        jump: () => play(SummerSynths.jump),
        toggleMute: () => setMuted(!muted),
        isMuted: () => muted,
        onMuteChange: (listener) => listeners.push(listener),
    };
}
