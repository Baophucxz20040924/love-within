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

/** Hides the AI hand, both deck orders and the identity of the AI's traps. The stored state is the only authority. */
export function matchView(state: MatchState): MatchView {
  return {
    id: state.id, difficulty: state.difficulty, status: state.status, turn: state.turn, whoseTurn: state.whoseTurn, first: state.first,
    startedAt: state.startedAt, expiresAt: Date.parse(state.lastActionAt) + RULES.idleTimeoutMs, endedAt: state.endedAt, winner: state.winner, endReason: state.endReason,
    turnsPerSide: RULES.turnsPerSide,
    player: { hp: state.player.hp, maxHp: state.player.maxHp, mana: state.player.mana, formation: cloneFormation(state.player.formation), phase: state.player.phase, formationActionUsed: state.player.formationActionUsed, deckCount: state.player.deck.length,
      hand: state.player.hand.map(c => ({ ...c })), board: state.player.board.map(m => ({ ...m, keywords: [...(m.keywords ?? [])] })), traps: (state.player.traps ?? []).map(t => ({ ...t })),
      fatigue: state.player.fatigue, turns: state.player.turns, deckName: state.player.deckName },
    ai: { hp: state.ai.hp, maxHp: state.ai.maxHp, mana: state.ai.mana, formation: cloneFormation(state.ai.formation), phase: state.ai.phase, formationActionUsed: state.ai.formationActionUsed, deckCount: state.ai.deck.length, handCount: state.ai.hand.length,
      board: state.ai.board.map(m => ({ ...m, keywords: [...(m.keywords ?? [])] })), trapCount: (state.ai.traps ?? []).length, fatigue: state.ai.fatigue, turns: state.ai.turns, deckName: state.ai.deckName },
    legal: legalMoves(state, 'player'),
  };
}
