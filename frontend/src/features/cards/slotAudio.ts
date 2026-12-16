/**
 * Ember Slot sound, synthesised with Web Audio (no files, nothing to attribute). Follows the PackSpinAudio pattern:
 * one gesture-unlocked context, a mute flag remembered in localStorage, pause when the tab hides.
 *
 * Layers: reel hum and column ticks, win tones that climb with the multiplier step, ember bursts for explosions,
 * a flare when a frame burns into a Wild, a bell when a Moon lands, a free spin loop that speeds up as the cascade
 * chain grows, and a short fanfare for celebrations.
 */

const MUTE_KEY = 'lw.slot.muted';
const PENTATONIC = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 783.99, 880];

export type CelebrationTier = 'big' | 'mega' | 'super' | 'max';

export class SlotAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private reelSource?: AudioBufferSourceNode;
  private reelGain?: GainNode;
  private musicTimer: number | null = null;
  private musicIntensity = 0;
  private musicStep = 0;
  private nextNoteAt = 0;
  private activated = false;
  private disposed = false;
  private mutedFlag: boolean;

  constructor() {
    let stored = false;
    try { stored = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage may be unavailable */ }
    this.mutedFlag = stored;
  }

  get muted(): boolean { return this.mutedFlag; }

  /** Must run synchronously inside the first tap or click so Safari and iOS allow playback. */
  unlock(): void {
    if (this.disposed) return;
    this.activated = true;
    try {
      const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) return;
      if (!this.context) {
        this.context = new Constructor();
        this.master = this.context.createGain();
        this.master.gain.value = this.mutedFlag ? 0 : 0.6;
        this.master.connect(this.context.destination);
        const seconds = 1;
        this.noiseBuffer = this.context.createBuffer(1, this.context.sampleRate * seconds, this.context.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {});
    } catch { /* sound never blocks play */ }
  }

  setMuted(muted: boolean): void {
    this.mutedFlag = muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.master) this.master.gain.value = muted ? 0 : 0.6;
    if (muted) this.stopReel();
  }

  pause(): void {
    this.stopReel();
    this.stopMusic();
    void this.context?.suspend().catch(() => {});
  }

  recover(): void {
    if (this.activated && !this.mutedFlag) void this.context?.resume().catch(() => {});
  }

  dispose(): void {
    this.disposed = true;
    this.stopReel();
    this.stopMusic();
    void this.context?.close().catch(() => {});
  }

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
    const peak = options.gain ?? 0.25;
    const attack = options.attack ?? 0.01;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + attack);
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
    filter.frequency.setValueAtTime(options.frequency ?? 1200, at);
    if (options.sweepTo) filter.frequency.exponentialRampToValueAtTime(options.sweepTo, at + duration);
    filter.Q.value = options.q ?? 0.8;
    const gain = context.createGain();
    gain.gain.setValueAtTime(options.gain ?? 0.3, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at);
    source.stop(at + duration + 0.02);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }

  /** Low hum while the columns turn. */
  startReel(): void {
    const context = this.ready();
    if (!context || !this.master || !this.noiseBuffer || this.reelSource) return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 420;
    filter.Q.value = 1.4;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + 0.12);
    source.connect(filter).connect(gain).connect(this.master);
    source.start();
    this.reelSource = source;
    this.reelGain = gain;
    this.noise(context.currentTime, 0.25, { filter: 'highpass', frequency: 900, sweepTo: 2400, gain: 0.08 });
  }

  stopReel(): void {
    const source = this.reelSource;
    const gain = this.reelGain;
    this.reelSource = undefined;
    this.reelGain = undefined;
    if (!source || !gain || !this.context) return;
    const now = this.context.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      source.stop(now + 0.1);
    } catch { /* already stopped */ }
  }

  /** A column lands: short wooden tick, a touch higher for each column. */
  reelStop(column: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.05, { filter: 'bandpass', frequency: 1800 + column * 120, q: 6, gain: 0.25 });
    this.tone(180 + column * 12, now, 0.08, { type: 'square', gain: 0.06 });
  }

  /** A Moon lands. */
  scatter(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(1046.5, now, 0.9, { type: 'sine', gain: 0.18 });
    this.tone(1568, now + 0.02, 0.7, { type: 'sine', gain: 0.08 });
    this.tone(2093, now + 0.04, 0.5, { type: 'sine', gain: 0.04 });
  }

  /** Columns slow down with two Moons on screen. */
  anticipation(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    for (let i = 0; i < 6; i++) this.tone(330 + i * 40, now + i * 0.12, 0.14, { type: 'triangle', gain: 0.08 });
  }

  /** A column blazes before it lands: low roar rising with the column index. */
  blaze(column: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.9, { filter: 'bandpass', frequency: 220 + column * 40, sweepTo: 900 + column * 80, q: 1.1, gain: 0.16 });
    this.tone(110 + column * 18, now, 0.9, { type: 'sawtooth', gain: 0.05, slideTo: 220 + column * 30 });
  }

  /** A winning step; `step` is the multiplier ladder index, so longer chains ring higher. */
  win(step: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const root = Math.min(PENTATONIC.length - 3, step);
    this.tone(PENTATONIC[root], now, 0.35, { gain: 0.16 });
    this.tone(PENTATONIC[root + 1], now + 0.07, 0.35, { gain: 0.14 });
    this.tone(PENTATONIC[root + 2], now + 0.14, 0.5, { gain: 0.16 });
  }

  /** Symbols burst into embers. */
  explode(count: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.22, { filter: 'lowpass', frequency: 2600, sweepTo: 300, gain: Math.min(0.4, 0.16 + count * 0.02) });
    this.tone(90, now, 0.18, { type: 'sine', gain: 0.18, slideTo: 40 });
  }

  /** A fire frame burns into an Ấn Ember. */
  burn(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.45, { filter: 'bandpass', frequency: 500, sweepTo: 3200, q: 1.2, gain: 0.22 });
    this.tone(392, now + 0.1, 0.45, { type: 'sawtooth', gain: 0.07, slideTo: 784 });
    this.tone(587.33, now + 0.25, 0.4, { type: 'triangle', gain: 0.1 });
  }

  /** The multiplier bar climbs one step. */
  multiplier(step: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const base = 520 * Math.pow(1.08, Math.min(step, 10));
    this.tone(base, now, 0.16, { type: 'sine', gain: 0.12, slideTo: base * 1.5 });
  }

  /** Fall of surviving and new symbols. */
  drop(): void {
    const context = this.ready();
    if (!context) return;
    this.noise(context.currentTime, 0.12, { filter: 'lowpass', frequency: 700, sweepTo: 200, gain: 0.1 });
  }

  /** Free spins open. */
  freeSpinsIntro(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [0, 2, 4, 6, 7, 8].forEach((index, i) => this.tone(PENTATONIC[index], now + i * 0.09, 0.5, { type: 'triangle', gain: 0.15 }));
    this.noise(now, 0.8, { filter: 'highpass', frequency: 1200, sweepTo: 6000, gain: 0.06 });
  }

  /** Celebration fanfare; bigger tiers get longer runs. */
  celebrate(tier: CelebrationTier): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const length = tier === 'big' ? 6 : tier === 'mega' ? 9 : 12;
    for (let i = 0; i < length; i++) {
      const index = (i * 2) % PENTATONIC.length;
      this.tone(PENTATONIC[index], now + i * 0.09, 0.45, { type: 'triangle', gain: 0.14 });
      if (i % 3 === 0) this.tone(PENTATONIC[index] / 2, now + i * 0.09, 0.5, { type: 'sine', gain: 0.1 });
    }
    this.noise(now, 0.6, { filter: 'highpass', frequency: 2000, sweepTo: 8000, gain: 0.05 });
  }

  /** Count-up tick for the celebration counter. */
  tick(): void {
    const context = this.ready();
    if (!context) return;
    this.tone(1400, context.currentTime, 0.03, { type: 'square', gain: 0.03 });
  }

  /**
   * Free spin loop. `intensity` 0..8 raises tempo and adds a counter-melody; the playback raises it as the cascade
   * chain grows and lowers it between spins.
   */
  startMusic(): void {
    if (this.musicTimer !== null) return;
    const context = this.ready();
    if (!context) return;
    this.musicStep = 0;
    this.nextNoteAt = context.currentTime + 0.05;
    const schedule = () => {
      const current = this.ready();
      if (!current || this.musicTimer === null) return;
      const beat = 60 / (108 + this.musicIntensity * 9) / 2;
      while (this.nextNoteAt < current.currentTime + 0.25) {
        const pattern = [0, 3, 5, 7, 5, 3, 0, 2];
        const index = pattern[this.musicStep % pattern.length];
        this.tone(PENTATONIC[index] / 2, this.nextNoteAt, beat * 0.9, { type: 'triangle', gain: 0.07 });
        if (this.musicStep % 2 === 0) this.tone(PENTATONIC[index], this.nextNoteAt, beat * 0.5, { type: 'sine', gain: 0.03 });
        if (this.musicIntensity >= 3 && this.musicStep % 4 === 2) this.tone(PENTATONIC[Math.min(10, index + 4)], this.nextNoteAt, beat * 0.6, { type: 'triangle', gain: 0.05 });
        if (this.musicStep % 8 === 0) this.noise(this.nextNoteAt, 0.08, { filter: 'lowpass', frequency: 300, gain: 0.12 });
        this.nextNoteAt += beat;
        this.musicStep++;
      }
      this.musicTimer = window.setTimeout(schedule, 90);
    };
    this.musicTimer = window.setTimeout(schedule, 0);
  }

  setMusicIntensity(intensity: number): void {
    this.musicIntensity = Math.max(0, Math.min(8, intensity));
  }

  stopMusic(): void {
    if (this.musicTimer !== null) window.clearTimeout(this.musicTimer);
    this.musicTimer = null;
    this.musicIntensity = 0;
  }
}
