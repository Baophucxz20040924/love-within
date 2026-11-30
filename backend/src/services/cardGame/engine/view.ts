import { cloneFormation, type FormationSnapshot } from './formation.js';
import { RULES } from '../../../config/cardGame/rules.js';
import { legalMoves, type LegalMoves } from './engine.js';
import type { CardInstance, MatchState, Minion, Side, TrapInstance } from './types.js';

export interface MatchView {
  id: string;
  difficulty: MatchState['difficulty'];
  status: MatchState['status'];
  turn: number;
  whoseTurn: Side;
  first: Side;
  startedAt: string;
  expiresAt: number;
  endedAt: string | null;
  winner: MatchState['winner'];
  endReason: string | null;
  turnsPerSide: number;
  player: { hp: number; maxHp: number; mana: number; formation: FormationSnapshot; phase: 'start' | 'formation' | 'main' | 'end'; formationActionUsed: boolean; deckCount: number; hand: CardInstance[]; board: Minion[]; traps: TrapInstance[]; fatigue: number; turns: number; deckName: string };
  /** The AI's hand, deck order and face-down traps stay hidden: only counts leave the server. */
  ai: { hp: number; maxHp: number; mana: number; formation: FormationSnapshot; phase: 'start' | 'formation' | 'main' | 'end'; formationActionUsed: boolean; deckCount: number; handCount: number; board: Minion[]; trapCount: number; fatigue: number; turns: number; deckName: string };
  legal: LegalMoves;
}

type PublicSide = MatchView['player'];
type HiddenSide = MatchView['ai'];

function sideView(state: MatchState, side: Side): PublicSide {
  const value = state[side];
  return { hp: value.hp, maxHp: value.maxHp, mana: value.mana, formation: cloneFormation(value.formation), phase: value.phase, formationActionUsed: value.formationActionUsed,
    deckCount: value.deck.length, hand: value.hand.map(c => ({ ...c })), board: value.board.map(m => ({ ...m, keywords: [...(m.keywords ?? [])] })), traps: (value.traps ?? []).map(t => ({ ...t })),
    fatigue: value.fatigue, turns: value.turns, deckName: value.deckName };
}

function hiddenSide(state: MatchState, side: Side): HiddenSide {
  const value = state[side];
  return { hp: value.hp, maxHp: value.maxHp, mana: value.mana, formation: cloneFormation(value.formation), phase: value.phase, formationActionUsed: value.formationActionUsed,
    deckCount: value.deck.length, handCount: value.hand.length, board: value.board.map(m => ({ ...m, keywords: [...(m.keywords ?? [])] })), trapCount: (value.traps ?? []).length,
    fatigue: value.fatigue, turns: value.turns, deckName: value.deckName };
}

export function remapTarget(target: string, viewer: Side): string {
  if (viewer === 'player' || !target.startsWith('h:')) return target;
  return target === 'h:player' ? 'h:ai' : target === 'h:ai' ? 'h:player' : target;
}

function remapLegal(state: MatchState, viewer: Side): LegalMoves {
  const legal = legalMoves(state, viewer);
  if (viewer === 'player') return legal;
  return {
    playable: legal.playable,
    targets: Object.fromEntries(Object.entries(legal.targets).map(([index, targets]) => [index, targets.map(target => remapTarget(target, viewer))])),
    attackers: Object.fromEntries(Object.entries(legal.attackers).map(([iid, targets]) => [iid, targets.map(target => remapTarget(target, viewer))])),
    positions: legal.positions, slots: legal.slots, moves: legal.moves, swaps: legal.swaps,
  };
}

/** Perspective-safe view used by PvP. The caller's hand and trap identities are visible only to that caller. */
export function matchViewForSide(state: MatchState, viewer: Side): MatchView {
  const opponent = otherSide(viewer);
  const own = sideView(state, viewer);
  const enemy = hiddenSide(state, opponent);
  return {
    id: state.id, difficulty: state.difficulty, status: state.status, turn: state.turn,
    whoseTurn: state.whoseTurn === viewer ? 'player' : 'ai', first: state.first === viewer ? 'player' : 'ai', startedAt: state.startedAt,
    expiresAt: Date.parse(state.lastActionAt) + RULES.idleTimeoutMs, endedAt: state.endedAt, winner: state.winner === null ? null : state.winner === 'draw' ? 'draw' : state.winner === viewer ? 'player' : 'ai',
    endReason: state.endReason, turnsPerSide: RULES.turnsPerSide, player: own, ai: enemy, legal: remapLegal(state, viewer),
  };
}

function otherSide(side: Side): Side { return side === 'player' ? 'ai' : 'player'; }

/** Hides the AI hand, both deck orders and the identity of the AI's traps. The stored state is the only authority. */
export function matchView(state: MatchState): MatchView {
  return matchViewForSide(state, 'player');
}
