import { DerbyAudio } from './derbyAudio';

/** Baccarat Lightning cues synthesized with Web Audio. */
export class BaccaratAudio extends DerbyAudio {
  constructor() { super('lw.baccarat.muted'); }

  /** A card slides from the shoe and lands on the felt. */
  deal(index = 0): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime + index * 0.04;
    this.noise(now, 0.11, { frequency: 2_700, q: 0.8, gain: 0.16, attack: 0.003, type: 'highpass' });
    this.tone(520, now, 0.1, { type: 'triangle', gain: 0.07, slideTo: 260 });
  }

  /** Betting closes with a crisp dealer stamp. */
  override lock(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.08, { frequency: 850, q: 1.5, gain: 0.2, attack: 0.002 });
    this.tone(1_320, now, 0.16, { type: 'sine', gain: 0.1 });
    this.tone(1_760, now + 0.08, 0.2, { type: 'sine', gain: 0.06 });
  }

  /** A lightning multiplier flashes across a card. */
  lightning(): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    this.noise(now, 0.1, { frequency: 3_400, q: 0.7, gain: 0.24, attack: 0.002, type: 'highpass' });
    this.tone(1_900, now, 0.18, { type: 'sawtooth', gain: 0.08, slideTo: 420 });
  }

  override reveal(tie: boolean): void {
    const context = this.ready();
    if (!context) return;
    const now = context.currentTime;
    const notes = tie ? [659, 988, 1_318, 1_976] : [523, 659, 784, 1_047];
    notes.forEach((frequency, index) => this.tone(frequency, now + index * 0.08, 0.3, { gain: 0.11 }));
  }
}
