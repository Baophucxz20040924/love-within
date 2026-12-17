/**
 * Strip builder shared by scripts/mist-strips.ts (prints the frozen strips) and scripts/mist-tune.ts (tries candidates).
 * One-off tooling, not part of the build.
 *
 * Symbol ids: 0..3 high (crown, hourglass, ring, chalice), 4..8 crystals, 9 Mắt Sương (scatter), 10 Cầu Sương (orb).
 * Each column strip is a seeded shuffle of runs, so the same spec always prints the same strips.
 */

export type Range = [number, number];
export interface ColumnSpec { counts: number[]; stacks: Range[] }

export const r = (min: number, max: number): Range => [min, max];

/** counts: crown, hourglass, ring, chalice, crystal 1..5, scatter, orb. */
export function column(counts: number[], high: Range, low: Range): ColumnSpec {
  return { counts, stacks: [high, high, high, high, low, low, low, low, low, r(1, 1), r(1, 1)] };
}

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function buildStrip(spec: ColumnSpec, seed: number): number[] {
  const random = mulberry32(seed);
  const runs: number[][] = [];
  spec.counts.forEach((count, symbol) => {
    let left = count;
    const [min, max] = spec.stacks[symbol];
    while (left > 0) {
      const length = Math.min(left, min + Math.floor(random() * (max - min + 1)));
      runs.push(new Array<number>(length).fill(symbol));
      left -= length;
    }
  });
  for (let i = runs.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [runs[i], runs[j]] = [runs[j], runs[i]];
  }
  const strip = runs.flat();
  // Scatters at least 5 apart, so one column window (5 rows) shows at most one.
  for (let pass = 0; pass < 80; pass++) {
    let moved = false;
    for (let i = 0; i < strip.length; i++) {
      if (strip[i] !== 9) continue;
      for (let d = 1; d <= 4; d++) {
        const j = (i + d) % strip.length;
        if (strip[j] !== 9) continue;
        let k = Math.floor(random() * strip.length);
        while (strip[k] === 9 || strip[k] === 10) k = Math.floor(random() * strip.length);
        [strip[j], strip[k]] = [strip[k], strip[j]];
        moved = true;
      }
    }
    if (!moved) break;
  }
  return strip;
}

export function buildStrips(columns: ColumnSpec[], seedBase: number): number[][] {
  return columns.map((spec, index) => buildStrip(spec, seedBase + index));
}

export const SEEDS = { base: 0x4d15_0001, ante: 0x4d15_1001, free: 0x4d15_2001 };

/** A full candidate: strip counts per reel set, stack ranges, orb weights. */
export interface MistParams {
  base: number[];
  ante: number[];
  free: number[];
  highStack: Range;
  lowStack: Range;
  freeHighStack?: Range;
  freeLowStack?: Range;
  orbBase: number[];
  orbFree: number[];
  buyScatterWeights: [number, number, number];
  /** Ante strips are the base strips with this many extra Mắt Sương per column (a number, or one per column). */
  anteExtra?: number | number[];
  /** Ante strips also get this many extra Lam ngọc per column, to fine-tune the trigger rate. */
  anteFiller?: number;
  /** Per-column Cầu Sương counts, overriding the last entry of `base` / `free`. */
  baseOrbs?: number[];
  freeOrbs?: number[];
  /** Seed offsets, to try other shuffles of the same counts. */
  seedBase?: number;
  seedFree?: number;
}

/** Inserts `extra` scatters where the strip is farthest from any other scatter (deterministic), then `filler` Lam ngọc. */
export function withExtraScatters(strip: number[], extra: number, filler = 0): number[] {
  const out = strip.slice();
  for (let n = 0; n < filler; n++) out.splice(Math.floor(((n + 0.5) * out.length) / filler), 0, 8);
  for (let n = 0; n < extra; n++) {
    let best = -1;
    let bestGap = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i] === 9 || out[i] === 10) continue;
      let gap = out.length;
      for (let j = 0; j < out.length; j++) {
        if (out[j] !== 9) continue;
        const d = Math.abs(i - j);
        gap = Math.min(gap, d, out.length - d);
      }
      if (gap > bestGap) { bestGap = gap; best = i; }
    }
    out.splice(best, 0, 9);
  }
  return out;
}

export function stripsFor(params: MistParams) {
  const six = (counts: number[], high: Range, low: Range, orbs?: number[]) => Array.from({ length: 6 }, (_, index) => {
    const own = counts.slice();
    if (orbs) own[10] = orbs[index];
    return column(own, high, low);
  });
  const base = buildStrips(six(params.base, params.highStack, params.lowStack, params.baseOrbs), SEEDS.base + (params.seedBase ?? 0) * 16);
  const extra = (index: number) => (Array.isArray(params.anteExtra) ? params.anteExtra[index] : params.anteExtra) ?? 0;
  return {
    base,
    ante: params.anteExtra === undefined
      ? buildStrips(six(params.ante, params.highStack, params.lowStack), SEEDS.ante)
      : base.map((strip, index) => withExtraScatters(strip, extra(index), params.anteFiller ?? 0)),
    free: buildStrips(six(params.free, params.freeHighStack ?? params.highStack, params.freeLowStack ?? params.lowStack, params.freeOrbs), SEEDS.free + (params.seedFree ?? 0) * 16),
  };
}
