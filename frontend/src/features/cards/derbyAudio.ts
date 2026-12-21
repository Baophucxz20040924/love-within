/**
 * Derby Lửa sound, synthesised with Web Audio (no files, nothing to attribute), in the AviatorAudio pattern: one
 * gesture-unlocked context, a mute flag remembered in localStorage, suspended while the tab is hidden.
 *
 * Layers: a soft stadium crowd bed, chip clicks, a tick for each of the last three seconds of betting, the referee's
 * whistle when betting closes, a card flick for each card turned, the crowd's roar at the result, and a short
 * fanfare when the player comes out ahead.
 */
const MUTE_KEY = 'lw.derby.muted';
const MASTER_GAIN = 0.7;
const CROWD_LEVEL = 0.05;

export class DerbyAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private crowd?: { source: AudioBufferSourceNode; gain: GainNode; nodes: AudioNode[] };
  private activated = false;
  private disposed = false;
  private mutedFlag: boolean;

  /** Crazy Ember (CrazyAudio) and Ember Blackjack (BlackjackAudio, no crowd) share this engine with their own mute flag. */
  constructor(private readonly muteKey = MUTE_KEY, private readonly crowdBed = true) {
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
      if (this.crowdBed) this.startCrowd();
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
    this.stopCrowd();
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

  /** A low murmur of a crowd under everything, started by the first gesture. */
  private startCrowd(): void {
    if (this.crowd || !this.context || !this.master || !this.noiseBuffer) return;
    const context = this.context;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    source.loop = true;
    const low = context.createBiquadFilter();
    low.type = 'bandpass';
    low.frequency.value = 520;
    low.Q.value = 0.7;
    const gain = context.createGain();
    gain.gain.value = CROWD_LEVEL;
    // A slow swell, so the murmur breathes instead of hissing.
    const lfo = context.createOscillator();
    const depth = context.createGain();
    lfo.frequency.value = 0.13;
    depth.gain.value = CROWD_LEVEL * 0.35;
    lfo.connect(depth).connect(gain.gain);
    source.connect(low).connect(gain).connect(this.master);
    source.start();
    lfo.start();
    this.crowd = { source, gain, nodes: [low, lfo, depth] };
  }

  private stopCrowd(): void {
    if (!this.crowd) return;
    try { this.crowd.source.stop(); } catch { /* already stopped */ }
    for (const node of this.crowd.nodes) { try { (node as OscillatorNode).stop?.(); } catch { /* not a source */ } node.disconnect(); }
    this.crowd.gain.disconnect();
    this.crowd = undefined;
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
