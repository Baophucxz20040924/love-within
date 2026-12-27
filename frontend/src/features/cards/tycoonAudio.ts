import { DerbyAudio } from './derbyAudio';

/**
 * Tỷ Phú Ember sound: the Derby Lửa engine (chips, ticks, fanfare) plus a trading bell when betting closes, the
 * flapper on the pegs, a Cơ Hội card flying in and turning over, a brass sting for a board game, houses popping up,
 * dice rattling and landing, the token's hops, coins for a prize, a chime past Xuất Phát and the clank of jail.
 * Synthesised, no files.
 */
export class TycoonAudio extends DerbyAudio {
  private lastClick = 0;
  private lastPop = 0;
  constructor() { super('lw.tycoon.muted'); }

  /** Betting closes: two strokes of a brass bell. */
  override lock(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    for (const offset of [0, 0.22]) {
      this.tone(1_318, now + offset, 0.5, { type: 'sine', gain: 0.07 });
      this.tone(2_637, now + offset, 0.3, { type: 'sine', gain: 0.025 });
    }
  }

  /** The result: a brass hit; a board game's or a card's result gets a longer fanfare. */
  override reveal(big: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const notes = big ? [392, 523, 659, 784] : [523, 659];
    notes.forEach((frequency, index) => this.tone(frequency, now + index * 0.11, 0.35, { type: 'sawtooth', gain: 0.035 }));
  }

  /** The flapper passing a peg; rate-limited so a fast wheel sounds like a rattle, not a buzz. */
  click(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (now - this.lastClick < 0.035) return;
    this.lastClick = now;
    this.tone(1_700, now, 0.03, { type: 'square', gain: 0.04 });
  }

  /** A Cơ Hội card flies out. */
  whoosh(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.45, { frequency: 2_400, q: 0.7, gain: 0.08, attack: 0.15 });
  }

  /** The card turns over: a cash register for cash, a rising sweep for a multiplier. */
  turn(multiplier: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.08, { frequency: 3_000, q: 1, gain: 0.08, attack: 0.002 });
    if (multiplier) {
      this.tone(330, now + 0.05, 0.6, { type: 'sawtooth', gain: 0.045, slideTo: 1_320 });
      [659, 880, 1_319].forEach((frequency, index) => this.tone(frequency, now + 0.5 + index * 0.08, 0.3, { type: 'square', gain: 0.03 }));
    } else this.coins();
  }

  /** A board game is coming: a short brass fanfare. */
  bonusIntro(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [262, 330, 392, 523, 392, 523].forEach((frequency, index) => this.tone(frequency, now + index * 0.12, 0.2, { type: 'sawtooth', gain: 0.04 }));
  }

  /** A house or a hotel goes up. */
  pop(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (now - this.lastPop < 0.05) return;
    this.lastPop = now;
    this.tone(880 + Math.random() * 300, now, 0.07, { type: 'triangle', gain: 0.05, slideTo: 1_400 });
  }

  /** The dice rattle in the shaker. */
  rattle(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    for (let i = 0; i < 8; i++) this.noise(now + i * 0.11, 0.05, { frequency: 2_600 + (i % 3) * 400, q: 2, gain: 0.07, attack: 0.002 });
  }

  /** The dice land; a double rings. */
  land(double: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.09, { frequency: 500, q: 1.2, gain: 0.14, attack: 0.002 });
    this.noise(now + 0.12, 0.06, { frequency: 700, q: 1.2, gain: 0.09, attack: 0.002 });
    if (double) [784, 988, 1_175].forEach((frequency, index) => this.tone(frequency, now + 0.2 + index * 0.07, 0.25, { type: 'sine', gain: 0.06 }));
  }

  /** The token hops one square. */
  hop(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(520, now, 0.07, { type: 'sine', gain: 0.05, slideTo: 700 });
  }

  /** Coins for a prize. */
  coins(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [1_976, 2_637, 2_349, 3_136].forEach((frequency, index) => this.tone(frequency, now + index * 0.05, 0.18, { type: 'sine', gain: 0.05 }));
  }

  /** Past Xuất Phát: every prize doubles. */
  go(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [523, 659, 784, 1_047, 1_319].forEach((frequency, index) => this.tone(frequency, now + index * 0.07, 0.3, { type: 'triangle', gain: 0.06 }));
  }

  /** Off to jail: a whistle and the bars clanking shut. */
  jail(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(1_800, now, 0.5, { type: 'square', gain: 0.03, vibrato: 30 });
    this.tone(140, now + 0.5, 0.3, { type: 'square', gain: 0.07 });
    this.noise(now + 0.5, 0.2, { frequency: 1_500, q: 3, gain: 0.08, attack: 0.002 });
  }
}
