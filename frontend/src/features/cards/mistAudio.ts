/**
 * Sương Đen sound, synthesised with Web Audio (no files). Same pattern as slotAudio.ts: one gesture-unlocked
 * context, a mute flag shared with Lò Rèn, pause when the tab hides. Layers (plan/EMBER_GATES.md §4.6): a low
 * mist drone and wind, the whoosh of a falling grid, a tap as each column lands, a bell when Mắt Sương opens, a
 * howl on a suspense column, thunder when a Cầu Sương lands, crystal shatter on bursts, win tones that climb with
 * each tumble, a ding per collected orb, a gong for the ×N stamp, and a free spin loop that quickens with the total.
 */

const MUTE_KEY = 'lw.slot.muted';
const SCALE = [196, 233.08, 261.63, 311.13, 349.23, 392, 466.16, 523.25, 622.25, 698.46, 783.99, 932.33];

export type MistCelebration = 'big' | 'mega' | 'super' | 'epic' | 'max';

export class MistAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private drone?: { source: AudioBufferSourceNode; gain: GainNode; osc: OscillatorNode };
  private musicTimer: number | null = null;
  private musicIntensity = 0;
  private musicStep = 0;
  private activated = false;
  private disposed = false;
  private mutedFlag: boolean;

  constructor() {
    let stored = false;
    try { stored = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage may be unavailable */ }
    this.mutedFlag = stored;
  }

  get muted(): boolean { return this.mutedFlag; }

  unlock(): void {
    if (this.disposed) return;
    this.activated = true;
    try {
      const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) return;
      if (!this.context) {
        this.context = new Constructor();
        this.master = this.context.createGain();
        this.master.gain.value = this.mutedFlag ? 0 : 0.55;
        this.master.connect(this.context.destination);
        this.noiseBuffer = this.context.createBuffer(1, this.context.sampleRate, this.context.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {});
    } catch { /* sound never blocks play */ }
  }

  setMuted(muted: boolean): void {
    this.mutedFlag = muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.master) this.master.gain.value = muted ? 0 : 0.55;
    if (muted) { this.stopDrone(); this.stopMusic(); }
  }

  pause(): void { this.stopDrone(); this.stopMusic(); void this.context?.suspend().catch(() => {}); }
  recover(): void { if (this.activated && !this.mutedFlag) void this.context?.resume().catch(() => {}); }
  dispose(): void { this.disposed = true; this.stopDrone(); this.stopMusic(); void this.context?.close().catch(() => {}); }

  private ready(): AudioContext | null {
    if (this.disposed || this.mutedFlag || !this.context || !this.master || this.context.state !== 'running' || document.hidden) return null;
    return this.context;
  }

  private tone(frequency: number, at: number, duration: number, options: { type?: OscillatorType; gain?: number; slideTo?: number; attack?: number } = {}): void {
    const context = this.ready();
    if (!context || !this.master) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = options.type ?? 'triangle';
    oscillator.frequency.setValueAtTime(frequency, at);
    if (options.slideTo) oscillator.frequency.exponentialRampToValueAtTime(options.slideTo, at + duration);
    const peak = options.gain ?? 0.22;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + (options.attack ?? 0.01));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.02);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }

  private noise(at: number, duration: number, options: { filter?: BiquadFilterType; frequency?: number; q?: number; gain?: number; sweepTo?: number } = {}): void {
    const context = this.ready();
    if (!context || !this.master || !this.noiseBuffer) return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = options.filter ?? 'lowpass';
    filter.frequency.setValueAtTime(options.frequency ?? 900, at);
    if (options.sweepTo) filter.frequency.exponentialRampToValueAtTime(options.sweepTo, at + duration);
    filter.Q.value = options.q ?? 0.8;
    const gain = context.createGain();
    gain.gain.setValueAtTime(options.gain ?? 0.25, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at);
    source.stop(at + duration + 0.02);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }

  /** Mist drone and wind under a spin. */
  startDrone(): void {
    const context = this.ready();
    if (!context || !this.master || !this.noiseBuffer || this.drone) return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 320;
    filter.Q.value = 0.6;
    const osc = context.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 55;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.07, context.currentTime + 0.3);
    source.connect(filter).connect(gain);
    osc.connect(gain);
    gain.connect(this.master);
    source.start();
    osc.start();
    this.drone = { source, gain, osc };
  }

  stopDrone(): void {
    const drone = this.drone;
    if (!drone || !this.context) return;
    this.drone = undefined;
    const now = this.context.currentTime;
    drone.gain.gain.cancelScheduledValues(now);
    drone.gain.gain.setValueAtTime(Math.max(0.0001, drone.gain.gain.value), now);
    drone.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
    drone.source.stop(now + 0.3);
    drone.osc.stop(now + 0.3);
  }

  /** The old grid leaves. */
  whoosh(): void {
    const context = this.ready();
    if (!context) return;
    this.noise(context.currentTime, 0.32, { filter: 'bandpass', frequency: 500, sweepTo: 180, gain: 0.18, q: 0.9 });
  }

  /** A column settles. */
  columnLand(column: number): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    this.noise(at, 0.07, { filter: 'lowpass', frequency: 700, gain: 0.2 });
    this.tone(140 + column * 12, at, 0.09, { type: 'sine', gain: 0.16 });
  }

  /** Mắt Sương opens: a clear bell. */
  eye(count: number): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    const base = 659.25 * Math.pow(1.1225, Math.min(5, count));
    this.tone(base, at, 0.55, { type: 'sine', gain: 0.22 });
    this.tone(base * 2.01, at, 0.35, { type: 'sine', gain: 0.08 });
    this.tone(base * 2.99, at + 0.02, 0.25, { type: 'sine', gain: 0.04 });
  }

  /** Wind howls along a suspense column. */
  howl(): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    this.noise(at, 0.9, { filter: 'bandpass', frequency: 260, sweepTo: 760, gain: 0.2, q: 1.4 });
    this.tone(110, at, 0.9, { type: 'sawtooth', gain: 0.05, slideTo: 165 });
  }

  /** Thunder for a Cầu Sương. */
  thunder(count: number): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    this.noise(at, 0.5, { filter: 'lowpass', frequency: 1800, sweepTo: 120, gain: 0.3 + Math.min(0.2, count * 0.05) });
    this.tone(1200, at, 0.08, { type: 'square', gain: 0.1, slideTo: 300 });
    this.tone(70, at + 0.03, 0.5, { type: 'sine', gain: 0.22, slideTo: 42 });
  }

  /** A winning tumble: tones that climb with the step. */
  win(step: number): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    const offset = Math.min(SCALE.length - 3, step * 2);
    this.tone(SCALE[offset], at, 0.22, { gain: 0.18 });
    this.tone(SCALE[offset + 2], at + 0.09, 0.26, { gain: 0.16 });
    this.tone(SCALE[offset] * 2, at + 0.18, 0.32, { type: 'sine', gain: 0.1 });
  }

  /** Crystals shatter. */
  shatter(count: number): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    this.noise(at, 0.2, { filter: 'highpass', frequency: 1800, gain: 0.14 + Math.min(0.12, count * 0.012) });
    for (let i = 0; i < Math.min(5, Math.ceil(count / 3)); i++) this.tone(2000 + Math.random() * 1800, at + i * 0.02, 0.12, { type: 'sine', gain: 0.05 });
  }

  /** New tiles fall into place. */
  fall(): void {
    const context = this.ready();
    if (!context) return;
    this.noise(context.currentTime, 0.14, { filter: 'lowpass', frequency: 600, gain: 0.12 });
  }

  /** One orb collected. */
  ding(index: number): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    this.tone(SCALE[Math.min(SCALE.length - 1, 5 + index)], at, 0.18, { type: 'sine', gain: 0.18 });
  }

  /** The ×N stamp lands. */
  gong(): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    this.tone(130.81, at, 1.1, { type: 'triangle', gain: 0.26 });
    this.tone(196, at + 0.01, 0.9, { type: 'sine', gain: 0.14 });
    this.tone(392, at + 0.02, 0.6, { type: 'sine', gain: 0.08 });
    this.noise(at, 0.3, { filter: 'lowpass', frequency: 900, gain: 0.12 });
  }

  /** Counting up a win. */
  tick(): void {
    const context = this.ready();
    if (!context) return;
    this.tone(1400, context.currentTime, 0.04, { type: 'square', gain: 0.03 });
  }

  freeSpinsIntro(): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    [0, 4, 7, 11].forEach((degree, index) => this.tone(SCALE[degree], at + index * 0.14, 0.55, { gain: 0.18 }));
    this.noise(at, 0.8, { filter: 'bandpass', frequency: 400, sweepTo: 1200, gain: 0.08 });
  }

  retrigger(): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    [7, 9, 11].forEach((degree, index) => this.tone(SCALE[degree], at + index * 0.09, 0.3, { gain: 0.16 }));
  }

  celebrate(tier: MistCelebration): void {
    const context = this.ready();
    if (!context) return;
    const at = context.currentTime;
    const notes = tier === 'max' ? [0, 4, 7, 11, 7, 11, 11] : tier === 'epic' ? [0, 4, 7, 11, 11] : tier === 'super' ? [0, 4, 7, 11] : tier === 'mega' ? [0, 4, 7] : [0, 7];
    notes.forEach((degree, index) => this.tone(SCALE[degree] * (index === notes.length - 1 ? 2 : 1), at + index * 0.12, 0.5, { gain: 0.2 }));
    this.noise(at, 1.2, { filter: 'bandpass', frequency: 600, sweepTo: 2400, gain: 0.1 });
  }

  /** Free spin loop; `intensity` 0..1 quickens it with the running total. */
  startMusic(): void {
    if (this.musicTimer !== null || this.mutedFlag) return;
    this.musicStep = 0;
    const beat = () => {
      const context = this.ready();
      if (context) {
        const at = context.currentTime;
        const pattern = [0, 7, 3, 7, 5, 7, 2, 7];
        const degree = pattern[this.musicStep % pattern.length];
        this.tone(SCALE[degree] / 2, at, 0.28, { type: 'triangle', gain: 0.07 + this.musicIntensity * 0.05 });
        if (this.musicStep % 2 === 0) this.tone(SCALE[degree] * 2, at, 0.12, { type: 'sine', gain: 0.03 + this.musicIntensity * 0.04 });
        if (this.musicStep % 4 === 0) this.noise(at, 0.08, { filter: 'lowpass', frequency: 300, gain: 0.08 });
      }
      this.musicStep += 1;
      this.musicTimer = window.setTimeout(beat, 460 - this.musicIntensity * 200);
    };
    beat();
  }

  setMusicIntensity(intensity: number): void { this.musicIntensity = Math.max(0, Math.min(1, intensity)); }

  stopMusic(): void {
    if (this.musicTimer !== null) window.clearTimeout(this.musicTimer);
    this.musicTimer = null;
    this.musicIntensity = 0;
  }
}
