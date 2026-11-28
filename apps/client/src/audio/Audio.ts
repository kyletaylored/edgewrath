// Every sound in EdgeWrath is synthesized here with Web Audio: no files to fetch, nothing to license.
// A clip at /cdn/audio/<cue>.ogg (listed in /cdn/manifest.json) replaces the synth version of that cue,
// so recorded packs can be dropped into the asset bucket later without code changes.
//
// Graph: cue voices → [sfx | ui | music] bus → master → compressor → speakers.

export type Cue =
  | "swingLight"
  | "swingHeavy"
  | "hit"
  | "hitBlocked"
  | "crit"
  | "fumble"
  | "parry"
  | "dodge"
  | "evade"
  | "stagger"
  | "guardBreak"
  | "ko"
  | "pistol"
  | "blast"
  | "bow"
  | "spell"
  | "breath"
  | "reload"
  | "rage"
  | "metamagic"
  | "mockery"
  | "anthem"
  | "smite"
  | "heal"
  | "smoke"
  | "sneak"
  | "shockwave"
  | "taunt"
  | "onBeat"
  | "roundStart"
  | "fight"
  | "roundWon"
  | "roundLost"
  | "victory"
  | "defeat"
  | "waveStart"
  | "bossWave"
  | "waveCleared"
  | "drop"
  | "blessing"
  | "uiHover"
  | "uiClick"
  | "uiConfirm"
  | "uiBack"
  | "dice"
  | "crowd"
  | "cock"
  | "charge";

type Bus = "sfx" | "ui" | "music";
const UI_CUES = new Set<Cue>(["uiHover", "uiClick", "uiConfirm", "uiBack", "dice"]);
const STORE_KEY = "edgewrath.audio";

/** 120 BPM eighth notes: even steps are the beats the Bard's Inspiration is timed against. */
const STEP = 0.25;

const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);

interface Env {
  /** Start offset in seconds from the cue's start time. */
  at?: number;
  dur: number;
  gain: number;
  attack?: number;
}

export interface PlayOpts {
  /** Stereo position, -1 (left) to 1 (right). */
  pan?: number;
  /** Multiplier on the cue's own level. */
  gain?: number;
}

export class GameAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses!: Record<Bus, GainNode>;
  private noiseBuf!: AudioBuffer;
  private curve!: Float32Array<ArrayBuffer>;
  private clips = new Map<Cue, AudioBuffer>();
  private last = new Map<Cue, number>();
  private listeners = new Set<() => void>();
  /** The last cues the game asked for, audible or not (debugging and e2e). */
  readonly heard: Cue[] = [];
  /** Bard backing-track steps scheduled so far. */
  musicSteps = 0;
  volume = 0.7;
  muted = false;

  // Bard music clock
  private musicOffset: number | null = null;
  private nextStep = 0;
  private lastSim = 0;

  constructor() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as { volume?: number; muted?: boolean };
      if (typeof s.volume === "number") this.volume = Math.min(1, Math.max(0, s.volume));
      if (typeof s.muted === "boolean") this.muted = s.muted;
    } catch {
      // Ignore a corrupt setting; defaults are fine.
    }
    // Browsers only allow audio after a user gesture.
    const unlock = () => {
      this.ensure();
      if (this.ctx?.state === "running") {
        window.removeEventListener("pointerdown", unlock, true);
        window.removeEventListener("keydown", unlock, true);
      }
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
  }

  /** Create (or resume) the AudioContext. Safe to call often. */
  private ensure(): AudioContext | null {
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      const ctx = new Ctor({ latencyHint: "interactive" });
      this.ctx = ctx;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 8;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;
      comp.connect(ctx.destination);
      this.master = ctx.createGain();
      this.master.connect(comp);
      const bus = (g: number) => {
        const n = ctx.createGain();
        n.gain.value = g;
        n.connect(this.master);
        return n;
      };
      this.buses = { sfx: bus(1), ui: bus(0.6), music: bus(0.55) };
      this.applyVolume();
      this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) {
        const x = (i / 1023) * 2 - 1;
        this.curve[i] = Math.tanh(x * 4);
      }
      void this.loadClips();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  private async loadClips(): Promise<void> {
    try {
      const r = await fetch("/cdn/manifest.json", { cache: "no-store" });
      if (!r.ok || !(r.headers.get("content-type") ?? "").includes("json")) return;
      const m = (await r.json()) as { files?: { path: string }[] };
      for (const f of m.files ?? []) {
        const hit = /^audio\/([A-Za-z]+)\.(ogg|mp3|wav)$/.exec(f.path);
        if (!hit || !this.ctx) continue;
        const res = await fetch(`/cdn/${f.path}`);
        if (!res.ok) continue;
        this.clips.set(hit[1] as Cue, await this.ctx.decodeAudioData(await res.arrayBuffer()));
      }
    } catch {
      // No asset tree: everything stays synthesized.
    }
  }

  // ---- settings -------------------------------------------------------------------------------

  setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.volume > 0) this.muted = false;
    this.save();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.save();
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private save(): void {
    this.applyVolume();
    localStorage.setItem(STORE_KEY, JSON.stringify({ volume: this.volume, muted: this.muted }));
    for (const fn of this.listeners) fn();
  }

  private applyVolume(): void {
    if (!this.ctx) return;
    const v = this.muted ? 0 : this.volume ** 1.6; // perceptual-ish taper
    this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02);
  }

  private get audible(): boolean {
    return !this.muted && this.volume > 0;
  }

  // ---- synth primitives -----------------------------------------------------------------------

  private out(bus: Bus, pan: number): AudioNode {
    const ctx = this.ctx as AudioContext;
    if (!pan) return this.buses[bus];
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.buses[bus]);
    return p;
  }

  private env(t: number, e: Env, dest: AudioNode): GainNode {
    const ctx = this.ctx as AudioContext;
    const g = ctx.createGain();
    const start = t + (e.at ?? 0);
    const a = e.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, e.gain), start + a);
    g.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(a + 0.01, e.dur));
    g.connect(dest);
    return g;
  }

  private tone(
    t: number,
    dest: AudioNode,
    o: Env & { type?: OscillatorType; f0: number; f1?: number; detune?: number; vibrato?: [number, number] },
  ): void {
    const ctx = this.ctx as AudioContext;
    const start = t + (o.at ?? 0);
    const osc = ctx.createOscillator();
    osc.type = o.type ?? "sine";
    osc.frequency.setValueAtTime(o.f0, start);
    if (o.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), start + o.dur);
    if (o.detune) osc.detune.value = o.detune;
    if (o.vibrato) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = o.vibrato[0];
      depth.gain.value = o.vibrato[1];
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(start);
      lfo.stop(start + o.dur + 0.05);
    }
    osc.connect(this.env(t, o, dest));
    osc.start(start);
    osc.stop(start + o.dur + 0.05);
  }

  private noise(
    t: number,
    dest: AudioNode,
    o: Env & { filter?: BiquadFilterType; f0: number; f1?: number; q?: number },
  ): void {
    const ctx = this.ctx as AudioContext;
    const start = t + (o.at ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = o.filter ?? "bandpass";
    f.Q.value = o.q ?? 1;
    f.frequency.setValueAtTime(o.f0, start);
    if (o.f1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), start + o.dur);
    src.connect(f).connect(this.env(t, o, dest));
    src.start(start, Math.random() * 0.5);
    src.stop(start + o.dur + 0.05);
  }

  /** Inharmonic partials: clangs, rings and bells. */
  private metal(t: number, dest: AudioNode, o: Env & { f: number; bright?: number }): void {
    const ratios = [1, 2.76, 5.4, 8.93];
    ratios.forEach((r, i) => {
      this.tone(t, dest, {
        at: o.at,
        type: i === 0 ? "triangle" : "sine",
        f0: o.f * r,
        dur: o.dur / (1 + i * 0.6),
        gain: (o.gain * (o.bright ?? 0.6) ** i) / 1.4,
        attack: 0.002,
      });
    });
  }

  /** Low thump: a pitch-dropping sine plus a short noise body. */
  private thud(t: number, dest: AudioNode, gain: number, f = 140, at = 0): void {
    this.tone(t, dest, { at, f0: f, f1: f * 0.35, dur: 0.18, gain });
    this.noise(t, dest, { at, filter: "lowpass", f0: 1800, f1: 250, dur: 0.09, gain: gain * 0.55 });
  }

  /** Grit for growls and crunches. */
  private shaped(dest: AudioNode): AudioNode {
    const ctx = this.ctx as AudioContext;
    const ws = ctx.createWaveShaper();
    ws.curve = this.curve;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 1100;
    ws.connect(lp).connect(dest);
    return ws;
  }

  private notes(
    t: number,
    dest: AudioNode,
    seq: number[],
    gap: number,
    o: Partial<Env> & { type?: OscillatorType },
  ): void {
    seq.forEach((n, i) => {
      const last = i === seq.length - 1;
      this.tone(t, dest, {
        at: (o.at ?? 0) + i * gap,
        type: o.type ?? "triangle",
        f0: midi(n),
        dur: last ? (o.dur ?? 0.5) : gap * 1.6,
        gain: o.gain ?? 0.15,
        attack: o.attack ?? 0.008,
      });
    });
  }

  // ---- cues -----------------------------------------------------------------------------------

  play(cue: Cue, opts: PlayOpts = {}): void {
    this.heard.push(cue);
    if (this.heard.length > 64) this.heard.shift();
    if (!this.audible) return;
    const ctx = this.ensure();
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    // Many fighters can trigger the same cue in one tick (horde); keep a short gap.
    const prev = this.last.get(cue) ?? -1;
    if (now - prev < (cue === "uiHover" ? 0.04 : 0.025)) return;
    this.last.set(cue, now);

    const bus: Bus = UI_CUES.has(cue) ? "ui" : "sfx";
    const dest = this.out(bus, opts.pan ?? 0);
    const g = opts.gain ?? 1;
    const clip = this.clips.get(cue);
    if (clip) {
      const src = ctx.createBufferSource();
      src.buffer = clip;
      const v = ctx.createGain();
      v.gain.value = g;
      src.connect(v).connect(dest);
      src.start(now);
      return;
    }
    this.synth(cue, now, dest, g);
  }

  private synth(cue: Cue, t: number, d: AudioNode, g: number): void {
    switch (cue) {
      case "swingLight":
        this.noise(t, d, { f0: 700, f1: 2600, q: 1.4, dur: 0.15, gain: 0.5 * g, attack: 0.04 });
        break;
      case "swingHeavy":
        this.noise(t, d, { f0: 280, f1: 1300, q: 1.2, dur: 0.3, gain: 0.6 * g, attack: 0.08 });
        break;
      case "hit":
        this.thud(t, d, 0.75 * g);
        break;
      case "hitBlocked":
        this.metal(t, d, { f: 430, dur: 0.35, gain: 0.32 * g });
        this.noise(t, d, { filter: "highpass", f0: 3000, dur: 0.04, gain: 0.3 * g });
        this.thud(t, d, 0.25 * g, 110);
        break;
      case "crit":
        this.thud(t, d, 0.9 * g, 120);
        this.metal(t, d, { at: 0.02, f: 1320, dur: 0.9, gain: 0.2 * g, bright: 0.5 });
        this.tone(t, d, { at: 0.03, type: "triangle", f0: 880, f1: 1760, dur: 0.14, gain: 0.12 * g });
        break;
      case "fumble":
        this.tone(t, d, { type: "triangle", f0: 520, f1: 130, dur: 0.38, gain: 0.22 * g, vibrato: [14, 30] });
        break;
      case "parry":
        this.metal(t, d, { f: 880, dur: 0.7, gain: 0.38 * g, bright: 0.7 });
        this.noise(t, d, { filter: "highpass", f0: 4000, dur: 0.05, gain: 0.35 * g });
        break;
      case "dodge":
        this.noise(t, d, { f0: 2000, f1: 450, q: 0.9, dur: 0.22, gain: 0.5 * g, attack: 0.03 });
        break;
      case "evade":
        this.noise(t, d, { f0: 900, f1: 3200, q: 2, dur: 0.12, gain: 0.45 * g, attack: 0.02 });
        break;
      case "stagger":
        this.tone(t, d, { type: "triangle", f0: 240, f1: 110, dur: 0.16, gain: 0.35 * g });
        break;
      case "guardBreak":
        this.noise(t, d, { filter: "lowpass", f0: 3200, f1: 200, dur: 0.32, gain: 0.55 * g });
        this.tone(t, this.shaped(d), { type: "square", f0: 95, f1: 40, dur: 0.3, gain: 0.25 * g });
        this.metal(t, d, { f: 300, dur: 0.25, gain: 0.18 * g });
        break;
      case "ko":
        this.tone(t, d, { f0: 95, f1: 30, dur: 0.7, gain: 0.85 * g });
        this.noise(t, d, { filter: "lowpass", f0: 900, f1: 100, dur: 0.45, gain: 0.5 * g });
        break;
      case "blast":
        // Scattergun: a deeper, wider boom than the pistol.
        this.noise(t, d, { filter: "lowpass", f0: 5000, f1: 220, dur: 0.45, gain: 0.85 * g, attack: 0.001 });
        this.tone(t, this.shaped(d), { type: "square", f0: 110, f1: 32, dur: 0.16, gain: 0.45 * g });
        break;
      case "pistol":
        this.noise(t, d, { filter: "lowpass", f0: 7000, f1: 350, dur: 0.28, gain: 0.7 * g, attack: 0.001 });
        this.tone(t, this.shaped(d), { type: "square", f0: 170, f1: 40, dur: 0.09, gain: 0.35 * g });
        break;
      case "bow":
        this.tone(t, d, { type: "triangle", f0: 230, f1: 205, dur: 0.26, gain: 0.55 * g });
        this.noise(t, d, { at: 0.01, f0: 3200, q: 3, dur: 0.06, gain: 0.18 * g });
        break;
      case "spell":
        this.tone(t, d, { type: "sawtooth", f0: 1300, f1: 280, dur: 0.24, gain: 0.14 * g });
        this.tone(t, d, { f0: 600, f1: 1900, dur: 0.22, gain: 0.22 * g });
        this.noise(t, d, { filter: "highpass", f0: 5000, dur: 0.2, gain: 0.06 * g });
        break;
      case "breath":
        this.noise(t, d, { filter: "lowpass", f0: 1000, f1: 380, dur: 0.95, gain: 0.5 * g, attack: 0.12 });
        this.tone(t, this.shaped(d), { type: "sawtooth", f0: 60, f1: 45, dur: 0.9, gain: 0.12 * g, attack: 0.1 });
        break;
      case "reload":
        this.noise(t, d, { filter: "highpass", f0: 3500, dur: 0.025, gain: 0.12 * g, attack: 0.001 });
        this.noise(t, d, { at: 0.14, filter: "highpass", f0: 2500, dur: 0.035, gain: 0.14 * g, attack: 0.001 });
        break;
      case "rage":
        this.tone(t, this.shaped(d), {
          type: "sawtooth",
          f0: 78,
          f1: 58,
          dur: 0.6,
          gain: 0.38 * g,
          attack: 0.05,
          vibrato: [9, 6],
        });
        this.noise(t, d, { filter: "bandpass", f0: 500, q: 2, dur: 0.5, gain: 0.15 * g, attack: 0.05 });
        break;
      case "metamagic":
        this.notes(t, d, [76, 83], 0.07, { type: "sine", gain: 0.12 * g, dur: 0.25 });
        break;
      case "mockery": {
        // Kazoo blat: buzzy saw through a narrow vowel filter, wah-wah down.
        const f = (this.ctx as AudioContext).createBiquadFilter();
        f.type = "bandpass";
        f.frequency.value = 1100;
        f.Q.value = 5;
        f.connect(d);
        this.tone(t, f, { type: "sawtooth", f0: 262, f1: 247, dur: 0.18, gain: 0.5 * g, vibrato: [22, 8] });
        this.tone(t, f, { at: 0.2, type: "sawtooth", f0: 220, f1: 175, dur: 0.32, gain: 0.5 * g, vibrato: [22, 8] });
        break;
      }
      case "anthem":
        this.notes(t, d, [69, 73, 76, 81], 0.085, { gain: 0.17 * g, dur: 0.7 });
        this.notes(t, d, [57], 0, { type: "sawtooth", gain: 0.05 * g, dur: 0.9, attack: 0.05 });
        break;
      case "smite":
        this.thud(t, d, 0.6 * g, 120);
        this.metal(t, d, { f: 660, dur: 1.3, gain: 0.3 * g, bright: 0.45 });
        break;
      case "heal":
        [88, 92, 95].forEach((n, i) => {
          this.tone(t, d, { at: i * 0.05, f0: midi(n), dur: 0.6, gain: 0.07 * g, attack: 0.05 });
        });
        break;
      case "smoke":
        this.noise(t, d, { filter: "lowpass", f0: 1300, f1: 280, dur: 0.55, gain: 0.4 * g, attack: 0.02 });
        break;
      case "sneak":
        this.noise(t, d, { filter: "highpass", f0: 2600, dur: 0.08, gain: 0.3 * g, attack: 0.002 });
        this.tone(t, d, { f0: 950, f1: 280, dur: 0.12, gain: 0.15 * g });
        this.thud(t, d, 0.4 * g, 170, 0.02);
        break;
      case "shockwave":
        this.tone(t, d, { f0: 75, f1: 25, dur: 0.85, gain: 0.9 * g });
        this.noise(t, d, { filter: "lowpass", f0: 450, f1: 60, dur: 0.8, gain: 0.6 * g });
        break;
      case "taunt":
        this.tone(t, d, { type: "square", f0: 330, f1: 440, dur: 0.09, gain: 0.06 * g });
        this.tone(t, d, { at: 0.1, type: "square", f0: 440, f1: 330, dur: 0.14, gain: 0.06 * g });
        break;
      case "onBeat":
        this.tone(t, d, { f0: 1760, dur: 0.06, gain: 0.22 * g });
        break;
      case "roundStart":
        this.thud(t, d, 0.6 * g, 110);
        this.thud(t, d, 0.45 * g, 110, 0.5);
        break;
      case "fight":
        this.metal(t, d, { f: 140, dur: 2.2, gain: 0.45 * g, bright: 0.75 });
        this.thud(t, d, 0.7 * g, 90);
        break;
      case "roundWon":
        this.notes(t, d, [72, 76, 79], 0.1, { gain: 0.15 * g, dur: 0.5 });
        break;
      case "roundLost":
        this.notes(t, d, [67, 63], 0.18, { gain: 0.13 * g, dur: 0.6 });
        break;
      case "victory":
        this.notes(t, d, [60, 64, 67, 72], 0.13, { gain: 0.17 * g, dur: 1.1 });
        this.notes(t, d, [48, 55], 0.26, { type: "sawtooth", gain: 0.04 * g, dur: 1.1, attack: 0.04 });
        break;
      case "defeat":
        this.notes(t, d, [67, 63, 60, 55], 0.28, { type: "sawtooth", gain: 0.05 * g, dur: 1.2, attack: 0.03 });
        this.notes(t, d, [67, 63, 60, 55], 0.28, { gain: 0.12 * g, dur: 1.2 });
        break;
      case "waveStart":
        this.tone(t, d, { type: "sawtooth", f0: midi(50), dur: 0.9, gain: 0.09 * g, attack: 0.08 });
        this.tone(t, d, { type: "sawtooth", f0: midi(57), dur: 0.9, gain: 0.06 * g, attack: 0.1 });
        this.thud(t, d, 0.4 * g, 100);
        break;
      case "bossWave":
        this.tone(t, this.shaped(d), { type: "sawtooth", f0: midi(38), dur: 1.6, gain: 0.25 * g, attack: 0.15 });
        this.tone(t, d, { type: "sawtooth", f0: midi(45), dur: 1.6, gain: 0.07 * g, attack: 0.2 });
        this.thud(t, d, 0.7 * g, 80);
        this.thud(t, d, 0.7 * g, 80, 0.45);
        break;
      case "waveCleared":
        this.metal(t, d, { f: 1046, dur: 0.9, gain: 0.16 * g, bright: 0.4 });
        this.metal(t, d, { at: 0.12, f: 1318, dur: 1.1, gain: 0.16 * g, bright: 0.4 });
        break;
      case "drop":
        this.tone(t, d, { type: "square", f0: midi(83), dur: 0.07, gain: 0.07 * g });
        this.tone(t, d, { at: 0.07, type: "square", f0: midi(88), dur: 0.3, gain: 0.07 * g });
        break;
      case "blessing":
        [76, 81, 83, 88].forEach((n, i) => {
          this.tone(t, d, { at: i * 0.07, f0: midi(n), dur: 0.9, gain: 0.07 * g, attack: 0.06 });
        });
        break;
      case "cock":
        // Hammer pulled back: the pistol's wind-up tell.
        this.noise(t, d, { filter: "highpass", f0: 2800, dur: 0.03, gain: 0.3 * g, attack: 0.001 });
        this.noise(t, d, { at: 0.09, filter: "bandpass", f0: 1800, q: 3, dur: 0.04, gain: 0.35 * g, attack: 0.001 });
        break;
      case "charge":
        // A rising hum that peaks as the bolt leaves: the focus/instrument wind-up tell.
        this.tone(t, d, { type: "sine", f0: 300, f1: 900, dur: 0.34, gain: 0.12 * g, attack: 0.2 });
        this.tone(t, d, { type: "triangle", f0: 600, f1: 1800, dur: 0.34, gain: 0.05 * g, attack: 0.2 });
        break;
      case "crowd":
        // A roar: several broad noise bands swelling and fading, scaled by how big the moment was.
        [320, 650, 1250, 2400].forEach((f, i) => {
          this.noise(t, d, {
            at: i * 0.03,
            f0: f * 0.9,
            f1: f * 1.15,
            q: 0.9,
            dur: 1.4 + g * 0.8,
            gain: (0.16 - i * 0.03) * g,
            attack: 0.25,
          });
        });
        break;
      case "uiHover":
        this.tone(t, d, { f0: 1250, dur: 0.03, gain: 0.06 * g });
        break;
      case "uiClick":
        this.noise(t, d, { filter: "highpass", f0: 3000, dur: 0.02, gain: 0.2 * g, attack: 0.001 });
        this.tone(t, d, { f0: 720, f1: 520, dur: 0.05, gain: 0.14 * g });
        break;
      case "uiConfirm":
        this.tone(t, d, { type: "triangle", f0: midi(72), dur: 0.08, gain: 0.1 * g });
        this.tone(t, d, { at: 0.07, type: "triangle", f0: midi(79), dur: 0.18, gain: 0.1 * g });
        break;
      case "uiBack":
        this.tone(t, d, { type: "triangle", f0: midi(74), f1: midi(67), dur: 0.12, gain: 0.14 * g });
        break;
      case "dice":
        for (let i = 0; i < 7; i++) {
          this.noise(t, d, {
            at: i * 0.045 + Math.random() * 0.02,
            filter: "bandpass",
            f0: 2200 + Math.random() * 1800,
            q: 4,
            dur: 0.025,
            gain: (0.6 - i * 0.06) * g,
            attack: 0.001,
          });
        }
        break;
    }
  }

  // ---- Bard music -----------------------------------------------------------------------------

  /**
   * Keep the Bard's backing track locked to the sim clock. Call every frame with the local sim time
   * in seconds (tick × TICK_DT), or null to stop. Beats land where the sim counts them (every 0.5 s).
   */
  syncMusic(simTime: number | null): void {
    const ctx = this.ctx;
    if (simTime === null || !ctx || ctx.state !== "running" || !this.audible) {
      this.musicOffset = null;
      return;
    }
    const now = ctx.currentTime;
    const latency = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const off = now - simTime - latency;
    if (this.musicOffset === null || Math.abs(off - this.musicOffset) > 0.08 || simTime < this.lastSim) {
      this.musicOffset = off;
      this.nextStep = Math.ceil(simTime / STEP);
    } else {
      this.musicOffset += (off - this.musicOffset) * 0.05;
    }
    this.lastSim = simTime;
    while (this.nextStep * STEP <= simTime + 0.2) {
      const at = this.nextStep * STEP + this.musicOffset;
      if (at >= now - 0.005) this.step(this.nextStep, Math.max(now, at));
      this.nextStep++;
    }
  }

  /** One eighth note of a four-bar loop in A minor: Am F C G, kick on every beat. */
  private step(n: number, t: number): void {
    this.musicSteps++;
    const d = this.buses.music;
    const bar = Math.floor(n / 8) % 4;
    const s = n % 8;
    const roots = [57, 53, 48, 55]; // A3 F3 C3 G3
    const chords = [
      [0, 3, 7],
      [0, 4, 7],
      [0, 4, 7],
      [0, 4, 7],
    ];
    const root = roots[bar] ?? 57;
    const chord = chords[bar] ?? [0, 4, 7];
    if (s % 2 === 0) {
      this.tone(t, d, { f0: 125, f1: 45, dur: 0.16, gain: s === 0 ? 0.55 : 0.42 });
    } else {
      this.noise(t, d, { filter: "highpass", f0: 7000, dur: 0.035, gain: 0.07, attack: 0.001 });
    }
    if (s === 4) this.noise(t, d, { f0: 1800, q: 0.8, dur: 0.12, gain: 0.12, attack: 0.002 }); // snare-ish on 3
    if (s === 0 || s === 4) this.tone(t, d, { type: "triangle", f0: midi(root - 12), dur: 0.45, gain: 0.2 });
    // Lute-ish pluck arpeggio over the chord.
    const pattern = [0, 1, 2, 1, 0, 2, 1, 2];
    const deg = chord[pattern[s] ?? 0] ?? 0;
    const f = midi(root + 12 + deg);
    this.tone(t, d, { type: "triangle", f0: f, dur: 0.32, gain: 0.08, attack: 0.002 });
    this.tone(t, d, { type: "sawtooth", f0: f, dur: 0.12, gain: 0.025, attack: 0.002, detune: 6 });
  }
}

export const audio = new GameAudio();
