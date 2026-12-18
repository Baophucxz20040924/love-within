/**
 * Ember Slot Monte Carlo. Spreads N spins over worker threads and prints RTP (with a 95% confidence interval),
 * hit rate, free spin frequency, win distribution, cascade length distribution and cap hits.
 *
 *   npx tsx scripts/slot-sim.ts [spins=200000000] [workers=cpus] [--math ember-slot-v1] [--md out.md] [--json out.json]
 *
 * The simulation uses the xoshiro stream, not HMAC, so it measures the math, not the seed scheme.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simulationStream } from '../src/services/slot/rng.js';
import { spin } from '../src/services/slot/engine.js';
import { CURRENT_MATH, mathTable } from '../src/services/slot/math.js';

/** `--math ember-slot-v1` simulates an older table; workers read the same choice from workerData. */
const mathArg = process.argv.indexOf('--math');
const chosenVersion = (isMainThread ? (mathArg >= 0 ? process.argv[mathArg + 1] : CURRENT_MATH.version) : (workerData as { version: string }).version);
const TABLE = mathTable(chosenVersion);
if (!TABLE) throw new Error(`unknown math version ${chosenVersion}`);
/** Tuning only: SLOT_SIM_FRAME_BASE / SLOT_SIM_FRAME_FREE override the frame odds (the report then is not of a frozen table). */
const frameBase = Number(process.env.SLOT_SIM_FRAME_BASE) || TABLE.frameChanceBase;
const frameFree = Number(process.env.SLOT_SIM_FRAME_FREE) || TABLE.frameChanceFree;
const MATH = frameBase === TABLE.frameChanceBase && frameFree === TABLE.frameChanceFree ? TABLE : { ...TABLE, frameChanceBase: frameBase, frameChanceFree: frameFree };
if (isMainThread && MATH !== TABLE) console.log(`tuning run: frame odds ${frameBase}/${frameFree} instead of ${TABLE.frameChanceBase}/${TABLE.frameChanceFree}`);
const { version: MATH_VERSION, hash: MATH_HASH, multiplierSteps: MULTIPLIER_STEPS } = MATH;

const BET = 10;
/** Win bands as multiples of the bet, upper bounds exclusive. */
const BANDS = [0, 0, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];

interface Tally {
  spins: number;
  wagered: number;
  won: number;
  wonSq: number;
  baseWon: number;
  freeWon: number;
  hits: number;
  baseHits: number;
  triggers: number;
  freeSpins: number;
  capped: number;
  maxWin: number;
  bands: number[];
  /** Index = number of winning cascades in the base spin. */
  baseCascades: number[];
  /** Index = multiplier step reached in any winning step (base and free). */
  multiplierReached: number[];
  freeMultiplierReached: number[];
  freeSpinTotals: number[];
  /** Base-spin Ember before multiplier, by symbol and by matching columns (3..6). */
  bySymbol: number[];
  byColumns: number[];
}

function emptyTally(): Tally {
  return {
    spins: 0, wagered: 0, won: 0, wonSq: 0, baseWon: 0, freeWon: 0, hits: 0, baseHits: 0, triggers: 0, freeSpins: 0, capped: 0, maxWin: 0,
    bands: new Array(BANDS.length - 1).fill(0), baseCascades: new Array(32).fill(0), multiplierReached: new Array(MULTIPLIER_STEPS.length).fill(0),
    freeMultiplierReached: new Array(MULTIPLIER_STEPS.length).fill(0), freeSpinTotals: new Array(51).fill(0), bySymbol: new Array(10).fill(0), byColumns: new Array(7).fill(0),
  };
}

function merge(into: Tally, from: Tally): void {
  into.spins += from.spins; into.wagered += from.wagered; into.won += from.won; into.wonSq += from.wonSq;
  into.baseWon += from.baseWon; into.freeWon += from.freeWon; into.hits += from.hits; into.baseHits += from.baseHits;
  into.triggers += from.triggers; into.freeSpins += from.freeSpins; into.capped += from.capped; into.maxWin = Math.max(into.maxWin, from.maxWin);
  for (const key of ['bands', 'baseCascades', 'multiplierReached', 'freeMultiplierReached', 'freeSpinTotals', 'bySymbol', 'byColumns'] as const) {
    for (let i = 0; i < into[key].length; i++) into[key][i] += from[key][i];
  }
}

function run(spins: number, seed: number): Tally {
  const tally = emptyTally();
  const stream = simulationStream(seed);
  for (let i = 0; i < spins; i++) {
    const result = spin(stream, BET, MATH);
    const win = result.totalWin;
    const multiple = win / BET;
    tally.spins++; tally.wagered += BET; tally.won += win; tally.wonSq += multiple * multiple;
    tally.baseWon += result.base.win; tally.freeWon += win - result.base.win;
    if (win > 0) tally.hits++;
    if (result.base.win > 0) tally.baseHits++;
    if (result.base.awarded > 0) { tally.triggers++; tally.freeSpins += result.freeSpinsTotal; tally.freeSpinTotals[result.freeSpinsTotal]++; }
    if (result.capped) tally.capped++;
    if (win > tally.maxWin) tally.maxWin = win;
    if (multiple === 0) tally.bands[0]++;
    else for (let b = 1; b < BANDS.length - 1; b++) if (multiple < BANDS[b + 1]) { tally.bands[b]++; break; }
    let cascades = 0;
    for (const step of result.base.steps) if (step.wins.length) { cascades++; tally.multiplierReached[MULTIPLIER_STEPS.indexOf(step.multiplier)]++; for (const w of step.wins) { tally.bySymbol[w.symbol] += w.amount * step.multiplier; tally.byColumns[w.columns] += w.amount * step.multiplier; } }
    tally.baseCascades[Math.min(31, cascades)]++;
    for (const round of result.free) for (const step of round.steps) if (step.wins.length) tally.freeMultiplierReached[MULTIPLIER_STEPS.indexOf(step.multiplier)]++;
  }
  return tally;
}

function percent(value: number, digits = 2): string { return `${(value * 100).toFixed(digits)}%` ; }
function oneIn(rate: number): string { return rate > 0 ? `1/${Math.round(1 / rate).toLocaleString('en-US')}` : 'never'; }

function report(tally: Tally, elapsedMs: number): string {
  const rtp = tally.won / tally.wagered;
  const mean = tally.won / tally.spins / BET;
  const variance = tally.wonSq / tally.spins - mean * mean;
  const halfWidth = 1.96 * Math.sqrt(variance / tally.spins);
  const lines: string[] = [];
  lines.push(`# Ember Slot simulation (${MATH_VERSION}, hash ${MATH_HASH.slice(0, 12)}…)`);
  lines.push('');
  lines.push(`Spins: ${tally.spins.toLocaleString('en-US')} at bet ${BET} · ${(elapsedMs / 1000).toFixed(1)} s · ${Math.round(tally.spins / (elapsedMs / 1000)).toLocaleString('en-US')} spins/s`);
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('|---|---|');
  lines.push(`| RTP | ${percent(rtp, 3)} (95% CI ± ${percent(halfWidth, 3)}) |`);
  lines.push(`| RTP from base spins | ${percent(tally.baseWon / tally.wagered, 3)} |`);
  lines.push(`| RTP from free spins | ${percent(tally.freeWon / tally.wagered, 3)} (${percent(tally.freeWon / Math.max(1, tally.won), 1)} of all returns) |`);
  lines.push(`| Standard deviation (× bet) | ${Math.sqrt(variance).toFixed(2)} |`);
  lines.push(`| Hit frequency (any win) | ${percent(tally.hits / tally.spins)} |`);
  lines.push(`| Hit frequency (base spin only) | ${percent(tally.baseHits / tally.spins)} |`);
  lines.push(`| Free spin trigger | ${oneIn(tally.triggers / tally.spins)} (${tally.triggers.toLocaleString('en-US')} triggers) |`);
  lines.push(`| Free spins per trigger | ${(tally.freeSpins / Math.max(1, tally.triggers)).toFixed(2)} |`);
  lines.push(`| Average feature win (× bet) | ${(tally.freeWon / Math.max(1, tally.triggers) / BET).toFixed(1)} |`);
  lines.push(`| Max win cap hits | ${tally.capped.toLocaleString('en-US')} (${oneIn(tally.capped / tally.spins)}) |`);
  lines.push(`| Largest win (× bet) | ${(tally.maxWin / BET).toLocaleString('en-US')} |`);
  lines.push('');
  lines.push('## Win distribution (total win per spin, × bet)');
  lines.push('');
  lines.push('| Band | Spins | Share | 1 in |');
  lines.push('|---|---:|---:|---:|');
  for (let b = 0; b < BANDS.length - 1; b++) {
    const label = BANDS[b + 1] === Infinity ? `≥ ${BANDS[b]}` : b === 0 ? '0 (no win)' : `${BANDS[b]} – ${BANDS[b + 1]}`;
    lines.push(`| ${label} | ${tally.bands[b].toLocaleString('en-US')} | ${percent(tally.bands[b] / tally.spins, 4)} | ${oneIn(tally.bands[b] / tally.spins)} |`);
  }
  lines.push('');
  lines.push('## Cascade chain length in base spins (winning cascades per spin)');
  lines.push('');
  lines.push('| Cascades | Spins | Share |');
  lines.push('|---|---:|---:|');
  for (let i = 0; i < tally.baseCascades.length; i++) if (tally.baseCascades[i]) lines.push(`| ${i} | ${tally.baseCascades[i].toLocaleString('en-US')} | ${percent(tally.baseCascades[i] / tally.spins, 4)} |`);
  lines.push('');
  lines.push('## Multiplier steps with a win');
  lines.push('');
  lines.push('| Multiplier | Base steps | Base 1 in spins | Free steps | Free 1 in free spins |');
  lines.push('|---|---:|---:|---:|---:|');
  for (let i = 0; i < MULTIPLIER_STEPS.length; i++) {
    lines.push(`| ×${MULTIPLIER_STEPS[i]} | ${tally.multiplierReached[i].toLocaleString('en-US')} | ${oneIn(tally.multiplierReached[i] / tally.spins)} | ${tally.freeMultiplierReached[i].toLocaleString('en-US')} | ${oneIn(tally.freeMultiplierReached[i] / Math.max(1, tally.freeSpins))} |`);
  }
  lines.push('');
  lines.push('## Free spins per feature');
  lines.push('');
  lines.push('| Spins | Features |');
  lines.push('|---|---:|');
  for (let i = 0; i < tally.freeSpinTotals.length; i++) if (tally.freeSpinTotals[i]) lines.push(`| ${i} | ${tally.freeSpinTotals[i].toLocaleString('en-US')} |`);
  lines.push('');
  lines.push('## Base-spin returns by symbol and by matching columns (share of wager)');
  lines.push('');
  lines.push('| Symbol | RTP share | Columns | RTP share |');
  lines.push('|---|---:|---|---:|');
  for (let i = 0; i < 8; i++) lines.push(`| ${i} | ${percent(tally.bySymbol[i] / tally.wagered)} | ${i + 3 <= 6 ? String(i + 3) : ''} | ${i + 3 <= 6 ? percent(tally.byColumns[i + 3] / tally.wagered) : ''} |`);
  return lines.join('\n');
}

if (!isMainThread) {
  const { spins, seed } = workerData as { spins: number; seed: number; version: string };
  parentPort!.postMessage(run(spins, seed));
} else {
  const args = process.argv.slice(2);
  const mathIndex = args.indexOf('--math');
  if (mathIndex >= 0) args.splice(mathIndex, 2);
  const jsonIndex = args.indexOf('--json');
  const jsonPath = jsonIndex >= 0 ? args.splice(jsonIndex, 2)[1] : null;
  const mdIndex = args.indexOf('--md');
  const mdPath = mdIndex >= 0 ? args.splice(mdIndex, 2)[1] : null;
  const totalSpins = Number(args[0] ?? 200_000_000);
  const workers = Math.max(1, Math.min(Number(args[1]) || cpus().length, 64));
  const perWorker = Math.ceil(totalSpins / workers);
  const started = Date.now();
  const tally = emptyTally();
  let pending = workers;
  const file = fileURLToPath(import.meta.url);
  for (let w = 0; w < workers; w++) {
    const worker = new Worker(file, { workerData: { spins: perWorker, seed: 0x1234_5678 + w * 7919, version: MATH_VERSION }, execArgv: process.execArgv });
    worker.on('message', (partial: Tally) => {
      merge(tally, partial);
      pending--;
      if (pending === 0) {
        const text = report(tally, Date.now() - started);
        console.log(text);
        if (mdPath) writeFileSync(mdPath, `${text}\n`);
        if (jsonPath) writeFileSync(jsonPath, JSON.stringify({ mathVersion: MATH_VERSION, mathHash: MATH_HASH, bet: BET, tally }, null, 2));
      }
    });
    worker.on('error', error => { console.error(error); process.exit(1); });
  }
}
