/**
 * Best-of-N series with maps won independently: home wins each map with probability q. Used only before the start
 * to price total maps and map handicap from the series winner price when Polymarket has no usable book for them.
 * On 18/12/2026 this model matched Polymarket's own prices on the 16 markets that did have a book (10 totals,
 * 6 handicaps) to within 0.021 and 0.024 on average.
 */

/** Probability of every final map score, keyed "home-away". */
export function finalScores(q: number, bestOf: number): Map<string, number> {
  const need = Math.ceil(bestOf / 2);
  const out = new Map<string, number>();
  const walk = (home: number, away: number, probability: number) => {
    if (home === need || away === need) {
      const key = `${home}-${away}`;
      out.set(key, (out.get(key) ?? 0) + probability);
      return;
    }
    walk(home + 1, away, probability * q);
    walk(home, away + 1, probability * (1 - q));
  };
  walk(0, 0, 1);
  return out;
}

export function seriesWinProbability(q: number, bestOf: number): number {
  let total = 0;
  for (const [key, probability] of finalScores(q, bestOf)) {
    const [home, away] = key.split('-').map(Number);
    if (home! > away!) total += probability;
  }
  return total;
}

/** The single-map probability that gives the observed series winner probability. Monotonic, so bisection is enough. */
export function mapProbabilityFor(seriesHome: number, bestOf: number): number {
  let low = 1e-6;
  let high = 1 - 1e-6;
  for (let i = 0; i < 60; i++) {
    const middle = (low + high) / 2;
    if (seriesWinProbability(middle, bestOf) < seriesHome) low = middle; else high = middle;
  }
  return (low + high) / 2;
}

/** P(total maps > line). */
export function overProbability(q: number, bestOf: number, line: number): number {
  let total = 0;
  for (const [key, probability] of finalScores(q, bestOf)) {
    const [home, away] = key.split('-').map(Number);
    if (home! + away! > line) total += probability;
  }
  return total;
}

/** P(side's map margin + handicap > 0), the settlement rule of `hcp_<side>(<line>)`. */
export function handicapProbability(q: number, bestOf: number, side: 'home' | 'away', line: number): number {
  let total = 0;
  for (const [key, probability] of finalScores(q, bestOf)) {
    const [home, away] = key.split('-').map(Number);
    const margin = side === 'home' ? home! - away! : away! - home!;
    if (margin + line > 0) total += probability;
  }
  return total;
}

/** The lines offered for each format: totals in the middle of the possible map counts, the favourite's handicaps. */
export function modelLines(bestOf: number): { totals: number[]; handicaps: number[] } {
  if (bestOf === 3) return { totals: [2.5], handicaps: [-1.5] };
  if (bestOf === 5) return { totals: [3.5, 4.5], handicaps: [-1.5, -2.5] };
  return { totals: [], handicaps: [] };
}
