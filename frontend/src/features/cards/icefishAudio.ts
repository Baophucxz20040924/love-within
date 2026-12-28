import { DerbyAudio } from './derbyAudio';

/**
 * Câu Cá Băng sound: the Derby Lửa engine (chips, ticks, fanfare) plus ice cracking when betting closes, a crystal
 * shimmer for each boost, the flapper on the pegs, an arctic horn for a fish, the line plopping in, the bite, the
 * reel's clicks as the meter climbs, and the splash of the catch. Synthesised, no files.
 */
export class IcefishAudio extends DerbyAudio {
  private lastClick = 0;
  constructor() { super('lw.icefish.muted'); }

  /** Betting closes: the ice cracks. */
  override lock(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.08, { frequency: 3_200, q: 0.8, gain: 0.12, attack: 0.002, type: 'highpass' });
    this.noise(now + 0.07, 0.22, { frequency: 900, q: 1.2, gain: 0.09, attack: 0.004 });
    this.tone(180, now + 0.05, 0.25, { type: 'triangle', gain: 0.06, slideTo: 90 });
  }

  /** The result: a bright chime; a fish result gets a longer, rising one. */
  override reveal(fish: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const notes = fish ? [784, 988, 1_175, 1_568] : [880, 1_319];
    notes.forEach((frequency, index) => this.tone(frequency, now + index * 0.09, 0.4, { type: 'sine', gain: 0.07 }));
  }

  /** The flapper passing a peg; rate-limited so a fast wheel sounds like a rattle, not a buzz. */
  click(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (now - this.lastClick < 0.035) return;
    this.lastClick = now;
    this.tone(2_300, now, 0.025, { type: 'square', gain: 0.035 });
    this.noise(now, 0.02, { frequency: 5_000, q: 1, gain: 0.025, attack: 0.001, type: 'highpass' });
  }

  /** A boost lands on the wheel: a crystal shimmer (a big one sparkles longer). */
  boost(big: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const notes = big ? [1_568, 2_093, 2_637, 3_136] : [1_760, 2_349];
    notes.forEach((frequency, index) => this.tone(frequency, now + index * 0.06, 0.3, { type: 'sine', gain: 0.05 }));
    this.noise(now, 0.4, { frequency: 6_000, q: 0.6, gain: 0.04, attack: 0.05, type: 'highpass' });
  }

  /** A fish segment: an arctic horn and a sweep of wind. */
  bonusIntro(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [196, 247, 294, 392].forEach((frequency, index) => this.tone(frequency, now + index * 0.14, 0.5, { type: 'sawtooth', gain: 0.035 }));
    this.noise(now, 1.4, { frequency: 700, q: 0.5, gain: 0.05, attack: 0.5 });
  }

  /** The line drops through the hole. */
  plop(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(500, now, 0.12, { type: 'sine', gain: 0.09, slideTo: 140 });
    this.noise(now, 0.1, { frequency: 1_200, q: 1.5, gain: 0.05, attack: 0.003 });
  }

  /** A fish bites: the line twangs. */
  bite(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(330, now, 0.35, { type: 'triangle', gain: 0.1, vibrato: 18 });
    this.tone(660, now + 0.02, 0.2, { type: 'square', gain: 0.03 });
  }

  /** The reel clicks as the meter climbs one step (higher as it climbs). */
  reel(step: number): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(600 + step * 55, now, 0.06, { type: 'square', gain: 0.035 });
  }

  /** The fish clears the water. */
  splash(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.6, { frequency: 1_800, q: 0.6, gain: 0.14, attack: 0.01 });
    this.tone(220, now, 0.3, { type: 'sine', gain: 0.07, slideTo: 520 });
  }

  /** The line creaks: this helper cannot pull more. */
  strain(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(150, now, 0.7, { type: 'sawtooth', gain: 0.04, vibrato: 9, slideTo: 120 });
    this.noise(now, 0.5, { frequency: 420, q: 4, gain: 0.05, attack: 0.1 });
  }

  /** A bigger helper arrives: each has its own sound. */
  helper(id: string): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (id === 'bigrod') {
      // A heavier reel locks in: a clunk and a ratchet.
      this.noise(now, 0.08, { frequency: 600, q: 1, gain: 0.12, attack: 0.002 });
      for (let i = 0; i < 6; i++) this.tone(1_400, now + 0.12 + i * 0.06, 0.03, { type: 'square', gain: 0.04 });
    } else if (id === 'crane') {
      // A diesel rumble, the reversing beeps, then the hook clanks.
      this.tone(70, now, 1.4, { type: 'sawtooth', gain: 0.05, vibrato: 6 });
      for (let i = 0; i < 3; i++) this.tone(1_000, now + 0.1 + i * 0.35, 0.16, { type: 'square', gain: 0.03 });
      this.noise(now + 1.2, 0.12, { frequency: 2_200, q: 6, gain: 0.08, attack: 0.002 });
    } else if (id === 'heli') {
      // Rotor blades chopping the air.
      for (let i = 0; i < 16; i++) this.noise(now + i * 0.085, 0.05, { frequency: 260, q: 0.8, gain: 0.12 * Math.min(1, (i + 2) / 8), attack: 0.004 });
      this.tone(110, now, 1.4, { type: 'triangle', gain: 0.04 });
    } else if (id === 'robot') {
      // Servos whine up, then two heavy steps.
      this.tone(300, now, 0.6, { type: 'square', gain: 0.03, slideTo: 900 });
      for (const offset of [0.7, 1.15]) { this.tone(55, now + offset, 0.25, { type: 'sine', gain: 0.18 }); this.noise(now + offset, 0.12, { frequency: 180, q: 1, gain: 0.12, attack: 0.002 }); }
    } else if (id === 'ufo') {
      // A wobbling, otherworldly tone coming down.
      this.tone(1_200, now, 1.5, { type: 'sine', gain: 0.06, vibrato: 14, slideTo: 420 });
      this.tone(1_800, now + 0.2, 1.2, { type: 'sine', gain: 0.03, vibrato: 22, slideTo: 640 });
    }
  }
}
