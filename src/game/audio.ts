// All sound is synthesised with WebAudio: no audio files.

type Mode = 'off' | 'title' | 'race';

const BPM = 126;
const STEP = 60 / BPM / 4; // one 16th note

interface Chord {
  root: number;
  triad: number[];
  arp: number[];
}

// Am F C G | Am F Dm E
const CHORDS: Chord[] = [
  { root: 45, triad: [57, 60, 64], arp: [57, 60, 64, 69] },
  { root: 41, triad: [53, 57, 60], arp: [53, 57, 60, 65] },
  { root: 48, triad: [55, 60, 64], arp: [55, 60, 64, 67] },
  { root: 43, triad: [55, 59, 62], arp: [55, 59, 62, 67] },
  { root: 45, triad: [57, 60, 64], arp: [57, 60, 64, 69] },
  { root: 41, triad: [53, 57, 60], arp: [53, 57, 60, 65] },
  { root: 50, triad: [53, 57, 62], arp: [53, 57, 62, 65] },
  { root: 40, triad: [52, 56, 59], arp: [52, 56, 59, 64] },
];
const ARP = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 3, 1, 2];
const PENTA = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24, 27];

const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private sfx: GainNode | null = null;
  private music: GainNode | null = null;
  private echoIn: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private engOsc: OscillatorNode[] = [];
  private engFilter: BiquadFilterNode | null = null;
  private engGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;
  private boostGain: GainNode | null = null;
  private scrapeGain: GainNode | null = null;

  soundOn = true;
  musicOn = true;
  private mode: Mode = 'off';
  private timer: number | null = null;
  private nextT = 0;
  private step = 0;
  private bright = 0;

  /** True once the audio context exists (i.e. a user gesture has unlocked audio). */
  get active(): boolean {
    return this.ctx !== null;
  }

  /** Must be called from a user gesture; safe to call repeatedly. */
  init(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const AC: typeof AudioContext | undefined =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.build(new AC());
    } catch {
      this.ctx = null;
    }
  }

  private build(ctx: AudioContext): void {
    this.ctx = ctx;
    const master = ctx.createGain();
    master.gain.value = 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.18;
    master.connect(comp);
    comp.connect(ctx.destination);

    const sfx = ctx.createGain();
    sfx.gain.value = this.soundOn ? 1 : 0;
    sfx.connect(master);
    this.sfx = sfx;

    const music = ctx.createGain();
    music.gain.value = this.musicOn ? 0.5 : 0;
    music.connect(master);
    this.music = music;

    // Dotted-eighth feedback echo for the arpeggio.
    const echoIn = ctx.createGain();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = STEP * 3;
    const fb = ctx.createGain();
    fb.gain.value = 0.36;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2600;
    echoIn.connect(delay);
    delay.connect(lp);
    lp.connect(fb);
    fb.connect(delay);
    lp.connect(music);
    this.echoIn = echoIn;

    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noise = buf;

    // Engine: detuned saws + a sub square through a low-pass.
    const ef = ctx.createBiquadFilter();
    ef.type = 'lowpass';
    ef.frequency.value = 300;
    ef.Q.value = 2;
    const eg = ctx.createGain();
    eg.gain.value = 0;
    ef.connect(eg);
    eg.connect(sfx);
    const voices: Array<[OscillatorType, number]> = [
      ['sawtooth', 0],
      ['sawtooth', 9],
      ['square', -1200],
    ];
    for (const [type, det] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      o.detune.value = det;
      o.frequency.value = 60;
      o.connect(ef);
      o.start();
      this.engOsc.push(o);
    }
    this.engFilter = ef;
    this.engGain = eg;

    const loop = (type: BiquadFilterType, freq: number, q: number): [BiquadFilterNode, GainNode] => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f);
      f.connect(g);
      g.connect(sfx);
      src.start();
      return [f, g];
    };
    [this.windFilter, this.windGain] = loop('bandpass', 700, 0.7);
    [this.boostFilter, this.boostGain] = loop('bandpass', 1500, 0.9);
    const [, sg] = loop('highpass', 2600, 0.8);
    this.scrapeGain = sg;

    this.timer = window.setInterval(this.tick, 25);
  }

  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    if (this.ctx) void this.ctx.close();
    this.ctx = null;
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setSound(on: boolean): void {
    this.soundOn = on;
    if (this.ctx && this.sfx) this.sfx.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.03);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    if (this.ctx && this.music) this.music.gain.setTargetAtTime(on ? 0.5 : 0, this.ctx.currentTime, 0.05);
  }

  setMode(mode: Mode): void {
    this.mode = mode;
  }

  /** Continuous engine / wind / boost sound. speedFrac and boost are 0..1. */
  setEngine(speedFrac: number, boost: number, level: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.engGain || !this.engFilter || !this.windGain || !this.windFilter || !this.boostGain || !this.boostFilter) return;
    const t = ctx.currentTime;
    const f = 52 + 95 * speedFrac + 40 * boost;
    for (let i = 0; i < this.engOsc.length; i++) this.engOsc[i].frequency.setTargetAtTime(f, t, 0.06);
    this.engFilter.frequency.setTargetAtTime(260 + 900 * speedFrac + 900 * boost, t, 0.08);
    this.engGain.gain.setTargetAtTime(level * (0.035 + 0.045 * speedFrac + 0.03 * boost), t, 0.08);
    this.windGain.gain.setTargetAtTime(level * 0.11 * speedFrac * speedFrac, t, 0.1);
    this.windFilter.frequency.setTargetAtTime(500 + 1400 * speedFrac, t, 0.1);
    this.boostGain.gain.setTargetAtTime(level * 0.16 * boost, t, 0.05);
    this.boostFilter.frequency.setTargetAtTime(1200 + 1800 * boost, t, 0.1);
    this.bright = boost;
  }

  setScrape(on: boolean): void {
    if (this.ctx && this.scrapeGain) this.scrapeGain.gain.setTargetAtTime(on ? 0.13 : 0, this.ctx.currentTime, 0.03);
  }

  // ---------- primitives ----------

  private tone(
    freq: number,
    t: number,
    dur: number,
    type: OscillatorType,
    vol: number,
    dest: AudioNode,
    slide = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private burst(
    t: number,
    dur: number,
    vol: number,
    type: BiquadFilterType,
    freq: number,
    q: number,
    dest: AudioNode,
    slide = 0,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (slide) f.frequency.exponentialRampToValueAtTime(Math.max(40, slide), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.03);
  }

  private get ready(): boolean {
    return !!this.ctx && !!this.sfx && this.ctx.state === 'running';
  }

  // ---------- sound effects ----------

  cell(streak: number): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    const st = PENTA[Math.min(streak, PENTA.length - 1)];
    const f = 660 * Math.pow(2, st / 12);
    this.tone(f, t, 0.13, 'triangle', 0.17, this.sfx!);
    this.tone(f * 2, t, 0.08, 'sine', 0.07, this.sfx!);
  }

  nearMiss(perfect: boolean): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.24, 0.2, 'bandpass', 2600, 1.2, this.sfx!, 500);
    this.tone(perfect ? 1320 : 990, t, 0.16, 'sine', 0.12, this.sfx!);
    if (perfect) this.tone(1760, t + 0.07, 0.22, 'sine', 0.12, this.sfx!);
  }

  overtake(): void {
    if (!this.ready) return;
    this.tone(520, this.ctx!.currentTime, 0.1, 'triangle', 0.08, this.sfx!, 780);
  }

  pad(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.burst(t, 0.5, 0.28, 'bandpass', 500, 0.9, this.sfx!, 4200);
    this.tone(110, t, 0.45, 'sawtooth', 0.13, this.sfx!, 440);
  }

  boostStart(): void {
    if (!this.ready) return;
    this.burst(this.ctx!.currentTime, 0.35, 0.2, 'bandpass', 700, 0.8, this.sfx!, 3600);
  }

  gate(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    [0, 4, 7, 12].forEach((s, i) => this.tone(523.25 * Math.pow(2, s / 12), t + i * 0.06, 0.24, 'square', 0.075, this.sfx!));
  }

  heat(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    [0, 7, 12, 16, 19, 24].forEach((s, i) => this.tone(440 * Math.pow(2, s / 12), t + i * 0.075, 0.3, 'square', 0.08, this.sfx!));
    this.burst(t, 0.7, 0.18, 'bandpass', 600, 0.8, this.sfx!, 5000);
  }

  ram(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(160, t, 0.35, 'sine', 0.5, this.sfx!, 38);
    this.burst(t, 0.25, 0.4, 'lowpass', 1800, 0.7, this.sfx!, 200);
  }

  fence(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(90, t, 0.4, 'sawtooth', 0.28, this.sfx!, 30);
    this.burst(t, 0.3, 0.45, 'bandpass', 3000, 2, this.sfx!, 400);
  }

  wallHit(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    this.tone(120, t, 0.18, 'sine', 0.35, this.sfx!, 45);
    this.burst(t, 0.12, 0.25, 'highpass', 1800, 0.7, this.sfx!);
  }

  countdown(go: boolean): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    if (go) {
      this.tone(880, t, 0.5, 'square', 0.11, this.sfx!);
      this.tone(1320, t, 0.5, 'sine', 0.1, this.sfx!);
    } else {
      this.tone(440, t, 0.16, 'square', 0.1, this.sfx!);
    }
  }

  lowTime(): void {
    if (!this.ready) return;
    this.tone(1000, this.ctx!.currentTime, 0.07, 'square', 0.07, this.sfx!);
  }

  gameOver(): void {
    if (!this.ready) return;
    const t = this.ctx!.currentTime;
    [12, 8, 5, 0].forEach((s, i) => this.tone(220 * Math.pow(2, s / 12), t + i * 0.16, 0.42, 'sawtooth', 0.11, this.sfx!));
    this.burst(t, 0.9, 0.2, 'lowpass', 1200, 0.5, this.sfx!, 100);
  }

  click(): void {
    if (!this.ready) return;
    this.tone(700, this.ctx!.currentTime, 0.06, 'triangle', 0.08, this.sfx!, 1100);
  }

  // ---------- music ----------

  private tick = (): void => {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.mode === 'off') return;
    if (this.nextT < ctx.currentTime + 0.02) this.nextT = ctx.currentTime + 0.06;
    let guard = 0;
    while (this.nextT < ctx.currentTime + 0.15 && guard++ < 8) {
      this.playStep(this.step, this.nextT);
      this.nextT += STEP;
      this.step = (this.step + 1) % 128;
    }
  };

  private playStep(step: number, t: number): void {
    const music = this.music;
    if (!music) return;
    const ch = CHORDS[(step >> 4) % 8];
    const s = step & 15;
    const race = this.mode === 'race';
    if (s === 0) for (const n of ch.triad) this.padVoice(mtof(n), t, STEP * 16);
    if ((s & 1) === 0) this.bass(mtof(ch.root + (s === 6 || s === 14 ? 12 : 0)), t, STEP * 1.8, race ? 0.2 : 0.13);
    const note = ch.arp[ARP[s]] + ((s & 7) >= 4 ? 12 : 0);
    this.arp(mtof(note), t, race ? 0.055 : 0.04);
    if (race) {
      if ((s & 3) === 0) this.tone(150, t, 0.18, 'sine', 0.55, music, 42);
      if (s === 4 || s === 12) {
        this.burst(t, 0.14, 0.2, 'bandpass', 1900, 0.8, music);
        this.tone(190, t, 0.09, 'triangle', 0.12, music, 110);
      }
      if ((s & 1) === 0) this.burst(t, 0.04, (s & 3) === 2 ? 0.09 : 0.05, 'highpass', 7500, 0.7, music);
      else if (this.bright > 0.5) this.burst(t, 0.03, 0.03, 'highpass', 7500, 0.7, music);
    } else if (s === 4 || s === 12) {
      this.burst(t, 0.05, 0.035, 'highpass', 7500, 0.7, music);
    }
  }

  private padVoice(freq: number, t: number, dur: number): void {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 700 + 900 * this.bright;
    f.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.03, t + 0.3);
    g.gain.setValueAtTime(0.03, t + dur - 0.25);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.15);
    for (const det of [-8, 8]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.2);
    }
    f.connect(g);
    g.connect(this.music!);
  }

  private bass(freq: number, t: number, dur: number, vol: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 4;
    f.frequency.setValueAtTime(700 + 900 * this.bright, t);
    f.frequency.exponentialRampToValueAtTime(160, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(f);
    f.connect(g);
    g.connect(this.music!);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private arp(freq: number, t: number, vol: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = freq;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 2200 + 2600 * this.bright;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + STEP * 1.6);
    o.connect(f);
    f.connect(g);
    g.connect(this.music!);
    g.connect(this.echoIn!);
    o.start(t);
    o.stop(t + STEP * 1.7);
  }
}
