/**
 * Aviator Ember 2 sound, synthesised with Web Audio (no files). Same pattern as mistAudio.ts: one gesture-unlocked
 * context, the mute flag shared with Ember Slot, pause when the tab hides. Layers: a propeller engine whose pitch
 * follows the playback speed, a chime per number (higher for bigger numbers), a bell for multipliers, a whistle and
 * blast for rockets, laser zaps, a nitro roar, a magnet hum, a buoy boing, splashes, a tyre squeal on the runway and
 * a fanfare that grows with the win.
 */

const MUTE_KEY = 'lw.slot.muted';

export type AviaCelebration = 'win' | 'big' | 'mega' | 'super';

export class AviaAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private engine?: { osc: OscillatorNode; osc2: OscillatorNode; filter: BiquadFilterNode; gain: GainNode };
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
        this.master.gain.value = this.mutedFlag ? 0 : 0.5;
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
    if (this.master) this.master.gain.value = muted ? 0 : 0.5;
    if (muted) this.stopEngine();
  }

  pause(): void { this.stopEngine(); void this.context?.suspend().catch(() => {}); }
  recover(): void { if (this.activated && !this.mutedFlag) void this.context?.resume().catch(() => {}); }
  dispose(): void { this.disposed = true; this.stopEngine(); void this.context?.close().catch(() => {}); }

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
    const peak = options.gain ?? 0.2;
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

  /** Propeller drone for the whole flight. */
  startEngine(): void {
    const context = this.ready();
    if (!context || !this.master || this.engine) return;
    const osc = context.createOscillator(), osc2 = context.createOscillator();
    osc.type = 'sawtooth'; osc2.type = 'square';
    osc.frequency.value = 70; osc2.frequency.value = 35;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 420; filter.Q.value = 2;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.05, context.currentTime + 0.6);
    osc.connect(filter); osc2.connect(filter);
    filter.connect(gain).connect(this.master);
    osc.start(); osc2.start();
    this.engine = { osc, osc2, filter, gain };
  }

  /** Engine pitch follows speed and altitude changes. */
  setEngine(speed: number, boost = false): void {
    const engine = this.engine;
    if (!engine || !this.context) return;
    const now = this.context.currentTime;
    const base = 62 + speed * 14 + (boost ? 40 : 0);
    engine.osc.frequency.setTargetAtTime(base, now, 0.15);
    engine.osc2.frequency.setTargetAtTime(base / 2, now, 0.15);
    engine.filter.frequency.setTargetAtTime(boost ? 900 : 420 + speed * 60, now, 0.2);
  }

  stopEngine(): void {
    const engine = this.engine;
    if (!engine || !this.context) return;
    this.engine = undefined;
    const now = this.context.currentTime;
    engine.gain.gain.cancelScheduledValues(now);
    engine.gain.gain.setValueAtTime(Math.max(0.0001, engine.gain.gain.value), now);
    engine.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    engine.osc.stop(now + 0.45);
    engine.osc2.stop(now + 0.45);
  }

  takeoff(): void {
    const context = this.ready();
    if (!context) return;
    this.noise(context.currentTime, 1.1, { filter: 'bandpass', frequency: 300, sweepTo: 1200, gain: 0.12, q: 0.7 });
  }

  number(value: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const root = value >= 10 ? 880 : value >= 5 ? 740 : value >= 2 ? 660 : 587;
    this.tone(root, now, 0.18, { type: 'triangle', gain: 0.2 });
    this.tone(root * 1.5, now + 0.06, 0.2, { type: 'sine', gain: 0.14 });
  }

  multiplier(value: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [523.25, 659.25, 783.99, 1046.5].slice(0, Math.min(4, value)).forEach((f, i) => this.tone(f, now + i * 0.06, 0.4, { type: 'triangle', gain: 0.17 }));
  }

  rocket(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(1400, now, 0.25, { type: 'sine', gain: 0.06, slideTo: 500 });
    this.noise(now + 0.2, 0.55, { filter: 'lowpass', frequency: 900, sweepTo: 90, gain: 0.45 });
    this.tone(90, now + 0.2, 0.4, { type: 'sine', gain: 0.35, slideTo: 40 });
  }

  laser(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(1800, now, 0.16, { type: 'square', gain: 0.08, slideTo: 300 });
    this.noise(now + 0.12, 0.3, { filter: 'lowpass', frequency: 1200, sweepTo: 150, gain: 0.25 });
  }

  shield(): void {
    const context = this.ready();
    if (!context) return;
    this.tone(1200, context.currentTime, 0.3, { type: 'sine', gain: 0.14, slideTo: 2200 });
  }

  booster(kind: 'laser' | 'nitro' | 'magnet' | 'buoy'): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (kind === 'nitro') this.noise(now, 0.8, { filter: 'bandpass', frequency: 400, sweepTo: 2400, gain: 0.25, q: 0.5 });
    else if (kind === 'magnet') { this.tone(110, now, 0.6, { type: 'sawtooth', gain: 0.06 }); this.tone(220, now, 0.6, { type: 'sine', gain: 0.08, slideTo: 330 }); }
    else if (kind === 'laser') this.tone(600, now, 0.25, { type: 'square', gain: 0.07, slideTo: 1600 });
    else this.tone(392, now, 0.3, { type: 'triangle', gain: 0.16, slideTo: 523 });
    this.tone(1318.5, now + 0.08, 0.3, { type: 'sine', gain: 0.1 });
  }

  boing(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.4, { filter: 'lowpass', frequency: 1400, sweepTo: 200, gain: 0.3 });
    this.tone(180, now + 0.05, 0.5, { type: 'sine', gain: 0.3, slideTo: 520 });
  }

  splash(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.9, { filter: 'lowpass', frequency: 2400, sweepTo: 160, gain: 0.5 });
    this.tone(220, now + 0.2, 0.8, { type: 'triangle', gain: 0.12, slideTo: 110 });
    this.tone(196, now + 0.6, 0.8, { type: 'triangle', gain: 0.1, slideTo: 98 });
  }

  touchdown(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(70, now, 0.2, { type: 'sine', gain: 0.35 });
    this.noise(now + 0.05, 0.5, { filter: 'highpass', frequency: 1800, gain: 0.08 });
  }

  water(): void {
    const context = this.ready();
    if (!context) return;
    this.noise(context.currentTime, 1.2, { filter: 'bandpass', frequency: 900, sweepTo: 300, gain: 0.28, q: 0.6 });
  }

  celebrate(level: AviaCelebration): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const notes = level === 'win' ? [523.25, 659.25, 783.99] : level === 'big' ? [523.25, 659.25, 783.99, 1046.5] : [392, 523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => this.tone(f, now + i * 0.09, level === 'win' ? 0.35 : 0.6, { type: 'triangle', gain: 0.2 }));
    if (level === 'mega' || level === 'super') notes.forEach((f, i) => this.tone(f * 2, now + 0.6 + i * 0.07, 0.5, { type: 'sine', gain: 0.1 }));
  }
}
