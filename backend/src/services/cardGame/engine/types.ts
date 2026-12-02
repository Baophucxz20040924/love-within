import type { Keyword } from '../../../config/cardGame/cards.js';
import type { FormationSnapshot } from './formation.js';
import type { Difficulty } from '../../../config/cardGame/rules.js';

export type Side = 'player' | 'ai';
export type MatchStatus = 'active' | 'won' | 'lost' | 'draw' | 'conceded' | 'expired';
export type Position = 'attack' | 'defense';

export interface CardInstance { iid: number; cardId: string; level: number }
export interface Minion extends CardInstance {
  attack: number;
  health: number;
  maxHealth: number;
  /** Live keyword list: starts from the card, changed by grant/silence. */
  keywords: Keyword[];
  silenced: boolean;
  shield: boolean;
  frozen: boolean;
  stealth: boolean;
  attacksLeft: number;
  summonedTurn: number;
  /** Formation slot occupied by this creature; omitted only for legacy v6 states. */
  slotId?: string;
  /** Yu-Gi-Oh battle position. Defense cannot attack and is compared ATK vs health; attack trades and leaks excess damage. */
  position: Position;
  /** One manual position change per turn, never on the turn the monster was summoned or after attacking. */
  canSwitch: boolean;
}
/** A face-down trap. The opponent only learns its identity when it fires. */
export interface TrapInstance extends CardInstance { setTurn: number }
export interface SideStats { spellsPlayed: number; minionsPlayed: number; damageDealt: number; healed: number; kills: number; drawn: number; tauntsPlayed: number; trapsFired: number }
export interface SideState {
  hp: number;
  maxHp: number;
  /** Unbounded, non-negative mana pool. v7 adds mana at turn start and never resets it. */
  mana: number;
  formation: FormationSnapshot;
  formationActionUsed: boolean;
  phase: 'start' | 'formation' | 'main' | 'end';
  deck: CardInstance[];
  hand: CardInstance[];
  board: Minion[];
  traps: TrapInstance[];
  fatigue: number;
  turns: number;
  /** Cards played in the current turn; drives the Combo condition. */
  playedThisTurn: number;
  deckName: string;
  stats: SideStats;
}
export type LogKind = 'turn' | 'draw' | 'burn' | 'discard' | 'fatigue' | 'play' | 'set' | 'trap' | 'sell' | 'position' | 'attack' | 'cancel' | 'damage' | 'heal' | 'death' | 'summon' | 'transform' | 'buff' | 'grant' | 'silence' | 'swap' | 'freeze' | 'shield' | 'mana' | 'end' | 'info';
/** Human text is built on the server so the client only highlights the referenced pieces. */
export interface LogEvent { t: LogKind; text: string; side?: Side; iids?: number[]; hero?: Side; amount?: number; cardId?: string; attack?: number; health?: number; position?: Position; slotId?: string }
export interface MatchState {
  id: string;
  /** Rule set the match was built under. Matches from another rule set are dropped on the next read. */
  ruleVersion: number;
  difficulty: Difficulty;
  status: MatchStatus;
  seed: number;
  rng: number;
  nextIid: number;
  /** Global turn counter, both sides. */
  turn: number;
  whoseTurn: Side;
  first: Side;
  startedAt: string;
  lastActionAt: string;
  endedAt: string | null;
  winner: Side | 'draw' | null;
  endReason: string | null;
  player: SideState;
  ai: SideState;
  log: LogEvent[];
  /**
   * PvP match: log text carries side tokens ({S:player}, {h:ai}, ...) that the PvP service renders per viewer,
   * and draw/set events keep both card identities so the service can show them to their owner only.
   */
  pvp?: boolean;
}
export type Action =
  | { type: 'play'; handIndex: number; targetId?: string; position?: Position; slotId?: string }
  | { type: 'sell'; iid: number }
  | { type: 'attack'; attackerIid: number; targetId: string }
  | { type: 'position'; iid: number }
  | { type: 'endTurn' }
  | { type: 'concede' };
export type TargetRef = { kind: 'minion'; iid: number } | { kind: 'hero'; side: Side };

export class EngineError extends Error {
  readonly code = 'CARD_ILLEGAL_ACTION';
  constructor(message: string) { super(message); this.name = 'EngineError'; }
}
