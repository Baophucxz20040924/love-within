/**
 * Derby Lửa sound, synthesised with Web Audio (no files, nothing to attribute), in the AviatorAudio pattern: one
 * gesture-unlocked context, a mute flag remembered in localStorage, suspended while the tab is hidden.
 *
 * Layers: chip clicks, a tick for each of the last three seconds of betting, the referee's whistle when betting
 * closes, a card flick for each card turned, the crowd's roar at the result, and a short fanfare when the player comes
 * out ahead. No background bed: the stadium murmur that once ran under every Casino game is gone.
 *
 * The whistle and the roar are Derby Lửa's own (a football table). The other Casino games call `lock()` and `reveal()`
 * and give them their own sound: a dealer's bell, a game-show ding, a stamp, a record scratch.
 */
const MUTE_KEY = 'lw.derby.muted';
const MASTER_GAIN = 0.7;

export class DerbyAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private activated = false;
  private disposed = false;
  private mutedFlag: boolean;

  /** The other Casino games (Crazy, Blackjack, Sicbo, Sàn Ember, Funky) share this engine with their own mute flag. */
  constructor(private readonly muteKey = MUTE_KEY) {
    let stored = false;
    try { stored = localStorage.getItem(this.muteKey) === '1'; } catch { /* storage may be unavailable */ }
    this.mutedFlag = stored;
  }

  get muted(): boolean { return this.mutedFlag; }
  get unlocked(): boolean { return this.activated && this.context?.state === 'running'; }

  /** Must run synchronously inside a tap or click so Safari and iOS allow playback. */
  unlock(): void {
    if (this.disposed) return;
    this.activated = true;
    try {
      const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Constructor) return;
      if (!this.context) {
        this.context = new Constructor();
        this.master = this.context.createGain();
        this.master.gain.value = this.mutedFlag ? 0 : MASTER_GAIN;
        this.master.connect(this.context.destination);
        const length = this.context.sampleRate * 2;
        this.noiseBuffer = this.context.createBuffer(1, length, this.context.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {});
    } catch { /* sound never blocks play */ }
  }

  setMuted(muted: boolean): void {
    this.mutedFlag = muted;
    try { localStorage.setItem(this.muteKey, muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.master && this.context) this.master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, this.context.currentTime, 0.05);
  }

  pause(): void { void this.context?.suspend().catch(() => {}); }
  recover(): void { if (this.activated) void this.context?.resume().catch(() => {}); }

  dispose(): void {
    this.disposed = true;
    void this.context?.close().catch(() => {});
  }

  protected ready(): AudioContext | null {
    if (this.disposed || !this.context || !this.master || this.context.state !== 'running' || document.hidden || this.mutedFlag) return null;
    return this.context;
  }

  protected tone(frequency: number, at: number, duration: number, options: { type?: OscillatorType; gain?: number; slideTo?: number; vibrato?: number } = {}): void {
    const context = this.ready();
    if (!context || !this.master) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = options.type ?? 'triangle';
    oscillator.frequency.setValueAtTime(frequency, at);
    if (options.slideTo) oscillator.frequency.exponentialRampToValueAtTime(options.slideTo, at + duration);
    if (options.vibrato) {
      // A pea whistle's trill: the pitch wobbles fast.
      const lfo = context.createOscillator();
      const depth = context.createGain();
      lfo.frequency.value = options.vibrato;
      depth.gain.value = frequency * 0.06;
      lfo.connect(depth).connect(oscillator.frequency);
      lfo.start(at);
      lfo.stop(at + duration + 0.05);
    }
    const peak = options.gain ?? 0.18;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.05);
  }

  protected noise(at: number, duration: number, options: { frequency: number; q?: number; gain?: number; attack?: number; type?: BiquadFilterType }): void {
    const context = this.ready();
    if (!context || !this.master || !this.noiseBuffer) return;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = options.type ?? 'bandpass';
    filter.frequency.value = options.frequency;
    filter.Q.value = options.q ?? 1;
    const gain = context.createGain();
    const peak = options.gain ?? 0.2;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + (options.attack ?? 0.01));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at, Math.random());
    source.stop(at + duration + 0.05);
  }

  chip(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(2_300, now, 0.05, { type: 'triangle', gain: 0.12 });
    this.noise(now, 0.04, { frequency: 4_000, q: 2, gain: 0.08 });
  }

  /** The server took the slip. */
  placed(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(880, now, 0.09, { gain: 0.1 });
    this.tone(1_320, now + 0.07, 0.12, { gain: 0.1 });
  }

  tick(final: boolean): void {
    const context = this.ready();
    if (!context) return;
    this.tone(final ? 1_480 : 1_100, context.currentTime, 0.07, { type: 'square', gain: 0.05 });
  }

  whistle(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(2_650, now, 0.22, { type: 'sine', gain: 0.12, vibrato: 32 });
    this.tone(2_650, now + 0.3, 0.42, { type: 'sine', gain: 0.12, vibrato: 32 });
  }

  flip(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.09, { frequency: 2_600, q: 0.8, gain: 0.22, attack: 0.004, type: 'highpass' });
    this.tone(420, now, 0.08, { type: 'sine', gain: 0.06, slideTo: 260 });
  }

  /** Betting closes. Derby Lửa: the referee's whistle; each other game has its own. */
  lock(): void { this.whistle(); }

  /** The result is out (`big`: a special one). Derby Lửa: the crowd; each other game has its own. */
  reveal(big: boolean): void { this.roar(big); }

  /** The crowd roars for the result; louder when it is a Hòa. */
  roar(big: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, big ? 2.2 : 1.5, { frequency: 900, q: 0.6, gain: big ? 0.3 : 0.2, attack: 0.25 });
    this.noise(now + 0.1, big ? 1.8 : 1.2, { frequency: 2_200, q: 0.9, gain: big ? 0.12 : 0.08, attack: 0.3 });
  }

  win(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [1_047, 1_319, 1_568, 2_093].forEach((frequency, index) => this.tone(frequency, now + index * 0.09, 0.28, { gain: 0.12 }));
  }

  lose(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(392, now, 0.22, { type: 'sine', gain: 0.08, slideTo: 330 });
  }
}
