/**
 * Sương Đen tuning helper: measures a candidate (params JSON, see MistParams in mist-stripkit.ts) without writing the
 * frozen strips. One-off tooling, not part of the build.
 *
 *   npx tsx scripts/mist-tune.ts params.json [baseSpins=2000000] [buySpins=100000]
 *
 * Base and Ante runs skip free spins (only the trigger rate is counted); the buy run measures the average feature.
 * The full RTP is then estimated as tumbles + scatter pays + trigger rate × average feature.
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simulationStream } from '../src/services/slot/rng.js';
import { spinMist, type MistMode } from '../src/services/slot/mist/engine.js';
import type { MistMathTable } from '../src/services/slot/mist/mathV1.js';
import { CURRENT_MIST } from '../src/services/slot/mist/math.js';
import { stripsFor, type MistParams } from './mist-stripkit.js';

const BET = 20;

function tableFor(params: MistParams): MistMathTable {
  const strips = stripsFor(params);
  return {
    ...CURRENT_MIST, baseStrips: strips.base, anteStrips: strips.ante, freeStrips: strips.free,
    orbWeightsBase: params.orbBase, orbWeightsFree: params.orbFree, buyScatterWeights: params.buyScatterWeights,
  };
}

interface Tally { spins: number; tumbles: number; scatter: number; feature: number; featureSq: number; hits: number; triggers: number; total: number; capped: number }
const empty = (): Tally => ({ spins: 0, tumbles: 0, scatter: 0, feature: 0, featureSq: 0, hits: 0, triggers: 0, total: 0, capped: 0 });

function run(params: MistParams, mode: MistMode, spins: number, seed: number): Tally {
  const full = tableFor(params);
  const table = mode === 'buy' ? full : { ...full, freeSpins: 0 };
  const stream = simulationStream(seed);
  const t = empty();
  for (let i = 0; i < spins; i++) {
    const result = spinMist(stream, BET, mode, table);
    t.spins++;
    t.tumbles += result.base.win - result.base.scatterPay;
    t.scatter += result.base.scatterPay;
    t.total += result.totalWin;
    if (result.base.win > 0 || result.totalWin > 0) t.hits++;
    if (result.base.scatters >= table.scatterTrigger) t.triggers++;
    if (mode === 'buy') {
      const feature = (result.totalWin - result.base.win) / BET;
      t.feature += feature; t.featureSq += feature * feature;
    }
    if (result.capped) t.capped++;
  }
  return t;
}

async function measure(params: MistParams, mode: MistMode, spins: number): Promise<Tally> {
  const workers = cpus().length;
  const per = Math.ceil(spins / workers);
  const parts = await Promise.all(Array.from({ length: workers }, (_, w) => new Promise<Tally>((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { params, mode, spins: per, seed: 0x7e57_0000 + w * 104729 + (mode === 'ante' ? 17 : mode === 'buy' ? 31 : 0) }, execArgv: process.execArgv });
    worker.on('message', resolve);
    worker.on('error', reject);
  })));
  const total = empty();
  for (const part of parts) for (const key of Object.keys(total) as (keyof Tally)[]) total[key] += part[key];
  return total;
}

if (!isMainThread) {
  const { params, mode, spins, seed } = workerData as { params: MistParams; mode: MistMode; spins: number; seed: number };
  parentPort!.postMessage(run(params, mode, spins, seed));
} else {
  void main();
}

async function main() {
  const [file, baseArg, buyArg] = process.argv.slice(2);
  const params = JSON.parse(readFileSync(file, 'utf8')) as MistParams;
  const baseSpins = Number(baseArg ?? 2_000_000);
  const buySpins = Number(buyArg ?? 100_000);
  const started = Date.now();
  const [base, ante, buy] = await Promise.all([measure(params, 'base', baseSpins), measure(params, 'ante', baseSpins), measure(params, 'buy', buySpins)]);
  const featureAvg = buy.feature / buy.spins;
  const featureSd = Math.sqrt(buy.featureSq / buy.spins - featureAvg * featureAvg);
  const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
  const line = (name: string, t: Tally, stake: number) => {
    const tumbles = t.tumbles / (t.spins * BET * stake);
    const scatter = t.scatter / (t.spins * BET * stake);
    const trigger = t.triggers / t.spins;
    const fs = (trigger * featureAvg) / stake;
    return `${name}: RTP≈${pct(tumbles + scatter + fs)} (tumbles ${pct(tumbles)}, scatter ${pct(scatter)}, free ${pct(fs)}) hit ${pct(t.hits / t.spins)} trigger 1/${Math.round(1 / trigger)}`;
  };
  console.log(line('base', base, 1));
  console.log(line('ante', ante, 1.25));
  console.log(`buy : RTP ${pct(buy.total / (buy.spins * BET * 100))} feature avg ${featureAvg.toFixed(1)}× (sd ${featureSd.toFixed(0)}, ±${(1.96 * featureSd / Math.sqrt(buy.spins)).toFixed(1)}) buy-spin tumbles+scatter ${((buy.tumbles + buy.scatter) / buy.spins / BET).toFixed(2)}× capped ${buy.capped}`);
  console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s)`);
}
