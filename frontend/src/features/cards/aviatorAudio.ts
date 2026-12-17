/**
 * Ember Aviator sound, synthesised with Web Audio (no files, nothing to attribute), in the SlotAudio pattern:
 * one gesture-unlocked context, a mute flag remembered in localStorage, suspend while the tab is hidden.
 *
 * Layers: a night-sky ambience bed, a jet engine whose pitch and roar climb with the multiplier, countdown beeps for
 * the last five seconds of betting, a chime when a bet is accepted, a fly-away whoosh when the round crashes, and a
 * jump-and-canopy sound for every parachutist (plus coins when the jumper is you).
 */

const MUTE_KEY = 'lw.aviator.muted';
const MASTER_GAIN = 0.7;
/** Engine level at take-off and the extra it gains by 100x. Kept well under the other sounds so it sits in the background. */
const JET_LEVEL = 0.11;
const JET_CLIMB = 0.05;

export class AviatorAudio {
  private context?: AudioContext;
  private master?: GainNode;
  private noiseBuffer?: AudioBuffer;
  private ambience?: { nodes: AudioNode[]; sources: AudioScheduledSourceNode[]; gain: GainNode };
  private jet?: {
    sources: AudioScheduledSourceNode[];
    nodes: AudioNode[];
    gain: GainNode;
    roarFilter: BiquadFilterNode;
    whineFilter: BiquadFilterNode;
    rumble: OscillatorNode;
    whine: OscillatorNode;
  };
  private lastJump = 0;
  private activated = false;
  private disposed = false;
  private mutedFlag: boolean;

  constructor() {
    let stored = false;
    try { stored = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* storage may be unavailable */ }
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
        const seconds = 2;
        this.noiseBuffer = this.context.createBuffer(1, this.context.sampleRate * seconds, this.context.sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        // Brown-ish noise: smoother and less hissy than white noise, closer to engine and wind.
        let last = 0;
        for (let i = 0; i < data.length; i++) {
          const white = Math.random() * 2 - 1;
          last = (last + 0.04 * white) / 1.04;
          data[i] = last * 3.2 + white * 0.15;
        }
      }
      if (this.context.state !== 'running') void this.context.resume().catch(() => {});
      this.startAmbience();
    } catch { /* sound never blocks play */ }
  }

  setMuted(muted: boolean): void {
    this.mutedFlag = muted;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
    if (this.master && this.context) this.master.gain.setTargetAtTime(muted ? 0 : MASTER_GAIN, this.context.currentTime, 0.05);
  }

  pause(): void {
    void this.context?.suspend().catch(() => {});
  }

  recover(): void {
    if (this.activated) void this.context?.resume().catch(() => {});
  }

  dispose(): void {
    this.disposed = true;
    this.stopJet(true);
    this.stopAmbience();
    void this.context?.close().catch(() => {});
  }

  private ready(): AudioContext | null {
    if (this.disposed || !this.context || !this.master || this.context.state !== 'running' || document.hidden) return null;
    return this.context;
  }

  private noiseSource(context: AudioContext): AudioBufferSourceNode {
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer!;
    source.loop = true;
    source.loopStart = Math.random();
    return source;
  }

  private tone(frequency: number, at: number, duration: number, options: { type?: OscillatorType; gain?: number; slideTo?: number; attack?: number } = {}): void {
    const context = this.ready();
    if (!context || !this.master || this.mutedFlag) return;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = options.type ?? 'triangle';
    oscillator.frequency.setValueAtTime(frequency, at);
    if (options.slideTo) oscillator.frequency.exponentialRampToValueAtTime(options.slideTo, at + duration);
    const peak = options.gain ?? 0.2;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(peak, at + (options.attack ?? 0.008));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + duration + 0.03);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
  }

  private burst(at: number, duration: number, options: { type?: BiquadFilterType; from: number; to?: number; q?: number; gain: number; attack?: number }): void {
    const context = this.ready();
    if (!context || !this.master || !this.noiseBuffer || this.mutedFlag) return;
    const source = this.noiseSource(context);
    const filter = context.createBiquadFilter();
    filter.type = options.type ?? 'bandpass';
    filter.frequency.setValueAtTime(options.from, at);
    if (options.to) filter.frequency.exponentialRampToValueAtTime(options.to, at + duration);
    filter.Q.value = options.q ?? 1;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(options.gain, at + (options.attack ?? 0.02));
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(at);
    source.stop(at + duration + 0.05);
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }

  // ---- background ---------------------------------------------------------------------------------------------

  /** A quiet night-sky bed: low drone with a slow swell and soft wind. Runs as long as the page is open. */
  private startAmbience(): void {
    const context = this.ready();
    if (!context || !this.master || this.ambience) return;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.06, now + 2.5);
    gain.connect(this.master);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.connect(gain);
    const sources: AudioScheduledSourceNode[] = [];
    const nodes: AudioNode[] = [gain, filter];
    for (const [frequency, level] of [[55, 0.55], [82.4, 0.35], [110.2, 0.18], [164.8, 0.08]] as const) {
      const oscillator = context.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      oscillator.detune.value = (Math.random() - 0.5) * 8;
      const level_ = context.createGain();
      level_.gain.value = level;
      oscillator.connect(level_).connect(filter);
      oscillator.start(now);
      sources.push(oscillator);
      nodes.push(level_);
    }
    // Slow swell on the drone.
    const lfo = context.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoDepth = context.createGain();
    lfoDepth.gain.value = 140;
    lfo.connect(lfoDepth).connect(filter.frequency);
    lfo.start(now);
    sources.push(lfo);
    nodes.push(lfoDepth);
    // Wind.
    const wind = this.noiseSource(context);
    const windFilter = context.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 700;
    windFilter.Q.value = 0.6;
    const windGain = context.createGain();
    windGain.gain.value = 0.25;
    const windLfo = context.createOscillator();
    windLfo.frequency.value = 0.11;
    const windDepth = context.createGain();
    windDepth.gain.value = 380;
    windLfo.connect(windDepth).connect(windFilter.frequency);
    wind.connect(windFilter).connect(windGain).connect(gain);
    wind.start(now);
    windLfo.start(now);
    sources.push(wind, windLfo);
    nodes.push(windFilter, windGain, windDepth);
    this.ambience = { nodes, sources, gain };
  }

  private stopAmbience(): void {
    const ambience = this.ambience;
    this.ambience = undefined;
    if (!ambience) return;
    for (const source of ambience.sources) { try { source.stop(); } catch { /* stopped */ } source.disconnect(); }
    for (const node of ambience.nodes) node.disconnect();
  }

  // ---- jet engine ---------------------------------------------------------------------------------------------

  /** Take-off: the engine spools up from a rumble into a roar. */
  startJet(): void {
    const context = this.ready();
    if (!context || !this.master || !this.noiseBuffer || this.jet) return;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(JET_LEVEL, now + 1.2);
    gain.connect(this.master);
    // Roar: noise through a band that opens as the plane climbs.
    const roar = this.noiseSource(context);
    const roarFilter = context.createBiquadFilter();
    roarFilter.type = 'bandpass';
    roarFilter.Q.value = 0.9;
    roarFilter.frequency.setValueAtTime(260, now);
    roarFilter.frequency.exponentialRampToValueAtTime(520, now + 1.2);
    const roarGain = context.createGain();
    roarGain.gain.value = 0.9;
    roar.connect(roarFilter).connect(roarGain).connect(gain);
    // Rumble: low sawtooth through a lowpass.
    const rumble = context.createOscillator();
    rumble.type = 'sawtooth';
    rumble.frequency.setValueAtTime(46, now);
    rumble.frequency.exponentialRampToValueAtTime(68, now + 1.2);
    const rumbleFilter = context.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 180;
    const rumbleGain = context.createGain();
    rumbleGain.gain.value = 0.16;
    rumble.connect(rumbleFilter).connect(rumbleGain).connect(gain);
    // Turbine whine: a quiet high tone that rises with the multiplier.
    const whine = context.createOscillator();
    whine.type = 'triangle';
    whine.frequency.setValueAtTime(900, now);
    whine.frequency.exponentialRampToValueAtTime(1500, now + 1.2);
    const whineFilter = context.createBiquadFilter();
    whineFilter.type = 'bandpass';
    whineFilter.frequency.value = 1500;
    whineFilter.Q.value = 6;
    const whineGain = context.createGain();
    whineGain.gain.value = 0.035;
    whine.connect(whineFilter).connect(whineGain).connect(gain);
    // Hiss on top.
    const hiss = this.noiseSource(context);
    const hissFilter = context.createBiquadFilter();
    hissFilter.type = 'highpass';
    hissFilter.frequency.value = 3200;
    const hissGain = context.createGain();
    hissGain.gain.value = 0.08;
    hiss.connect(hissFilter).connect(hissGain).connect(gain);
    for (const source of [roar, rumble, whine, hiss]) source.start(now);
    // Take-off thrust.
    this.burst(now, 1.4, { type: 'lowpass', from: 300, to: 1800, gain: 0.09, attack: 0.25 });
    this.jet = {
      sources: [roar, rumble, whine, hiss],
      nodes: [gain, roarFilter, roarGain, rumbleFilter, rumbleGain, whineFilter, whineGain, hissFilter, hissGain],
      gain, roarFilter, whineFilter, rumble, whine,
    };
  }

  /** Engine pitch follows the multiplier: 1x idles low, 10x screams, held above 100x. */
  setJet(multiplier: number): void {
    const context = this.ready();
    const jet = this.jet;
    if (!context || !jet) return;
    const level = Math.min(1, Math.log(Math.max(1, multiplier)) / Math.log(100));
    const now = context.currentTime;
    jet.roarFilter.frequency.setTargetAtTime(520 + level * 1700, now, 0.25);
    jet.whineFilter.frequency.setTargetAtTime(1500 + level * 2600, now, 0.25);
    jet.whine.frequency.setTargetAtTime(1500 + level * 2600, now, 0.25);
    jet.rumble.frequency.setTargetAtTime(68 + level * 70, now, 0.3);
    jet.gain.gain.setTargetAtTime(JET_LEVEL + level * JET_CLIMB, now, 0.3);
  }

  stopJet(immediate = false): void {
    const jet = this.jet;
    this.jet = undefined;
    if (!jet || !this.context) return;
    const now = this.context.currentTime;
    const fade = immediate ? 0.05 : 0.6;
    try {
      jet.gain.gain.cancelScheduledValues(now);
      jet.gain.gain.setValueAtTime(Math.max(0.0001, jet.gain.gain.value), now);
      jet.gain.gain.exponentialRampToValueAtTime(0.0001, now + fade);
    } catch { /* context closing */ }
    window.setTimeout(() => {
      for (const source of jet.sources) { try { source.stop(); } catch { /* stopped */ } source.disconnect(); }
      for (const node of jet.nodes) node.disconnect();
    }, fade * 1000 + 80);
  }

  // ---- one-shots ----------------------------------------------------------------------------------------------

  /** Countdown beep. `secondsLeft` 5..1; the last one is higher and longer, like a launch timer. */
  countdown(secondsLeft: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (secondsLeft <= 1) {
      this.tone(1318.5, now, 0.32, { type: 'square', gain: 0.07 });
      this.tone(2637, now, 0.2, { type: 'sine', gain: 0.03 });
      return;
    }
    // "Tít tít": two quick pips per second.
    this.tone(987.8, now, 0.07, { type: 'square', gain: 0.06 });
    this.tone(987.8, now + 0.13, 0.07, { type: 'square', gain: 0.06 });
  }

  /** The server accepted a bet. */
  betPlaced(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(659.3, now, 0.18, { type: 'triangle', gain: 0.16 });
    this.tone(987.8, now + 0.08, 0.3, { type: 'triangle', gain: 0.16 });
    this.tone(1975.5, now + 0.1, 0.22, { type: 'sine', gain: 0.05 });
    // Coin on the counter.
    this.tone(2600, now + 0.02, 0.06, { type: 'square', gain: 0.03, slideTo: 2200 });
    this.burst(now, 0.08, { type: 'highpass', from: 5000, gain: 0.08, attack: 0.003 });
  }

  /** The plane flies off: the engine screams past and away, pitch falling like a Doppler pass. */
  flyAway(): void {
    const context = this.ready();
    this.stopJet(true);
    if (!context) return;
    const now = context.currentTime;
    this.burst(now, 1.6, { type: 'bandpass', from: 2600, to: 220, q: 1.2, gain: 0.5, attack: 0.08 });
    this.burst(now, 1.1, { type: 'highpass', from: 4200, to: 1200, gain: 0.12, attack: 0.04 });
    this.tone(880, now, 1.3, { type: 'sawtooth', gain: 0.06, slideTo: 140, attack: 0.05 });
    this.tone(1760, now, 0.9, { type: 'sine', gain: 0.04, slideTo: 300, attack: 0.05 });
    // A low thud a moment later, far away.
    this.tone(70, now + 0.9, 0.7, { type: 'sine', gain: 0.18, slideTo: 38 });
  }

  /**
   * A parachutist jumps: a rush of air, then the canopy snaps open. Bursts are spaced so a crowd of cash outs does
   * not turn into noise; `me` adds coins.
   */
  parachute(me: boolean): void {
    const context = this.ready();
    if (!context) return;
    const nowMs = performance.now();
    if (!me && nowMs - this.lastJump < 160) return;
    this.lastJump = nowMs;
    const now = context.currentTime;
    const pitch = 0.9 + Math.random() * 0.2;
    // Jump: air rushing past.
    this.burst(now, 0.35, { type: 'bandpass', from: 1800 * pitch, to: 700 * pitch, q: 0.8, gain: me ? 0.22 : 0.12, attack: 0.03 });
    // Canopy opens: a soft fabric snap and a low whump.
    this.burst(now + 0.32, 0.16, { type: 'lowpass', from: 1400, to: 300, gain: me ? 0.32 : 0.16, attack: 0.004 });
    this.tone(120 * pitch, now + 0.32, 0.22, { type: 'sine', gain: me ? 0.22 : 0.1, slideTo: 70 });
    this.burst(now + 0.45, 0.5, { type: 'bandpass', from: 500, to: 260, q: 0.6, gain: me ? 0.08 : 0.04, attack: 0.05 });
    if (me) {
      [1318.5, 1568, 2093, 2637].forEach((frequency, i) => this.tone(frequency, now + 0.5 + i * 0.07, 0.3, { type: 'triangle', gain: 0.12 }));
    }
  }
}
