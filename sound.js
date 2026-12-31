/**
 * Sound effects, synthesized with the Web Audio API (no audio files).
 *
 *   - Yellow bell: an ethereal bell with long overlapping tails and a big reverb (a slow
 *     shimmer on top). Each bell plays a note drawn from a 6-note major pentatonic
 *     (C D E G A C), never the same note twice in a row and preferring nearby notes, so a
 *     run of bells "dances" like a little melody. At most three bells ring at once: in a
 *     fast combo the oldest tail is closed early instead of piling up voices.
 *   - Purple (expiring) bell: a glassy, "magical" rescue: a quick rising Am7 arpeggio (same scale) with vibrato
 *     and slightly detuned voices.
 *   - Combo: a discreet extra note on top of the bell, one pentatonic step higher per combo bell,
 *     so a long combo is heard climbing (same scale, so it never clashes with the bell melody).
 *   - Jump from the ground: a short rising "bloop".
 *
 * Everything shares one short reverb (see SHARED_REVERB) and the context runs at 32 kHz:
 * a convolver is the heaviest node in Web Audio, and this material has nothing to say
 * above 16 kHz, so weak phones get a third of the audio cost back for free.
 *
 * Browsers only allow audible audio after a user gesture, so the context is
 * prepared during the opening screen (created suspended, music buffers
 * pre-rendering — OfflineAudioContext needs no gesture) and only resumed,
 * with the music fading in, on the press that reveals the scene. Mute state
 * is saved in localStorage, and muting suspends the context outright —
 * silencing the master gain would still render every node.
 *
 * The synth functions take (context, output, time) so they can also be rendered offline.
 */
const SummerSynths = (() => {
    const semitones = (frequency, steps) => frequency * Math.pow(2, steps / 12);

    /**
     * One oscillator with an attack/decay envelope (and an optional pitch glide or vibrato).
     * Vibrato can be an amount (its own LFO) or a shared LFO node passed as vibratoSource,
     * for synths with many voices that would otherwise each carry an LFO.
     * Returns a handle whose fadeOut(time) closes the voice early.
     */
    const voice = (ctx, output, {
        type = 'sine', frequency, start, attack = 0.005, decay, gain,
        detune = 0, glideTo = null, glideTime = 0, vibrato = 0, vibratoSource = null,
    }) => {
        const oscillator = ctx.createOscillator();
        oscillator.type = type;
        oscillator.detune.value = detune;
        oscillator.frequency.setValueAtTime(frequency, start);
        if (glideTo) oscillator.frequency.exponentialRampToValueAtTime(glideTo, start + glideTime);

        let lfo = null;
        if (vibrato > 0 || vibratoSource) {
            const depth = ctx.createGain();
            depth.gain.value = frequency * (vibrato || 0.006);
            if (vibratoSource) {
                vibratoSource.connect(depth).connect(oscillator.frequency);
            } else {
                lfo = ctx.createOscillator();
                lfo.frequency.value = 6;
                lfo.connect(depth).connect(oscillator.frequency);
                lfo.start(start);
                lfo.stop(start + attack + decay + 0.1);
            }
        }

        const envelope = ctx.createGain();
        envelope.gain.setValueAtTime(0.0001, start);
        envelope.gain.exponentialRampToValueAtTime(gain, start + attack);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);

        oscillator.connect(envelope).connect(output);
        oscillator.start(start);
        oscillator.stop(start + attack + decay + 0.1);

        return {
            fadeOut: (time) => {
                envelope.gain.cancelScheduledValues(time);
                envelope.gain.setTargetAtTime(0.0001, time, 0.03);
                try { oscillator.stop(time + 0.25); } catch { /* already stopped */ }
                if (lfo) try { lfo.stop(time + 0.25); } catch { /* already stopped */ }
            },
        };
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
     * Long tails that overlap with the next bells and a slow shimmer on top, so it blends
     * with the ambient pads. (The faint inharmonic partials it used to carry were cut:
     * inaudible under the pads, but each one was a voice a weak phone had to render.)
     * Returns a handle with fadeOut(time) and endsAt, for the simultaneous-bell cap.
     */
    const BELL_LEVEL = 0.8;               // Overall volume of the yellow bells (balanced with the music)

    const yellowBell = (ctx, output, time, note = 0) => {
        const frequency = semitones(TONIC, SCALE[note]);

        const partials = [
            { ratio: 1, gain: 0.075, attack: 0.006, decay: 4.8 },                 // Body
            { ratio: 1, gain: 0.04, attack: 0.006, decay: 4.2, detune: 6 },       // Slow, gentle beating
            { ratio: 2, gain: 0.03, attack: 0.008, decay: 2.8 },                  // Octave
            { ratio: 4, gain: 0.01, attack: 0.18, decay: 2.2 },                   // Airy shimmer, fades in
        ];
        const voices = partials.map(p => voice(ctx, output, {
            frequency: frequency * p.ratio, detune: p.detune || 0,
            start: time, attack: p.attack, decay: p.decay, gain: p.gain * BELL_LEVEL,
        }));
        // Strike: a soft touch at the start
        voices.push(voice(ctx, output, {
            type: 'triangle', frequency: frequency * 6, start: time,
            attack: 0.002, decay: 0.03, gain: 0.008 * BELL_LEVEL,
        }));

        return {
            endsAt: time + Math.max(...partials.map(p => p.attack + p.decay)),
            fadeOut: (when) => voices.forEach(v => v.fadeOut(when)),
        };
    };

    /**
     * Glassy rescue: rising Am7 arpeggio (A C E G C), detuned pairs with vibrato.
     * Every note is in the bells' pentatonic, so it blends with the music too.
     * One LFO drives every voice's vibrato instead of an LFO per voice.
     */
    const purpleBell = (ctx, output, time) => {
        const root = 440;                  // A4: below most of the yellow bells
        const vibrato = ctx.createOscillator();
        vibrato.frequency.value = 6;
        vibrato.start(time);
        vibrato.stop(time + 1.4);          // Past the last note's tail
        [0, 3, 7, 10, 15].forEach((step, i) => {
            const start = time + i * 0.055;
            const frequency = semitones(root, step);
            for (const detune of [-9, 9]) {
                voice(ctx, output, {
                    type: 'triangle', frequency, start, attack: 0.025, decay: 0.9 - i * 0.08,
                    gain: 0.085, detune, vibrato: 0.006, vibratoSource: vibrato,
                });
            }
            voice(ctx, output, { frequency: frequency * 2, start, attack: 0.02, decay: 0.5, gain: 0.035 });
        });
    };

    /**
     * Combo sparkle: one pentatonic step above the last for each combo bell (combo 2 starts
     * at the tonic and climbs through the scale's 5 notes into the next octave, capped two
     * octaves up so a huge combo stays sweet, not shrill). Short and quiet: a layer over
     * the bell, not a rival.
     */
    const combo = (ctx, output, time, comboCount) => {
        const notes = SCALE.slice(0, 5);          // The 5 distinct notes (SCALE also lists the octave)
        const step = Math.max(comboCount - 2, 0);
        const semitone = Math.min(notes[step % notes.length] + 12 * Math.floor(step / notes.length), 24);
        const frequency = semitones(TONIC, semitone);
        voice(ctx, output, { type: 'triangle', frequency, start: time, attack: 0.004, decay: 0.55, gain: 0.045 });
        voice(ctx, output, { frequency: frequency * 2, start: time, attack: 0.01, decay: 0.35, gain: 0.018 });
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
        cutoff: [15000, 3500], dry: [1, 0.6], wet: [0.22, 0.6],   // Under the 16 kHz Nyquist of the 32 kHz context
    };

    // Yellow bells: a big, present reverb from the start (ethereal), further away up high but still clear
    const BELL_DISTANCE = {
        reverbSeconds: 2.5, reverbCurve: 2.5,     // Only used without a shared reverb (offline previews)
        cutoff: [14000, 3500], dry: [0.85, 0.5], wet: [0.6, 1],
    };

    // The one reverb shared by everything in the game (a convolver is the heaviest node in Web Audio:
    // three long ones overloaded phones, and the sound crackled and dropped out). At 2.5 s the
    // tail is still generous — with this decay curve the rest was already below audibility,
    // masked by the pads — and the node costs a little over half of what 4.5 s did.
    const SHARED_REVERB = { seconds: 2.5, curve: 2.5 };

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

    return { yellowBell, purpleBell, combo, jump, buildOutput, buildReverb, distanceAt, nextNote, BELL_DISTANCE, SHARED_REVERB };
})();

function createSound() {
    const VOLUME = 1;                     // Master volume (the synths are mixed to stay well below clipping)
    const MAX_BELLS = 3;                  // Yellow bells ringing at once; older tails close early
    let ctx = null;
    let master = null;
    let effects = null;                   // Output chain of the purple bell and the jump
    let bells = null;                     // Output chain of the yellow bells (big ethereal reverb)
    let ambience = null;                  // Background music and nature (see music.js)
    let muted = localStorage.getItem('muted') === '1';
    let currentNote = null;               // Last yellow bell note (index into the scale)
    let height = 0;
    let lastDistanceStep = null;
    let suspendTimer = null;
    let openingGate = true;               // Until the opening reveal: prepare, but make no sound
    let ambienceStarted = false;
    const activeBells = [];
    const listeners = [];

    const resume = () => { if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {}); };
    const suspend = () => { if (ctx && ctx.state === 'running') ctx.suspend().catch(() => {}); };

    // Muting suspends the whole context (after a short fade, so it doesn't click):
    // a silent master gain would still render every pad, loop and reverb tail.
    const scheduleSuspend = () => {
        clearTimeout(suspendTimer);
        suspendTimer = setTimeout(() => { if (muted) suspend(); }, 90);
    };

    /**
     * Creates the audio context and graph and starts pre-rendering the music
     * buffers. Safe without a gesture: the context is born suspended (and the
     * master stays at zero behind the opening gate), so nothing can sound
     * until reveal() resumes it inside the revealing press.
     * Returns a promise that settles when the buffers are ready.
     */
    const prepare = () => {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return Promise.resolve();
        if (!ctx) {
            // 'balanced': a slightly bigger audio buffer than the default, so a busy moment on a phone
            // doesn't run out of time (crackles); still quick enough for the bells.
            // 32 kHz: a third less audio to render everywhere (convolver included), and this
            // material — low pads, bells around 523 Hz — has nothing above 16 kHz to lose.
            // Browsers that refuse either option fall back step by step.
            for (const options of [
                { latencyHint: 'balanced', sampleRate: 32000 },
                { latencyHint: 'balanced' },
                undefined,
            ]) {
                try { ctx = new AudioContextClass(options); break; } catch { /* try plainer options */ }
            }
            if (!ctx) return Promise.resolve();
            master = ctx.createGain();
            master.gain.value = 0;                         // Silent until the reveal fades it in
            master.connect(ctx.destination);
            const { seconds, curve } = SummerSynths.SHARED_REVERB;
            const reverb = SummerSynths.buildReverb(ctx, seconds, curve);
            reverb.connect(master);
            effects = SummerSynths.buildOutput(ctx, master, undefined, reverb);
            bells = SummerSynths.buildOutput(ctx, master, SummerSynths.BELL_DISTANCE, reverb);

            // Background music: buffers pre-render from here; scheduling starts at the reveal
            ambience = SummerAmbience.create(ctx, master, reverb);
            ambience.setHeight(height);
            lastDistanceStep = null;
            setHeight(height);
        }
        return ambience.ready;
    };

    /**
     * The opening press: opens the gate, resumes the (already prepared)
     * context and fades master + music in with the scene. Muted stays muted:
     * the ambience still starts (on a suspended clock) so unmuting later
     * finds it ready, but nothing sounds.
     */
    const reveal = (fadeSeconds = 0.9) => {
        openingGate = false;
        prepare();
        if (!ctx) return;
        const now = ctx.currentTime;
        if (!ambienceStarted) {
            ambienceStarted = true;
            ambience.start(now + 0.05, Math.max(fadeSeconds * 2, 1.2));
            setInterval(() => ambience.schedule(ctx.currentTime + 3), 500);
        }
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(master.gain.value, now);
        master.gain.linearRampToValueAtTime(muted ? 0 : VOLUME, now + fadeSeconds);
        if (!muted && !document.hidden) resume();
        else if (muted) scheduleSuspend();
    };

    /** Gesture unlock after the opening (and a safety net if reveal was skipped) */
    const unlock = () => {
        if (openingGate) { prepare(); return ctx; }        // No sound before the reveal
        if (!ctx) reveal();
        else if (!muted && !document.hidden) resume();
        return ctx;
    };
    for (const type of ['pointerdown', 'keydown', 'touchend']) {
        document.addEventListener(type, unlock, { capture: true });
    }

    // Pause all audio while the page is in the background (saves battery on phones);
    // coming back only resumes if the player hasn't muted in the meantime
    document.addEventListener('visibilitychange', () => {
        if (!ctx) return;
        if (document.hidden) suspend();
        else if (!muted && !openingGate) resume();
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
        if (muted || !unlock()) return null;
        return synth(ctx, chain().input, ctx.currentTime + 0.01, ...args);
    };

    const setMuted = (value) => {
        muted = value;
        localStorage.setItem('muted', muted ? '1' : '0');
        if (master && !openingGate) master.gain.setTargetAtTime(muted ? 0 : VOLUME, ctx.currentTime, 0.02);
        if (ctx) {
            if (muted) scheduleSuspend();
            else {
                clearTimeout(suspendTimer);
                if (!document.hidden && !openingGate) resume();
            }
        }
        listeners.forEach(listener => listener(muted));
    };

    return {
        yellowBell: () => {
            currentNote = SummerSynths.nextNote(currentNote);
            const bell = play(SummerSynths.yellowBell, () => bells, currentNote);
            if (!bell) return;
            // Voice cap: forget finished bells, close the oldest tail if too many ring at once
            for (let i = activeBells.length - 1; i >= 0; i--) {
                if (activeBells[i].endsAt <= ctx.currentTime) activeBells.splice(i, 1);
            }
            while (activeBells.length >= MAX_BELLS) activeBells.shift().fadeOut(ctx.currentTime);
            activeBells.push(bell);
        },
        purpleBell: () => play(SummerSynths.purpleBell, () => effects),
        combo: (comboCount) => play(SummerSynths.combo, () => bells, comboCount),
        jump: () => play(SummerSynths.jump, () => effects),
        setHeight,
        prepare,                                          // Opening screen: render buffers, no sound yet
        reveal,                                           // Opening press: resume + fade in
        buffersReady: () => (ambience ? ambience.buffersReady() : 0),
        masterGain: () => (master ? master.gain.value : 0),
        toggleMute: () => setMuted(!muted),
        isMuted: () => muted,
        onMuteChange: (listener) => listeners.push(listener),
    };
}
