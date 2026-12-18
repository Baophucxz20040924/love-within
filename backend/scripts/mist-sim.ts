/**
 * Sương Đen Monte Carlo over worker threads. RTP is measured against the Ember actually staked in each mode
 * (base 1×, Ante 1.25×, buy 100× the bet).
 *
 *   npx tsx scripts/mist-sim.ts [spins=100000000] [workers=cpus] [--mode base|ante|buy] [--math ember-mist-v1] [--md out.md] [--json out.json]
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simulationStream } from '../src/services/slot/rng.js';
import { spinMist, stakeFor, type MistMode } from '../src/services/slot/mist/engine.js';
import { CURRENT_MIST, mistTable } from '../src/services/slot/mist/math.js';

/** `--math ember-mist-v1` simulates an older table; workers read the same choice from workerData. */
const mathArg = process.argv.indexOf('--math');
const chosenVersion = isMainThread ? (mathArg >= 0 ? process.argv.splice(mathArg, 2)[1] : CURRENT_MIST.version) : (workerData as { version: string }).version;
const chosen = mistTable(chosenVersion);
if (!chosen) throw new Error(`unknown Sương Đen math ${chosenVersion}`);
const MIST = chosen;

const BET = 20;
const BANDS = [0, 0, 0.5, 1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, Infinity];

interface Tally {
  spins: number; staked: number; won: number; wonSq: number; baseWon: number; freeWon: number; scatterWon: number;
  hits: number; triggers: number; freeSpins: number; capped: number; maxWin: number; bands: number[];
  multiplied: number; orbLanded: number; maxMultiplier: number; featureWins: number[]; over5000: number; over5000Won: number;
}
const empty = (): Tally => ({ spins: 0, staked: 0, won: 0, wonSq: 0, baseWon: 0, freeWon: 0, scatterWon: 0, hits: 0, triggers: 0, freeSpins: 0, capped: 0, maxWin: 0, bands: new Array(BANDS.length - 1).fill(0), multiplied: 0, orbLanded: 0, maxMultiplier: 0, featureWins: new Array(12).fill(0), over5000: 0, over5000Won: 0 });

function merge(into: Tally, from: Tally): void {
  for (const key of ['spins', 'staked', 'won', 'wonSq', 'baseWon', 'freeWon', 'scatterWon', 'hits', 'triggers', 'freeSpins', 'capped', 'multiplied', 'orbLanded', 'over5000', 'over5000Won'] as const) into[key] += from[key];
  into.maxWin = Math.max(into.maxWin, from.maxWin);
  into.maxMultiplier = Math.max(into.maxMultiplier, from.maxMultiplier);
  for (let i = 0; i < into.bands.length; i++) into.bands[i] += from.bands[i];
  for (let i = 0; i < into.featureWins.length; i++) into.featureWins[i] += from.featureWins[i];
}

/** Feature win buckets (× bet): 0–10, 10–25, 25–50, 50–100, 100–200, 200–500, 500–1000, 1000–2000, 2000–4999, cap. */
const FEATURE_EDGES = [10, 25, 50, 100, 200, 500, 1000, 2000, 5000];

function run(spins: number, seed: number, mode: MistMode): Tally {
  const tally = empty();
  const stream = simulationStream(seed);
  const stake = stakeFor(MIST, BET, mode);
  for (let i = 0; i < spins; i++) {
    const result = spinMist(stream, BET, mode, MIST);
    const win = result.totalWin;
    const multiple = win / stake;
    tally.spins++; tally.staked += stake; tally.won += win; tally.wonSq += multiple * multiple;
    tally.baseWon += result.base.win - result.base.scatterPay; tally.scatterWon += result.base.scatterPay; tally.freeWon += win - result.base.win;
    if (win > 0) tally.hits++;
    if (result.free.length) {
      tally.triggers++; tally.freeSpins += result.freeSpinsTotal;
      const featureMultiple = (win - result.base.win + result.base.scatterPay) / BET;
      let bucket = FEATURE_EDGES.findIndex(edge => featureMultiple < edge);
      if (result.capped) bucket = FEATURE_EDGES.length;
      tally.featureWins[bucket < 0 ? FEATURE_EDGES.length - 1 : bucket]++;
    }
    if (result.capped) tally.capped++;
    if (win > BET * 5000) { tally.over5000++; tally.over5000Won += win - BET * 5000; }
    if (win > tally.maxWin) tally.maxWin = win;
    if (result.maxMultiplier > tally.maxMultiplier) tally.maxMultiplier = result.maxMultiplier;
    if (result.base.orbs.length) tally.orbLanded++;
    if (result.base.rawWin > 0 && result.base.orbSum > 0) tally.multiplied++;
    const winBet = win / BET;
    if (winBet === 0) tally.bands[0]++;
    else for (let b = 1; b < BANDS.length - 1; b++) if (winBet < BANDS[b + 1]) { tally.bands[b]++; break; }
  }
  return tally;
}

const percent = (value: number, digits = 2) => `${(value * 100).toFixed(digits)}%`;
const oneIn = (rate: number) => (rate > 0 ? `1/${Math.round(1 / rate).toLocaleString('en-US')}` : 'never');

function report(tally: Tally, mode: MistMode, elapsedMs: number): string {
  const rtp = tally.won / tally.staked;
  const mean = tally.won / tally.staked;
  const variance = tally.wonSq / tally.spins - mean * mean;
  const half = 1.96 * Math.sqrt(variance / tally.spins);
  const lines = [
    `# Sương Đen simulation (${MIST.version}, hash ${MIST.hash.slice(0, 12)}…, mode ${mode})`, '',
    `Spins: ${tally.spins.toLocaleString('en-US')} at bet ${BET} (stake ${stakeFor(MIST, BET, mode)}) · ${(elapsedMs / 1000).toFixed(1)} s`, '',
    '| Metric | Value |', '|---|---|',
    `| RTP (on stake) | ${percent(rtp, 3)} (95% CI ± ${percent(half, 3)}) |`,
    `| RTP from tumbles in the base spin | ${percent(tally.baseWon / tally.staked, 3)} |`,
    `| RTP from scatter pays | ${percent(tally.scatterWon / tally.staked, 3)} |`,
    `| RTP from free spins | ${percent(tally.freeWon / tally.staked, 3)} |`,
    `| Standard deviation (× stake) | ${Math.sqrt(variance).toFixed(2)} |`,
    `| Hit frequency | ${percent(tally.hits / tally.spins)} |`,
    `| Free spins trigger | ${oneIn(tally.triggers / tally.spins)} |`,
    `| Free spins per feature | ${(tally.freeSpins / Math.max(1, tally.triggers)).toFixed(2)} |`,
    `| Average feature win incl. trigger scatter pay (× bet) | ${((tally.freeWon + (mode === 'buy' ? tally.scatterWon : 0)) / Math.max(1, tally.triggers) / BET).toFixed(1)} |`,
    `| Base spins with a Cầu Sương | ${percent(tally.orbLanded / tally.spins)} |`,
    `| Base sequences multiplied | ${percent(tally.multiplied / tally.spins)} |`,
    `| Largest applied multiplier | ×${tally.maxMultiplier} |`,
    `| Max win cap hits | ${tally.capped.toLocaleString('en-US')} (${oneIn(tally.capped / tally.spins)}) |`,
    `| Largest win (× bet) | ${(tally.maxWin / BET).toLocaleString('en-US')} |`,
    `| Spins winning over 5 000× | ${tally.over5000.toLocaleString('en-US')} (${oneIn(tally.over5000 / tally.spins)}), RTP above 5 000× ${percent(tally.over5000Won / tally.staked, 3)} |`,
    '', '## Win distribution (total win per spin, × bet)', '', '| Band | Spins | Share |', '|---|---:|---:|',
  ];
  for (let b = 0; b < BANDS.length - 1; b++) {
    const label = BANDS[b + 1] === Infinity ? `≥ ${BANDS[b]}` : b === 0 ? '0 (no win)' : `${BANDS[b]} – ${BANDS[b + 1]}`;
    lines.push(`| ${label} | ${tally.bands[b].toLocaleString('en-US')} | ${percent(tally.bands[b] / tally.spins, 4)} |`);
  }
  lines.push('', '## Free spin feature wins (× bet)', '', '| Band | Features |', '|---|---:|');
  const labels = ['< 10', '10 – 25', '25 – 50', '50 – 100', '100 – 200', '200 – 500', '500 – 1000', '1000 – 2000', '2000 – 5000', 'cap'];
  labels.forEach((label, i) => lines.push(`| ${label} | ${tally.featureWins[i].toLocaleString('en-US')} |`));
  return lines.join('\n');
}

if (!isMainThread) {
  const { spins, seed, mode } = workerData as { spins: number; seed: number; mode: MistMode };
  parentPort!.postMessage(run(spins, seed, mode));
} else {
  const args = process.argv.slice(2);
  const take = (flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args.splice(i, 2)[1] : null; };
  const mode = (take('--mode') ?? 'base') as MistMode;
  const md = take('--md');
  const json = take('--json');
  const total = Number(args[0] ?? 100_000_000);
  const workers = Math.max(1, Math.min(Number(args[1]) || cpus().length, 64));
  const per = Math.ceil(total / workers);
  const started = Date.now();
  const tally = empty();
  let pending = workers;
  for (let w = 0; w < workers; w++) {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { spins: per, seed: 0x4d15_7000 + w * 7919, mode, version: MIST.version }, execArgv: process.execArgv });
    worker.on('message', (partial: Tally) => {
      merge(tally, partial);
      if (--pending === 0) {
        const text = report(tally, mode, Date.now() - started);
        console.log(text);
        if (md) writeFileSync(md, `${text}\n`);
        if (json) writeFileSync(json, JSON.stringify({ mathVersion: MIST.version, mathHash: MIST.hash, mode, bet: BET, tally }, null, 2));
      }
    });
    worker.on('error', error => { console.error(error); process.exit(1); });
  }
}
