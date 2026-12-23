import { DerbyAudio } from './derbyAudio';

/**
 * Funky Ember sound: the Derby Lửa engine (chips, ticks, fanfare), a record scratch when betting closes, a horn hit at the result, plus the wheel's pegs, stage
 * lights dropping, a bonus sting, a glass being poured, ladder balls popping out, and the dancer's steps.
 * Synthesised, no files.
 */
export class FunkyAudio extends DerbyAudio {
  private lastClick = 0;
  constructor() { super('lw.funky.muted'); }

  /** Betting closes: the DJ scratches the record back and forth. */
  override lock(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(260, now, 0.12, { type: 'sawtooth', gain: 0.05, slideTo: 1_100 });
    this.tone(1_100, now + 0.12, 0.16, { type: 'sawtooth', gain: 0.05, slideTo: 200 });
    this.noise(now, 0.28, { frequency: 1_400, q: 1.4, gain: 0.08, attack: 0.02 });
  }

  /** The result: a funky horn hit over a hi-hat; a bonus game's result gets a longer riff. */
  override reveal(bonus: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const hit = (at: number, root: number, length: number) => {
      for (const ratio of [1, 1.26, 1.5]) this.tone(root * ratio, at, length, { type: 'square', gain: 0.03, slideTo: root * ratio * 0.97 });
      this.noise(at, 0.05, { frequency: 8_000, q: 0.7, gain: 0.06, attack: 0.002, type: 'highpass' });
    };
    hit(now, 392, 0.22);
    if (!bonus) return;
    hit(now + 0.18, 440, 0.18);
    hit(now + 0.36, 523, 0.5);
  }

  /** The pointer passing a peg; rate-limited so a fast wheel sounds like a rattle, not a buzz. */
  click(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (now - this.lastClick < 0.035) return;
    this.lastClick = now;
    this.tone(1_900, now, 0.03, { type: 'square', gain: 0.045 });
  }

  /** A stage light swings onto a segment: a short rising zap. */
  light(big: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(big ? 440 : 660, now, 0.28, { type: 'sawtooth', gain: 0.05, slideTo: big ? 1_760 : 1_320 });
    this.noise(now, 0.18, { frequency: 3_000, q: 0.9, gain: 0.05, attack: 0.01, type: 'highpass' });
  }

  /** A bonus game is coming: a funky bass run and a sweep. */
  bonusIntro(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [110, 147, 165, 196, 220].forEach((frequency, index) => this.tone(frequency, now + index * 0.12, 0.16, { type: 'square', gain: 0.07 }));
    this.noise(now + 0.3, 0.9, { frequency: 1_600, q: 0.7, gain: 0.07, attack: 0.3 });
  }

  /** Glasses filling up. */
  pour(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 1.6, { frequency: 900, q: 2.5, gain: 0.06, attack: 0.2 });
    this.tone(400, now, 1.6, { type: 'sine', gain: 0.03, slideTo: 1_100 });
  }

  /** A glass shows its multiplier. */
  clink(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(2_637, now, 0.35, { type: 'sine', gain: 0.07 });
    this.tone(3_520, now + 0.02, 0.25, { type: 'sine', gain: 0.04 });
  }

  /** A ladder ball pops out of the bag (black: a low thud). */
  ball(black: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (black) { this.tone(110, now, 0.3, { type: 'sine', gain: 0.14 }); this.noise(now, 0.12, { frequency: 300, q: 1, gain: 0.1 }); return; }
    this.tone(700 + Math.random() * 200, now, 0.08, { type: 'triangle', gain: 0.08, slideTo: 1_200 });
  }

  /** The dancer takes a step (on a ×2 square: a sparkle). */
  step(double: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.06, { frequency: 180, q: 1.2, gain: 0.16, attack: 0.002 });
    this.tone(double ? 1_568 : 784, now + 0.02, 0.12, { type: 'square', gain: double ? 0.07 : 0.04 });
    if (double) [1_047, 1_319, 1_568, 2_093].forEach((frequency, index) => this.tone(frequency, now + 0.05 + index * 0.06, 0.18, { type: 'square', gain: 0.05 }));
  }
}
