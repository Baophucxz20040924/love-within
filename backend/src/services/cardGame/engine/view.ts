import { formationForBoard, type FormationSnapshot } from './formation.js';
import { LEGACY_BALANCE_SET_VERSION } from '../../../config/cardGame/cards.js';
import { RULES } from '../../../config/cardGame/rules.js';
import { legalMoves, poisonStackCount, type LegalMoves } from './engine.js';
import type { CardInstance, MatchState, Minion, Side, SideState, TrapInstance } from './types.js';

type BoardMinion = Omit<Minion, 'poisonEffects' | 'shapeForgeRounds' | 'shapeForgeTargetIid' | 'shapeMarkSourceIid'> & { poisonStacks: number };
interface BattlefieldView {
  hp: number; maxHp: number; mana: number; poisonStacks: number;
  formation: FormationSnapshot; phase: SideState['phase']; formationActionUsed: boolean;
  deckCount: number; board: BoardMinion[]; fatigue: number; turns: number; deckName: string;
}

export interface MatchView {
  id: string;
  setVersion: string;
  balanceVersion: number;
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
  player: BattlefieldView & { hand: CardInstance[]; traps: TrapInstance[] };
  /** The AI's hand, deck order and face-down traps stay hidden: only counts leave the server. */
  ai: BattlefieldView & { handCount: number; trapCount: number };
  legal: LegalMoves;
}

function battlefield(value: SideState): BattlefieldView {
  const board = value.board.map(({ poisonEffects, shapeForgeRounds, shapeForgeTargetIid, shapeMarkSourceIid, ...m }) => ({ ...m, keywords: [...m.keywords], poisonStacks: poisonStackCount(poisonEffects) }));
  return { hp: value.hp, maxHp: value.maxHp, mana: value.mana, poisonStacks: poisonStackCount(value.heroPoisonEffects),
    formation: formationForBoard(value.formation, value.board), phase: value.phase, formationActionUsed: value.formationActionUsed, deckCount: value.deck.length, board,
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
    positions: legal.positions, slots: legal.slots, sellable: legal.sellable,
  };
}

/** Perspective-safe view used by PvP. The caller's hand and trap identities are visible only to that caller. */
export function matchViewForSide(state: MatchState, viewer: Side): MatchView {
  const opponent = otherSide(viewer);
  const self = state[viewer], rival = state[opponent];
  const own = { ...battlefield(self), hand: self.hand.map(c => ({ ...c })), traps: self.traps.map(t => ({ ...t })) };
  const enemy = { ...battlefield(rival), handCount: rival.hand.length, trapCount: rival.traps.length };
  return {
    id: state.id, setVersion: state.setVersion ?? LEGACY_BALANCE_SET_VERSION, balanceVersion: state.balance?.version ?? 0, difficulty: state.difficulty, status: state.status, turn: state.turn,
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
