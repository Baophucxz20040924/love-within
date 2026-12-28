import type { SeedStream } from '../rng.js';
import { AVIA_KINDS, type AviaKind, type AviaMathTable, type AviaMode, type AviaModeTable } from './mathV1.js';

/**
 * Aviator Ember 2 engine (plan/EMBER_AVIA.md, Aviamasters 2 rules). One call resolves a whole flight. Pure and
 * deterministic for a seed stream, bet, mode and table; frontend/src/features/cards/aviaEngine.ts mirrors it for seed
 * verification and frontend/tests/cards/avia-engine.cjs pins both sides.
 *
 * The multiplier is kept in hundredths (`m100`, x1.0 = 100) so every step is integer arithmetic.
 *
 * Random draws, in order. Per leg: one draw for its length. Per object: one weighted kind, then for a number or a
 * multiplier one weighted value, then one near-object chance and, when there is one, its kind (number or multiplier)
 * and its weighted value. Per leg end: one landing draw, then (only if it missed and a Magnet is held) one rescue
 * draw. Nothing else consumes randomness, and the draws never depend on the boosters held.
 */

export type { AviaMode } from './mathV1.js';
export type AviaEffect = 'hit' | 'shot' | 'shield' | 'collect';
export type AviaLegEnd = 'island' | 'sea' | 'magnet' | 'buoy' | 'water' | 'max';

export interface AviaNear { kind: 'add' | 'mul'; value: number; pulled: boolean }

export interface AviaEvent {
  kind: AviaKind;
  /** The number added or the multiplier; 0 for rockets and boosters. */
  value: number;
  /** Rockets: `hit` halves, `shot` (Laser) and `shield` (Nitro) do nothing. Everything else is `collect`. */
  effect: AviaEffect;
  /** An object passing just off the flight path. Only a pulling Magnet collects it. */
  near: AviaNear | null;
  /** Multiplier after this object (and its near object), in hundredths. */
  m100: number;
}

export interface AviaLeg {
  events: AviaEvent[];
  /**
   * `island` landed, `water` landed on the sea in Safe Landing, `magnet` pulled onto an island, `buoy` bounced and
   * the next leg follows, `sea` lost, `max` stopped at the technical ceiling and landed.
   */
  end: AviaLegEnd;
  m100: number;
}

export interface AviaFlight {
  game: 'avia';
  bet: number;
  mode: AviaMode;
  stake: number;
  mathVersion: string;
  mathHash: string;
  legs: AviaLeg[];
  landed: boolean;
  /** Final multiplier in hundredths (also when the plane ended in the sea). */
  m100: number;
  totalWin: number;
  /** Paid multiplier (0 in the sea), two decimals. */
  maxMultiplier: number;
  capped: boolean;
  draws: number;
}

export function stakeFor(table: Pick<AviaMathTable, 'modes'>, bet: number, mode: AviaMode): number {
  return bet * table.modes[mode].stakeMultiplier;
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

const chance = (stream: SeedStream, table: AviaMathTable, weight: number): boolean => stream.int(table.chanceDenominator) < weight;
const half = (m100: number): number => Math.max(1, Math.floor(m100 / 2));

interface Held { laser: number; nitro: number; magnetLeft: number; magnet: boolean; buoys: number }

/** Apply a number or a multiplier; returns the new multiplier, clamped at the technical ceiling. */
function apply(table: AviaMathTable, m100: number, kind: 'add' | 'mul', value: number): number {
  const next = kind === 'add' ? m100 + value * 100 : m100 * value;
  return Math.min(next, table.techMaxM100);
}

function flyLeg(stream: SeedStream, table: AviaMathTable, rules: AviaModeTable, length: number, held: Held, start: number): { events: AviaEvent[]; m100: number; maxed: boolean } {
  const events: AviaEvent[] = [];
  let m100 = start;
  for (let index = 0; index < length; index++) {
    const kind = AVIA_KINDS[weighted(stream, rules.kindWeights)];
    let value = 0;
    if (kind === 'add') value = rules.addValues[weighted(stream, rules.addWeights)];
    else if (kind === 'mul') value = rules.mulValues[weighted(stream, rules.mulWeights)];
    let near: AviaNear | null = null;
    if (chance(stream, table, rules.nearWeight)) {
      const nearKind = chance(stream, table, rules.nearMulWeight) ? 'mul' : 'add';
      const nearValue = nearKind === 'mul' ? rules.mulValues[weighted(stream, rules.mulWeights)] : rules.addValues[weighted(stream, rules.addWeights)];
      near = { kind: nearKind, value: nearValue, pulled: false };
    }

    const shielded = held.nitro > 0, pulling = held.magnetLeft > 0;
    let effect: AviaEffect = 'collect';
    if (kind === 'rocket') {
      if (shielded) effect = 'shield';
      else if (held.laser > 0) { effect = 'shot'; held.laser -= 1; }
      else { effect = 'hit'; m100 = half(m100); }
    } else if (kind === 'add' || kind === 'mul') m100 = apply(table, m100, kind, value);
    if (near && pulling) { near.pulled = true; m100 = apply(table, m100, near.kind, near.value); }
    if (shielded) held.nitro -= 1;
    if (pulling) held.magnetLeft -= 1;
    // A booster acts from the next object on.
    if (kind === 'laser') held.laser += table.laserShots;
    else if (kind === 'nitro') held.nitro = table.nitroEvents;
    else if (kind === 'magnet') { held.magnet = true; held.magnetLeft = table.magnetEvents; }
    else if (kind === 'buoy') held.buoys += 1;

    events.push({ kind, value, effect, near, m100 });
    if (m100 >= table.techMaxM100) return { events, m100, maxed: true };
  }
  return { events, m100, maxed: false };
}

export function flyAvia(stream: SeedStream, bet: number, mode: AviaMode, table: AviaMathTable): AviaFlight {
  const rules = table.modes[mode];
  const held: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };
  const legs: AviaLeg[] = [];
  let m100 = 100;
  let landed = false;
  for (;;) {
    const [min, max] = legs.length === 0 ? rules.leg : rules.extraLeg;
    const length = min + stream.int(max - min + 1);
    const leg = flyLeg(stream, table, rules, length, held, m100);
    m100 = leg.m100;
    if (leg.maxed) { legs.push({ events: leg.events, end: 'max', m100 }); landed = true; break; }
    const island = chance(stream, table, rules.landWeight);
    if (rules.alwaysLand) { legs.push({ events: leg.events, end: island ? 'island' : 'water', m100 }); landed = true; break; }
    if (island) { legs.push({ events: leg.events, end: 'island', m100 }); landed = true; break; }
    if (held.magnet) {
      held.magnet = false;
      if (chance(stream, table, rules.magnetSaveWeight)) { legs.push({ events: leg.events, end: 'magnet', m100 }); landed = true; break; }
    }
    if (held.buoys > 0 && legs.length + 1 < rules.maxLegs) {
      held.buoys -= 1;
      legs.push({ events: leg.events, end: 'buoy', m100 });
      continue;
    }
    legs.push({ events: leg.events, end: 'sea', m100 });
    break;
  }
  // Split so bet x m100 never leaves the safe-integer range, even at the technical ceiling.
  const totalWin = landed ? Math.floor(m100 / 100) * bet + Math.floor(((m100 % 100) * bet) / 100) : 0;
  return {
    game: 'avia', bet, mode, stake: stakeFor(table, bet, mode), mathVersion: table.version, mathHash: table.hash,
    legs, landed, m100, totalWin, maxMultiplier: landed ? m100 / 100 : 0, capped: false, draws: stream.drawn,
  };
}
