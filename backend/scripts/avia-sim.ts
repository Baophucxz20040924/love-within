/**
 * Aviator Ember 2 Monte Carlo over worker threads. RTP is measured against the Ember actually staked (base 1x the
 * bet, Safe Landing 50x).
 *
 *   npx tsx scripts/avia-sim.ts [flights=100000000] [workers=cpus] [--mode base|buy] [--md out.md] [--json out.json]
 */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { simulationStream } from '../src/services/slot/rng.js';
import { flyAvia, stakeFor, type AviaMode } from '../src/services/slot/avia/engine.js';
import { CURRENT_AVIA } from '../src/services/slot/avia/math.js';

const AVIA = CURRENT_AVIA;
/** Lowest bet level, so the rounding of fractional payouts is measured where it costs the most. */
const BET = 10;
/** Landed multiplier bands; index 0 of the tally is the sea, index b + 1 is [BANDS[b], BANDS[b + 1]). */
const BANDS = [0, 1, 2, 5, 10, 20, 50, 100, 250, 1000, Infinity];

interface Tally {
  flights: number; staked: number; won: number; wonSq: number; lands: number; profitable: number; landedM: number;
  over100: number; largest: number; buoyLegs: number; magnetSaves: number; waterLandings: number; bands: number[];
}
const empty = (): Tally => ({ flights: 0, staked: 0, won: 0, wonSq: 0, lands: 0, profitable: 0, landedM: 0, over100: 0, largest: 0, buoyLegs: 0, magnetSaves: 0, waterLandings: 0, bands: new Array(BANDS.length).fill(0) });

function merge(into: Tally, from: Tally): void {
  for (const key of ['flights', 'staked', 'won', 'wonSq', 'lands', 'profitable', 'landedM', 'over100', 'buoyLegs', 'magnetSaves', 'waterLandings'] as const) into[key] += from[key];
  into.largest = Math.max(into.largest, from.largest);
  for (let i = 0; i < into.bands.length; i++) into.bands[i] += from.bands[i];
}

function run(flights: number, seed: number, mode: AviaMode): Tally {
  const tally = empty();
  const stream = simulationStream(seed);
  const stake = stakeFor(AVIA, BET, mode);
  for (let i = 0; i < flights; i++) {
    const flight = flyAvia(stream, BET, mode, AVIA);
    const multiple = flight.totalWin / stake;
    tally.flights++; tally.staked += stake; tally.won += flight.totalWin; tally.wonSq += multiple * multiple;
    for (const leg of flight.legs) {
      if (leg.end === 'buoy') tally.buoyLegs++;
      if (leg.end === 'magnet') tally.magnetSaves++;
      if (leg.end === 'water') tally.waterLandings++;
    }
    if (!flight.landed) { tally.bands[0]++; continue; }
    const m = flight.m100 / 100;
    tally.lands++; tally.landedM += m;
    if (m >= 1) tally.profitable++;
    if (m >= 100) tally.over100++;
    if (m > tally.largest) tally.largest = m;
    for (let b = 0; b < BANDS.length - 1; b++) if (m < BANDS[b + 1]) { tally.bands[b + 1]++; break; }
  }
  return tally;
}

if (!isMainThread) {
  const { flights, seed, mode } = workerData as { flights: number; seed: number; mode: AviaMode };
  parentPort!.postMessage(run(flights, seed, mode));
} else {
  void main();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string) => { const at = args.indexOf(name); return at >= 0 ? args.splice(at, 2)[1] : undefined; };
  const mode = (flag('--mode') ?? 'base') as AviaMode;
  const md = flag('--md');
  const json = flag('--json');
  const flights = Number(args[0] ?? 100_000_000);
  const workers = Number(args[1] ?? cpus().length);
  const per = Math.ceil(flights / workers);
  const started = Date.now();
  const total = empty();
  await Promise.all(Array.from({ length: workers }, (_, index) => new Promise<void>((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { flights: per, seed: 0x5eed + index * 7919, mode }, execArgv: process.execArgv });
    worker.once('message', (tally: Tally) => { merge(total, tally); resolve(); });
    worker.once('error', reject);
  })));
  const stake = stakeFor(AVIA, BET, mode);
  const rtp = total.won / total.staked;
  const mean = rtp, variance = total.wonSq / total.flights - mean * mean;
  const confidence = 1.96 * Math.sqrt(variance / total.flights);
  const report = {
    math: AVIA.version, hash: AVIA.hash, mode, bet: BET, stake, flights: total.flights, seconds: Math.round((Date.now() - started) / 1000),
    rtp: Number(rtp.toFixed(5)), rtpConfidence: Number(confidence.toFixed(5)),
    hitRate: Number((total.flights / total.lands).toFixed(3)), landRate: Number((total.lands / total.flights).toFixed(4)),
    profitableLandRate: Number((total.profitable / total.lands).toFixed(4)), averageLandedMultiplier: Number((total.landedM / total.lands).toFixed(3)),
    over100OneIn: total.over100 ? Math.round(total.flights / total.over100) : null, largestMultiplier: total.largest,
    buoyLegsPerFlight: Number((total.buoyLegs / total.flights).toFixed(4)), magnetSaveOneIn: total.magnetSaves ? Math.round(total.flights / total.magnetSaves) : null,
    waterLandingRate: Number((total.waterLandings / total.flights).toFixed(4)),
    bands: Object.fromEntries(total.bands.map((count, index) => [index === 0 ? 'sea' : `${BANDS[index - 1]}-${BANDS[index]}`, Number((count / total.flights).toFixed(6))])),
  };
  console.log(JSON.stringify(report, null, 2));
  if (json) writeFileSync(json, `${JSON.stringify(report, null, 2)}\n`);
  if (md) {
    const rows = Object.entries(report.bands).map(([band, share]) => `| ${band === 'sea' ? 'Rơi biển' : `×${band.replace('-Infinity', '+')}`} | ${(share * 100).toFixed(4)}% |`).join('\n');
    writeFileSync(md, `# Aviator Ember 2 \`${AVIA.version}\`, chế độ ${mode === 'buy' ? 'Hạ Cánh An Toàn' : 'thường'}\n\n`
      + `Hash \`${AVIA.hash}\`. ${total.flights.toLocaleString('en-US')} chuyến, cược ${BET}, trừ ${stake} mỗi chuyến, ${report.seconds} giây.\n\n`
      + `| Chỉ số | Giá trị |\n|---|---:|\n| RTP | ${(rtp * 100).toFixed(3)}% ± ${(confidence * 100).toFixed(3)}% |\n| Hit rate (chuyến / chuyến đáp) | ${report.hitRate} |\n`
      + `| Tỷ lệ đáp | ${(report.landRate * 100).toFixed(2)}% |\n| Chuyến đáp có lời (≥ ×1) | ${(report.profitableLandRate * 100).toFixed(2)}% |\n`
      + `| Hệ số trung bình khi đáp | ×${report.averageLandedMultiplier} |\n| Đáp từ ×100 | 1/${report.over100OneIn ?? '-'} |\n| Hệ số lớn nhất | ×${report.largestMultiplier} |\n`
      + `| Chặng Phao mỗi chuyến | ${report.buoyLegsPerFlight} |\n| Nam Châm cứu | 1/${report.magnetSaveOneIn ?? '-'} |\n\n`
      + `| Kết quả | Tỷ lệ chuyến |\n|---|---:|\n${rows}\n`);
  }
}
