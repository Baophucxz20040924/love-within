import { DerbyAudio } from './derbyAudio';

/**
 * Sàn Ember sound: the Derby Lửa engine (a murmur of the floor, chips, ticks, the crowd, fanfare) plus the exchange's
 * bell that opens and closes the session, and a sting for breaking news. Synthesised, no files.
 */
export class StockAudio extends DerbyAudio {
  constructor() { super('lw.stock.muted'); }

  /** The exchange bell: a bright struck tone with a long ring (`close`: lower, three strokes). */
  bell(close = false): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const strokes = close ? 3 : 2;
    for (let i = 0; i < strokes; i++) {
      const at = now + i * 0.22;
      const pitch = close ? 660 : 880;
      this.tone(pitch, at, 0.9, { type: 'sine', gain: 0.12 });
      this.tone(pitch * 2.76, at, 0.35, { type: 'sine', gain: 0.03 });
      this.noise(at, 0.03, { frequency: 4_000, q: 1, gain: 0.08, attack: 0.001 });
    }
  }

  /** Breaking news: a quick two-note sting over a swish. */
  news(up: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.25, { frequency: 2_200, q: 0.8, gain: 0.1, attack: 0.02, type: 'highpass' });
    this.tone(up ? 523 : 659, now, 0.12, { type: 'square', gain: 0.05 });
    this.tone(up ? 784 : 440, now + 0.12, 0.22, { type: 'square', gain: 0.05 });
  }
}
