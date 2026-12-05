import { PACK_SPIN_SOUND_NAMES, type PackSpinSound } from './pack-spin-mechanics';

/** One gesture-unlocked Web Audio context shared by a random-pack spin. */
export class PackSpinAudio {
  private context?: AudioContext;
  private gain?: GainNode;
  private buffers = new Map<PackSpinSound, AudioBuffer>();
  private requests = new Map<PackSpinSound, Promise<ArrayBuffer>>();
  private decoding = new Map<PackSpinSound, Promise<void>>();
  private sources = new Set<AudioBufferSourceNode>();
  private legacyRoute?: HTMLAudioElement;
  private muted = false;
  private disposed = false;
  private activated = false;
  private generation = 0;

  constructor(private readonly base = '/sounds') {}

  preload() {
    try { this.prepareContext(); } catch { /* Audio is optional. */ }
    for (const name of PACK_SPIN_SOUND_NAMES) void (this.context ? this.decode(name) : this.fetchSound(name)).catch(() => {});
  }

  private prepareContext() {
    if (this.context) return;
    const Constructor = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Constructor) return;
    this.context = new Constructor();
    this.gain = this.context.createGain();
    this.gain.gain.value = 0.65;
    this.gain.connect(this.context.destination);
  }

  private fetchSound(name: PackSpinSound) {
    let request = this.requests.get(name);
    if (!request) {
      request = fetch(`${this.base}/${name}.mp3`).then(response => {
        if (!response.ok) throw new Error(`SFX ${response.status}`);
        return response.arrayBuffer();
      });
      this.requests.set(name, request);
      void request.catch(() => this.requests.delete(name));
    }
    return request;
  }

  private decode(name: PackSpinSound) {
    const context = this.context;
    if (!context || this.buffers.has(name)) return Promise.resolve();
    let pending = this.decoding.get(name);
    if (!pending) {
      pending = this.fetchSound(name).then(data => context.decodeAudioData(data.slice(0))).then(buffer => {
        if (!this.disposed) this.buffers.set(name, buffer);
      });
      this.decoding.set(name, pending);
      void pending.finally(() => this.decoding.delete(name)).catch(() => {});
    }
    return pending;
  }

  /** Must be called synchronously from the purchase button handler on Safari/iOS. */
  unlock() {
    if (this.disposed || this.muted) return;
    this.activated = true;
    try {
      const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      this.prepareContext();
      if (!this.context) return;
      if (!session && /iP(hone|ad|od)/.test(navigator.userAgent)) {
        this.legacyRoute ??= new Audio(`${this.base}/silence.mp3`);
        this.legacyRoute.loop = true;
        void this.legacyRoute.play().catch(() => {});
      }
      void this.context.resume().catch(() => {});
      const pulse = this.context.createBufferSource();
      pulse.buffer = this.context.createBuffer(1, 1, this.context.sampleRate);
      pulse.connect(this.gain!);
      pulse.onended = () => pulse.disconnect();
      pulse.start();
      for (const name of PACK_SPIN_SOUND_NAMES) void this.decode(name).catch(() => {});
    } catch { /* Sound never blocks the spin. */ }
  }

  play(name: PackSpinSound) {
    if (this.disposed || this.muted || document.hidden || !this.context) return;
    const buffer = this.buffers.get(name);
    if (!buffer) {
      if (name !== 'csgo_ui_crate_item_scroll') {
        const generation = this.generation;
        const deadline = performance.now() + 1200;
        void this.decode(name).then(() => {
          if (generation === this.generation && performance.now() < deadline) this.play(name);
        }).catch(() => {});
      }
      return;
    }
    if (this.context.state !== 'running') return;
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain!);
    this.sources.add(source);
    source.onended = () => {
      source.disconnect();
      this.sources.delete(source);
    };
    source.start();
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.gain) this.gain.gain.value = muted ? 0 : 0.65;
    if (muted) this.pause();
    else if (this.activated) this.unlock();
  }

  pause() {
    this.generation += 1;
    for (const source of this.sources) {
      try { source.stop(); } catch { /* Already ended. */ }
      source.disconnect();
    }
    this.sources.clear();
    this.legacyRoute?.pause();
  }

  recover() {
    if (this.activated && !this.muted) this.unlock();
  }

  dispose() {
    this.disposed = true;
    this.pause();
    void this.context?.close().catch(() => {});
  }
}
