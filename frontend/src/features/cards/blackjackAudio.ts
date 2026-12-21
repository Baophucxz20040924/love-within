import { DerbyAudio } from './derbyAudio';

/**
 * Ember Blackjack sound: the Derby Lửa engine (chips, ticks, the win fanfare, the loss) without the stadium crowd,
 * plus a card sliding out of the shoe, a card turning over, a soft thud for a bust and a brighter run for a
 * blackjack. Synthesised with Web Audio, no files.
 */
export class BlackjackAudio extends DerbyAudio {
  private lastDeal = 0;

  constructor() { super('lw.blackjack.muted', false); }

  /** A card slides from the shoe onto the felt. Rate-limited so a fast deal stays a patter. */
  deal(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    if (now - this.lastDeal < 0.06) return;
    this.lastDeal = now;
    this.noise(now, 0.12, { frequency: 3_200, q: 0.9, gain: 0.16, attack: 0.008, type: 'bandpass' });
    this.tone(260, now + 0.05, 0.06, { type: 'sine', gain: 0.05, slideTo: 180 });
  }

  /** The hole card turns over. */
  turn(): void { this.flip(); }

  bust(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.tone(180, now, 0.28, { type: 'sine', gain: 0.12, slideTo: 90 });
    this.noise(now, 0.18, { frequency: 400, q: 0.8, gain: 0.08, attack: 0.01, type: 'lowpass' });
  }

  blackjack(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    [784, 988, 1_175, 1_568, 1_976].forEach((frequency, index) => this.tone(frequency, now + index * 0.07, 0.32, { gain: 0.11 }));
    this.tone(2_637, now + 0.38, 0.5, { type: 'sine', gain: 0.06 });
  }
}
