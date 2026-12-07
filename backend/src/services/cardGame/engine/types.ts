import type { CardBalanceSnapshot, Keyword } from '../../../config/cardGame/cards.js';
import type { FormationSnapshot } from './formation.js';
import type { Difficulty } from '../../../config/cardGame/rules.js';

export type Side = 'player' | 'ai';
export type MatchStatus = 'active' | 'won' | 'lost' | 'draw' | 'conceded' | 'expired';
export type Position = 'attack' | 'defense';

export interface CardInstance { iid: number; cardId: string; level: number }
/** One independently removable set of poison stacks. An effect without a source lasts until its target dies. */
export interface PoisonEffect { stacks: number; sourceIid?: number }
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
  poisonEffects: PoisonEffect[];
  attacksLeft: number;
  attacksUsed: number;
  summonedTurn: number;
  /** Formation slot occupied by this creature; omitted only for legacy v6 states. */
  slotId?: string;
  /** Formation determines position. A creature in defense cannot attack. */
  position: Position;
  /** One manual position change per turn, never on the turn the monster was summoned or after attacking. */
  canSwitch: boolean;
  /** Countdown used by Thợ Đúc Người. */
  shapeForgeRounds?: number;
  shapeForgeTargetIid?: number;
  shapeMarkRounds?: number;
  shapeMarkSourceIid?: number;
}
/** A face-down trap. The opponent only learns its identity when it fires. */
export interface TrapInstance extends CardInstance { setTurn: number }
export interface SideStats { spellsPlayed: number; minionsPlayed: number; damageDealt: number; healed: number; kills: number; drawn: number; tauntsPlayed: number; trapsFired: number }
export interface SideState {
  hp: number;
  maxHp: number;
  /** Unbounded, non-negative mana pool. Mana carries over to the next turn. */
  mana: number;
  heroPoisonEffects: PoisonEffect[];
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
export type LogKind = 'turn' | 'draw' | 'burn' | 'discard' | 'fatigue' | 'play' | 'set' | 'trap' | 'sell' | 'position' | 'attack' | 'cancel' | 'damage' | 'heal' | 'death' | 'summon' | 'transform' | 'buff' | 'grant' | 'silence' | 'swap' | 'freeze' | 'shield' | 'poison' | 'mana' | 'end' | 'info';
export interface LogCardRef { side: Side; cardId: string; iid: number }
export interface LogSource extends LogCardRef {
  via: 'attack' | 'counter' | 'play' | 'enter' | 'death' | 'turnStart' | 'turnEnd' | 'trap';
}
export type LogTarget = { kind: 'hero'; side: Side } | ({ kind: 'minion' } & LogCardRef);
/** Human text is built on the server so the client only highlights the referenced pieces. */
export interface LogEvent {
  t: LogKind;
  text: string;
  source?: LogSource;
  target?: LogTarget;
  side?: Side;
  iids?: number[];
  hero?: Side;
  amount?: number;
  cardId?: string;
  attack?: number;
  health?: number;
  maxHealth?: number;
  level?: number;
  position?: Position;
  slotId?: string;
  keyword?: Keyword;
  keywords?: Keyword[];
  silenced?: boolean;
  stealth?: boolean;
  shield?: boolean;
  cause?: 'poison' | 'timedDamage' | 'copy';
  poisonStacks?: number;
  turnsRemaining?: number;
  shapeMarkRounds?: number;
  removed?: boolean;
}
export interface MatchState {
  id: string;
  /** Rule set the match was built under. Matches from another rule set are dropped on the next read. */
  ruleVersion: number;
  /** Compiled card set and point-in-time overrides used to build this match. */
  setVersion?: string;
  balance?: CardBalanceSnapshot;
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
  timedDamage?: TimedDamage[];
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
export interface TimedDamage {
  source: Side;
  origin?: LogSource;
  owner: Side;
  target: TargetRef;
  amount: number;
  turnsRemaining: number;
}

export class EngineError extends Error {
  readonly code = 'CARD_ILLEGAL_ACTION';
  constructor(message: string) { super(message); this.name = 'EngineError'; }
}
