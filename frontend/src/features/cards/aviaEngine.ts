import { NeedMoreBlocks, blockStream, hmacBlock, type SeedStream } from './slotEngine';
import type { AviaEffect, AviaEvent, AviaFlight, AviaKind, AviaLeg, AviaMath, AviaMode, AviaModeTable, AviaNear } from './aviaTypes';

/**
 * Browser copy of backend/src/services/slot/avia/engine.ts, driven by the math the server publishes. Used to
 * recompute a flight from a revealed seed so players can check the flight they watched. The golden vectors in
 * frontend/tests/cards/avia-engine.cjs pin it to the server.
 */

/** SHA-256 of each frozen Aviator Ember 2 table as published by the server. */
export const KNOWN_AVIA_HASHES: Record<string, string> = {
  'ember-avia-v1': 'b7e675c6cbf621cda9e973613f52a242e3348486a0f4fbc3746f4392da2b13c3',
};

export const AVIA_KINDS: readonly AviaKind[] = ['rocket', 'add', 'mul', 'laser', 'nitro', 'magnet', 'buoy'];

export function stakeFor(math: Pick<AviaMath, 'modes'>, bet: number, mode: AviaMode): number {
  return bet * math.modes[mode].stakeMultiplier;
}

function weighted(stream: SeedStream, weights: readonly number[]): number {
  let total = 0;
  for (const weight of weights) total += weight;
  let pick = stream.int(total);
  for (let index = 0; index < weights.length; index++) {
    if (pick < weights[index]) return index;
    pick -= weights[index];
  }
  return weights.length - 1;
}

const chance = (stream: SeedStream, math: AviaMath, weight: number): boolean => stream.int(math.chanceDenominator) < weight;
const half = (m100: number): number => Math.max(1, Math.floor(m100 / 2));

interface Held { laser: number; nitro: number; magnetLeft: number; magnet: boolean; buoys: number }

function apply(math: AviaMath, m100: number, kind: 'add' | 'mul', value: number): number {
  const next = kind === 'add' ? m100 + value * 100 : m100 * value;
  return Math.min(next, math.techMaxM100);
}

function flyLeg(stream: SeedStream, math: AviaMath, rules: AviaModeTable, length: number, held: Held, start: number): { events: AviaEvent[]; m100: number; maxed: boolean } {
  const events: AviaEvent[] = [];
  let m100 = start;
  for (let index = 0; index < length; index++) {
    const kind = AVIA_KINDS[weighted(stream, rules.kindWeights)];
    let value = 0;
    if (kind === 'add') value = rules.addValues[weighted(stream, rules.addWeights)];
    else if (kind === 'mul') value = rules.mulValues[weighted(stream, rules.mulWeights)];
    let near: AviaNear | null = null;
    if (chance(stream, math, rules.nearWeight)) {
      const nearKind = chance(stream, math, rules.nearMulWeight) ? 'mul' : 'add';
      const nearValue = nearKind === 'mul' ? rules.mulValues[weighted(stream, rules.mulWeights)] : rules.addValues[weighted(stream, rules.addWeights)];
      near = { kind: nearKind, value: nearValue, pulled: false };
    }
    const shielded = held.nitro > 0, pulling = held.magnetLeft > 0;
    let effect: AviaEffect = 'collect';
    if (kind === 'rocket') {
      if (shielded) effect = 'shield';
      else if (held.laser > 0) { effect = 'shot'; held.laser -= 1; }
      else { effect = 'hit'; m100 = half(m100); }
    } else if (kind === 'add' || kind === 'mul') m100 = apply(math, m100, kind, value);
    if (near && pulling) { near.pulled = true; m100 = apply(math, m100, near.kind, near.value); }
    if (shielded) held.nitro -= 1;
    if (pulling) held.magnetLeft -= 1;
    if (kind === 'laser') held.laser += math.laserShots;
    else if (kind === 'nitro') held.nitro = math.nitroEvents;
    else if (kind === 'magnet') { held.magnet = true; held.magnetLeft = math.magnetEvents; }
    else if (kind === 'buoy') held.buoys += 1;
    events.push({ kind, value, effect, near, m100 });
    if (m100 >= math.techMaxM100) return { events, m100, maxed: true };
  }
  return { events, m100, maxed: false };
}

/** Synchronous engine over a stream. Throws NeedMoreBlocks if a block stream runs dry. */
export function flyAvia(math: AviaMath, stream: SeedStream, bet: number, mode: AviaMode): AviaFlight {
  const rules = math.modes[mode];
  const held: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };
  const legs: AviaLeg[] = [];
  let m100 = 100;
  let landed = false;
  for (;;) {
    const [min, max] = legs.length === 0 ? rules.leg : rules.extraLeg;
    const length = min + stream.int(max - min + 1);
    const leg = flyLeg(stream, math, rules, length, held, m100);
    m100 = leg.m100;
    if (leg.maxed) { legs.push({ events: leg.events, end: 'max', m100 }); landed = true; break; }
    const island = chance(stream, math, rules.landWeight);
    if (rules.alwaysLand) { legs.push({ events: leg.events, end: island ? 'island' : 'water', m100 }); landed = true; break; }
    if (island) { legs.push({ events: leg.events, end: 'island', m100 }); landed = true; break; }
    if (held.magnet) {
      held.magnet = false;
      if (chance(stream, math, rules.magnetSaveWeight)) { legs.push({ events: leg.events, end: 'magnet', m100 }); landed = true; break; }
    }
    if (held.buoys > 0 && legs.length + 1 < rules.maxLegs) {
      held.buoys -= 1;
      legs.push({ events: leg.events, end: 'buoy', m100 });
      continue;
    }
    legs.push({ events: leg.events, end: 'sea', m100 });
    break;
  }
  const totalWin = landed ? Math.floor(m100 / 100) * bet + Math.floor(((m100 % 100) * bet) / 100) : 0;
  return {
    game: 'avia', bet, mode, stake: stakeFor(math, bet, mode), mathVersion: math.version, mathHash: math.hash,
    legs, landed, m100, totalWin, maxMultiplier: landed ? m100 / 100 : 0, capped: false, draws: stream.drawn,
  };
}

/** Recompute a flight from a revealed server seed. Generates HMAC blocks as the engine needs them. */
export async function replayAvia(math: AviaMath, serverSeed: string, clientSeed: string, nonce: number, bet: number, mode: AviaMode): Promise<AviaFlight> {
  const blocks: Uint8Array[] = [];
  let want = 8;
  for (let attempt = 0; attempt < 12; attempt++) {
    while (blocks.length < want) blocks.push(await hmacBlock(serverSeed, clientSeed, nonce, blocks.length));
    try {
      return flyAvia(math, blockStream(blocks), bet, mode);
    } catch (error) {
      if (!(error instanceof NeedMoreBlocks)) throw error;
      want *= 2;
    }
  }
  throw new Error('flight needs more randomness than expected');
}

/** Structural equality of two flights (every object, every leg end, the payout). */
export function sameAviaScript(a: AviaFlight, b: AviaFlight): boolean {
  const strip = (flight: AviaFlight) => JSON.stringify({ legs: flight.legs, landed: flight.landed, m100: flight.m100, totalWin: flight.totalWin, stake: flight.stake, mode: flight.mode });
  return strip(a) === strip(b);
}

/** "×3,25" style label for a multiplier in hundredths. */
export function multiplierLabel(m100: number): string {
  return `×${(m100 / 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}`;
}
