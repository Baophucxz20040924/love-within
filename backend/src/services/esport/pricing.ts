export interface PriceOptions {
  /** House margin taken from every market, 0.04 means 4%. */
  margin: number;
  /** Markets with any outcome below this multiplier are not offered. */
  minMultiplier: number;
  /** Markets with any outcome above this multiplier are not offered. */
  maxMultiplier: number;
}

export const DEFAULT_PRICE_OPTIONS: PriceOptions = { margin: 0.04, minMultiplier: 1.05, maxMultiplier: 15 };

/** Largest distance of the probabilities' sum from 1 that still counts as a coherent book. */
const MAX_SUM_DRIFT = 0.1;

/**
 * Convert the outcome probabilities of one market into decimal Ember multipliers (stake included).
 * Probabilities are normalised to sum to 1, the margin is applied evenly, and each multiplier is
 * floored to hundredths so the house never rounds in the player's favour. Returns null when the
 * market cannot be priced: a probability outside (0, 1), a book that does not add up, or any outcome
 * outside the multiplier range. One-sided markets are never offered.
 */
export function multipliersFromProbabilities(probabilities: number[], options: PriceOptions = DEFAULT_PRICE_OPTIONS): number[] | null {
  if (probabilities.length < 2) return null;
  if (!probabilities.every(p => Number.isFinite(p) && p > 0 && p < 1)) return null;
  if (!(options.margin >= 0 && options.margin < 0.5)) throw new RangeError('margin must be in [0, 0.5)');
  const sum = probabilities.reduce((total, p) => total + p, 0);
  if (Math.abs(sum - 1) > MAX_SUM_DRIFT) return null;

  const multipliers = probabilities.map(p => {
    const adjusted = (p / sum) / (1 - options.margin);
    // The epsilon absorbs binary rounding noise such as 1 / 0.5 * 100 = 199.99999999999997.
    return Math.floor((100 / adjusted) + 1e-9) / 100;
  });
  return multipliers.every(m => m >= options.minMultiplier && m <= options.maxMultiplier) ? multipliers : null;
}

/** Stake return for a won ticket, rounded half up to a whole Ember. Matches the football ticket rule. */
export function payoutFor(stake: number, multiplier: number): number {
  return Math.floor((stake * Math.round(multiplier * 100) + 50) / 100);
}
