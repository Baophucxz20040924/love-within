import { DerbyAudio } from './derbyAudio';

/**
 * Sicbo Ember sound: the Derby Lửa engine (crowd bed, chips, ticks, roar, fanfare) plus thunder for each lightning
 * strike, the bowl coming down on the plate, the dice rattling under it, and the bowl sliding off. Synthesised, no files.
 */
export class SicboAudio extends DerbyAudio {
  constructor() { super('lw.sicbo.muted'); }

  /** One lightning strike: a sharp crack, then a low rumble. */
  thunder(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.12, { frequency: 3_200, q: 0.6, gain: 0.28, attack: 0.003, type: 'highpass' });
    this.noise(now + 0.04, 1.3, { frequency: 140, q: 0.7, gain: 0.32, attack: 0.05, type: 'lowpass' });
    this.tone(1_760, now, 0.1, { type: 'sawtooth', gain: 0.04, slideTo: 440 });
  }

  /** The shaker: dice knocking around the dome for `seconds`. */
  rattle(seconds: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const knocks = Math.round(seconds * 11);
    for (let i = 0; i < knocks; i++) {
      const at = now + i / 11 + Math.random() * 0.05;
      this.noise(at, 0.05, { frequency: 1_400 + Math.random() * 1_600, q: 3, gain: 0.07 + Math.random() * 0.05, attack: 0.002 });
    }
  }

  /** The bowl comes down on the plate (`soft`: a tap on it that does not lift it). */
  lid(soft = false): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, soft ? 0.06 : 0.12, { frequency: soft ? 1_100 : 650, q: 1.6, gain: soft ? 0.1 : 0.22, attack: 0.003 });
    this.tone(soft ? 300 : 180, now, soft ? 0.08 : 0.16, { type: 'sine', gain: soft ? 0.05 : 0.1 });
  }

  /** A hand on the bowl: it starts to slide over the plate. */
  slide(): void {
    const context = this.ready();
    if (!context) return;
    this.noise(context.currentTime, 0.35, { frequency: 1_800, q: 0.8, gain: 0.06, attack: 0.08 });
  }

  /** The bowl comes off: a short rising sweep. */
  lift(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.3, { frequency: 2_400, q: 0.7, gain: 0.12, attack: 0.02, type: 'highpass' });
    this.tone(520, now, 0.25, { type: 'triangle', gain: 0.06, slideTo: 1_040 });
  }
}
