import { DerbyAudio } from './derbyAudio';

/**
 * Crazy Ember sound: the Derby Lửa engine (chips, ticks, fanfare), a game-show ding when betting closes and a brass stab at the result, plus the wheel's pointer clicking
 * past each segment, the multiplier slot's reels, and the four bonus games' own sounds. Synthesised, no files.
 */
export class CrazyAudio extends DerbyAudio {
  private lastClick = 0;

  constructor() { super('lw.crazy.muted'); }

  /** Betting closes: the game-show ding-ding. */
  override lock(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(1_319, now, 0.35, { type: 'triangle', gain: 0.1 });
    this.tone(1_047, now + 0.18, 0.5, { type: 'triangle', gain: 0.1 });
  }

  /** The result: a brass stab; a bonus game's result gets a second, higher one and a cymbal. */
  override reveal(bonus: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    for (const frequency of [523, 659, 784]) this.tone(frequency, now, 0.32, { type: 'sawtooth', gain: 0.035, slideTo: frequency * 0.985 });
    if (!bonus) return;
    for (const frequency of [698, 880, 1_047]) this.tone(frequency, now + 0.2, 0.6, { type: 'sawtooth', gain: 0.04 });
    this.noise(now + 0.2, 0.9, { frequency: 6_000, q: 0.5, gain: 0.07, attack: 0.005, type: 'highpass' });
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

  /** The multiplier slot's reels running, then landing (a chime when they line up). */
  reels(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    for (let i = 0; i < 18; i++) this.tone(700 + (i % 3) * 140, now + i * 0.13, 0.05, { type: 'square', gain: 0.035 });
  }

  slotLand(hit: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (!hit) { this.tone(330, now, 0.18, { type: 'sine', gain: 0.08 }); return; }
    [880, 1_175, 1_568].forEach((frequency, index) => this.tone(frequency, now + index * 0.08, 0.22, { gain: 0.11 }));
  }

  /** A bonus game is coming: a rising sweep. */
  bonusIntro(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(330, now, 0.9, { type: 'sawtooth', gain: 0.06, slideTo: 1_320 });
    this.noise(now, 1.1, { frequency: 1_600, q: 0.7, gain: 0.08, attack: 0.4 });
  }

  coinToss(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    for (let i = 0; i < 10; i++) this.tone(2_600 - i * 90, now + i * 0.11, 0.05, { type: 'triangle', gain: 0.06 });
  }

  chestOpen(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.25, { frequency: 700, q: 1.2, gain: 0.14, attack: 0.02 });
    this.tone(1_568, now + 0.12, 0.3, { gain: 0.1 });
  }

  bounce(): void {
    const context = this.ready();
    if (!context) return;
    this.tone(900 + Math.random() * 500, context.currentTime, 0.05, { type: 'sine', gain: 0.07 });
  }

  /** Every multiplier on a bonus board doubles (or triples). */
  boost(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [523, 784, 1_047, 1_568].forEach((frequency, index) => this.tone(frequency, now + index * 0.07, 0.25, { type: 'square', gain: 0.06 }));
  }
}
