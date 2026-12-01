import { cardDef, isChosenTarget, needsChosenTarget, type CardDef, type Condition, type Effect, type Keyword, type Target, type TrapTrigger } from '../../../config/cardGame/cards.js';
import { DEFAULT_FORMATION, cloneFormation, nextFreeSlot, occupiedSlots, slotFor, positionForLane, type FormationSnapshot } from './formation.js';

import { RULES, RULE_VERSION, STAT_SCALE, cardCost, manaThresholdBonus, minionBonus, spellBonus, type Difficulty } from '../../../config/cardGame/rules.js';
import { nextInt, pick, shuffle } from './rng.js';
import { EngineError, type Action, type CardInstance, type LogEvent, type MatchState, type Minion, type Position, type Side, type SideState, type TargetRef, type TrapInstance } from './types.js';

/**
 * Rule set v3 – combat follows Yu-Gi-Oh:
 *  - a monster may attack the enemy hero only while the enemy controls no (visible) monster;
 *  - monsters sit in attack or defense position; defense cannot attack, is compared ATK vs health and never leaks damage;
 *  - attack position trades blows, and the controller of a destroyed monster takes the excess damage (the difference);
 *  - one manual position change per turn, never on the turn the monster was summoned or after it attacked;
 *  - traps are set face-down (cost mana, max 2) and fire once, automatically, during the opponent's turn.
 */
export const other = (side: Side): Side => (side === 'player' ? 'ai' : 'player');
const sideName = (side: Side) => (side === 'player' ? 'Bạn' : 'AI');
const heroName = (side: Side) => (side === 'player' ? 'tướng của bạn' : 'tướng AI');
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const KEYWORD_VI: Record<Keyword, string> = { taunt: 'Chắn', rush: 'Xông', charge: 'Lao', lifesteal: 'Hút máu', shield: 'Khiên', poison: 'Độc', stealth: 'Ẩn thân', windfury: 'Song kích', spellPower: 'Phép mạnh' };
const POSITION_VI: Record<Position, string> = { attack: 'thế công', defense: 'thế thủ' };

export function targetKey(ref: TargetRef): string {
  return ref.kind === 'hero' ? `h:${ref.side}` : `m:${ref.iid}`;
}
export function parseTarget(id: string | undefined): TargetRef | null {
  if (!id) return null;
  if (id === 'h:player' || id === 'h:ai') return { kind: 'hero', side: id.slice(2) as Side };
  const m = /^m:(\d{1,9})$/.exec(id);
  return m ? { kind: 'minion', iid: Number(m[1]) } : null;
}
export function hasKeyword(m: Minion, keyword: Keyword): boolean {
  return m.keywords.includes(keyword);
}
export function minionStats(def: CardDef, level: number): { attack: number; health: number } {
  const bonus = minionBonus(level, def.rarity);
  return { attack: (def.attack ?? 0) + bonus.attack, health: (def.health ?? 1) + bonus.health };
}
function log(state: MatchState, event: LogEvent): void {
  state.log.push(event);
}
function findMinion(state: MatchState, iid: number): { minion: Minion; side: Side } | null {
  for (const side of ['player', 'ai'] as Side[]) {
    const minion = state[side].board.find(m => m.iid === iid);
    if (minion) return { minion, side };
  }
  return null;
}
const attacksPerTurn = (m: Minion) => (hasKeyword(m, 'windfury') ? 2 : 1);
const onBoard = (state: MatchState, m: Minion) => state.player.board.includes(m) || state.ai.board.includes(m);

// ---------------------------------------------------------------------------------------------- setup

export interface DeckInput { deckName: string; cards: { cardId: string; level: number }[]; formation?: FormationSnapshot }
function newSide(state: MatchState, input: DeckInput): SideState {
  const deck = input.cards.map(card => ({ iid: state.nextIid++, cardId: card.cardId, level: card.level }));
  shuffle(state, deck);
  return { hp: RULES.heroHp, maxHp: RULES.heroHp, mana: 0, formation: cloneFormation(input.formation ?? DEFAULT_FORMATION), formationActionUsed: false, phase: 'start', deck, hand: [], board: [], traps: [], fatigue: 0, turns: 0, playedThisTurn: 0, deckName: input.deckName,
    stats: { spellsPlayed: 0, minionsPlayed: 0, damageDealt: 0, healed: 0, kills: 0, drawn: 0, tauntsPlayed: 0, trapsFired: 0 } };
}
export function createMatch(input: { id: string; difficulty: Difficulty; seed: number; now: string; player: DeckInput; ai: DeckInput }): MatchState {
  const state = {
    id: input.id, ruleVersion: RULE_VERSION, difficulty: input.difficulty, status: 'active', seed: input.seed, rng: input.seed >>> 0, nextIid: 1, turn: 0,
    whoseTurn: 'player', first: 'player', startedAt: input.now, lastActionAt: input.now, endedAt: null, winner: null, endReason: null, log: [],
  } as unknown as MatchState;
  state.player = newSide(state, input.player);
  state.ai = newSide(state, input.ai);
  state.first = nextInt(state, 2) === 0 ? 'player' : 'ai';
  state.whoseTurn = state.first;
  const second = other(state.first);
  for (let i = 0; i < RULES.openingHand; i++) { drawCard(state, state.first, true); drawCard(state, second, true); }
  for (let i = 0; i < RULES.secondPlayerBonusCards; i++) drawCard(state, second, true);
  log(state, { t: 'info', text: `${state.first === 'player' ? 'Bạn' : 'AI'} đi trước. ${sideName(second)} được thêm 1 lá.` });
  startTurn(state);
  return state;
}

// ---------------------------------------------------------------------------------------------- turn flow

function drawCard(state: MatchState, side: Side, silent = false): void {
  const s = state[side];
  const card = s.deck.pop();
  if (!card) {
    s.fatigue += 1;
    const loss = s.fatigue * STAT_SCALE;
    s.hp -= loss;
    if (!silent) log(state, { t: 'fatigue', side, hero: side, amount: loss, text: `${sideName(side)} hết bài: mất ${loss} máu vì kiệt sức.` });
    return;
  }
  if (s.hand.length >= RULES.handMax) {
    if (!silent) log(state, { t: 'burn', side, cardId: card.cardId, text: `Tay ${sideName(side).toLowerCase()} đầy: ${cardDef(card.cardId).name} bị đốt.` });
    return;
  }
  s.hand.push(card);
  if (!silent) s.stats.drawn += 1;
  if (!silent) log(state, { t: 'draw', side, ...(side === 'player' ? { cardId: card.cardId } : {}), text: side === 'player' ? `Bạn rút ${cardDef(card.cardId).name}.` : 'AI rút 1 lá.' });
}
function discardCard(state: MatchState, side: Side): void {
  const s = state[side];
  if (!s.hand.length) return;
  const index = nextInt(state, s.hand.length);
  const [card] = s.hand.splice(index, 1);
  if (card) log(state, { t: 'discard', side, cardId: card.cardId, text: `${sideName(side)} bỏ ${cardDef(card.cardId).name}.` });
}
function startTurn(state: MatchState): void {
  const side = state.whoseTurn, s = state[side];
  state.turn += 1;
  s.turns += 1;
  s.playedThisTurn = 0;
  s.phase = 'formation';
  s.formationActionUsed = false;
  const preTurnMana = s.mana;
  const bonus = manaThresholdBonus(preTurnMana);
  s.mana += RULES.manaPerTurn + bonus;
  for (const m of s.board) { m.attacksLeft = m.frozen ? 0 : attacksPerTurn(m); m.canSwitch = !m.frozen; }
  log(state, { t: 'mana', side, amount: RULES.manaPerTurn + bonus, text: `Lượt ${s.turns} của ${sideName(side).toLowerCase()}: +${RULES.manaPerTurn} mana${bonus ? ` +${bonus} bonus vì đang giữ ${preTurnMana} mana` : ''}. Còn ${s.mana} mana.` });
  log(state, { t: 'turn', side, amount: s.mana, text: `Lượt ${s.turns} của ${sideName(side).toLowerCase()} · ${s.mana} mana.` });
  for (let i = 0; i < RULES.drawPerTurn; i++) drawCard(state, side);
  checkEnd(state);
}
function endTurn(state: MatchState): void {
  const side = state.whoseTurn;
  state[side].phase = 'end';
  // End-of-turn triggers resolve in board order on a snapshot: a minion summoned by a trigger does not trigger this turn.
  for (const m of [...state[side].board]) {
    if (m.health <= 0 || m.silenced || !state[side].board.includes(m)) continue;
    const def = cardDef(m.cardId);
    if (def.onTurnEnd?.length) runEffects(state, side, def.onTurnEnd, { self: m, chosen: null, trigger: null, bonus: 0, spellDamage: 0, combo: state[side].playedThisTurn > 0 });
  }
  resolveDeaths(state);
  checkEnd(state);
  if (state.status !== 'active') return;
  for (const m of state[side].board) m.frozen = false;
  state.whoseTurn = other(side);
  if (state.player.turns >= RULES.turnsPerSide && state.ai.turns >= RULES.turnsPerSide) {
    const winner = state.player.hp === state.ai.hp ? 'draw' : state.player.hp > state.ai.hp ? 'player' : 'ai';
    finish(state, winner, 'turnLimit');
    return;
  }
  startTurn(state);
}
function finish(state: MatchState, winner: Side | 'draw', reason: string): void {
  if (state.status !== 'active') return;
  state.winner = winner;
  state.endReason = reason;
  state.status = reason === 'concede' ? 'conceded' : winner === 'draw' ? 'draw' : winner === 'player' ? 'won' : 'lost';
  const text = reason === 'concede' ? 'Bạn đã bỏ cuộc.' : reason === 'turnLimit'
    ? (winner === 'draw' ? 'Hết 30 lượt, hai bên bằng máu: hòa.' : `Hết 30 lượt. ${winner === 'player' ? 'Bạn' : 'AI'} còn nhiều máu hơn và thắng.`)
    : winner === 'draw' ? 'Hai tướng cùng gục: hòa.' : winner === 'player' ? 'Tướng AI đã gục. Bạn thắng!' : 'Tướng của bạn đã gục. Bạn thua.';
  log(state, { t: 'end', text });
}
function checkEnd(state: MatchState): void {
  if (state.status !== 'active') return;
  const p = state.player.hp <= 0, a = state.ai.hp <= 0;
  if (p && a) finish(state, 'draw', 'hp');
  else if (p) finish(state, 'ai', 'hp');
  else if (a) finish(state, 'player', 'hp');
}

// ---------------------------------------------------------------------------------------------- targeting

function chosenKind(def: CardDef): Target | null {
  const target = (def.effects ?? []).flatMap(e => ('target' in e ? [e.target] : [])).find(isChosenTarget);
  return target ?? null;
}
function passesFilter(def: CardDef, m: Minion): boolean {
  const f = def.targetFilter;
  if (!f) return true;
  if (f.minAttack !== undefined && m.attack < f.minAttack) return false;
  if (f.maxAttack !== undefined && m.attack > f.maxAttack) return false;
  if (f.damaged && m.health >= m.maxHealth) return false;
  return true;
}
/** Legal choices for a card's chosen-target effect. Enemy stealth minions cannot be chosen; filters narrow further. */
export function chosenOptions(state: MatchState, side: Side, def: CardDef): TargetRef[] {
  const kind = chosenKind(def);
  if (!kind) return [];
  const own = state[side].board.filter(m => passesFilter(def, m)).map(m => ({ kind: 'minion', iid: m.iid }) as TargetRef);
  const enemy = state[other(side)].board.filter(m => !m.stealth && passesFilter(def, m)).map(m => ({ kind: 'minion', iid: m.iid }) as TargetRef);
  const heroes: TargetRef[] = def.targetFilter ? [] : [{ kind: 'hero', side }, { kind: 'hero', side: other(side) }];
  switch (kind) {
    case 'chosenFriendlyMinion': return own;
    case 'chosenEnemyMinion': return enemy;
    case 'chosenMinion': return [...own, ...enemy];
    case 'chosenAny': return [...own, ...enemy, ...heroes];
    default: return [];
  }
}
/** Frontline is the first combat layer. Taunt breaks ties within that layer. */
export function attackOptions(state: MatchState, side: Side, attacker: Minion): TargetRef[] {
  const enemy = state[other(side)];
  const visible = enemy.board.filter(m => !m.stealth);
  const front = visible.filter(m => m.slotId && slotFor(enemy.formation, m.slotId)?.lane === 'frontline');
  if (front.length) {
    const taunts = front.filter(m => hasKeyword(m, 'taunt'));
    const targets = taunts.length ? taunts : front;
    return targets.map(m => ({ kind: 'minion', iid: m.iid }));
  }
  const taunts = visible.filter(m => hasKeyword(m, 'taunt'));
  if (taunts.length) return taunts.map(m => ({ kind: 'minion', iid: m.iid }));
  const rushOnly = attacker.summonedTurn === state.turn && hasKeyword(attacker, 'rush') && !hasKeyword(attacker, 'charge');
  const targets: TargetRef[] = visible.map(m => ({ kind: 'minion', iid: m.iid }));
  if (!rushOnly) targets.push({ kind: 'hero', side: other(side) });
  return targets;
}

export function canAttack(m: Minion): boolean {
  return m.position === 'attack' && m.attacksLeft > 0 && !m.frozen && m.attack > 0;
}
export function canSwitchPosition(m: Minion): boolean {
  return m.canSwitch && !m.frozen;
}
export interface LegalMoves { playable: number[]; targets: Record<number, string[]>; attackers: Record<number, string[]>; positions: number[]; slots: string[]; moves: { iid: number; slotId: string }[]; swaps: { firstIid: number; secondIid: number }[] }
export function legalMoves(state: MatchState, side: Side): LegalMoves {
  const moves: LegalMoves = { playable: [], targets: {}, attackers: {}, positions: [], slots: [], moves: [], swaps: [] };
  if (state.status !== 'active' || state.whoseTurn !== side) return moves;
  const s = state[side];
  moves.slots = s.formation.slots.filter(slot => !occupiedSlots(s.board).has(slot.id)).map(slot => slot.id);
  if (s.phase === 'formation' && !s.formationActionUsed) {
    const movable = s.board.filter(m => !m.frozen && m.summonedTurn !== state.turn);
    for (const m of movable) for (const slotId of moves.slots) moves.moves.push({ iid: m.iid, slotId });
    for (let i = 0; i < movable.length; i++) for (let j = i + 1; j < movable.length; j++) moves.swaps.push({ firstIid: movable[i]!.iid, secondIid: movable[j]!.iid });
  }
  s.hand.forEach((card, index) => {
    const def = cardDef(card.cardId);
    if (cardCost(def, card.level) > s.mana) return;
    if (def.type === 'minion' && (s.board.length >= RULES.boardMax || occupiedSlots(s.board).size >= s.formation.slots.length)) return;
    if (def.type === 'trap' && s.traps.length >= RULES.trapMax) return;
    if (needsChosenTarget(def)) {
      const options = chosenOptions(state, side, def);
      if (def.type === 'spell' && !options.length) return;
      if (options.length) moves.targets[index] = options.map(targetKey);
    }
    moves.playable.push(index);
  });
  for (const m of s.board) {
    // Lane changes use move/swap rather than independent position changes.
    if (!canAttack(m)) continue;
    const options = attackOptions(state, side, m);
    if (options.length) moves.attackers[m.iid] = options.map(targetKey);
  }
  return moves;
}

// ---------------------------------------------------------------------------------------------- damage and effects

interface DamageOptions { attacker?: Minion }
/** Returns the damage that landed (0 when a shield absorbed it). */
function dealDamage(state: MatchState, source: Side, target: TargetRef, amount: number, opts: DamageOptions = {}): number {
  if (amount <= 0) return 0;
  let dealt = 0;
  if (target.kind === 'hero') {
    const hero = state[target.side];
    hero.hp -= amount;
    dealt = amount;
    log(state, { t: 'damage', hero: target.side, amount, text: `${cap(heroName(target.side))} nhận ${amount} sát thương.` });
    if (target.side !== source) state[source].stats.damageDealt += amount;
  } else {
    const found = findMinion(state, target.iid);
    if (!found) return 0;
    const { minion, side } = found;
    const name = cardDef(minion.cardId).name;
    if (minion.shield) {
      minion.shield = false;
      log(state, { t: 'shield', iids: [minion.iid], text: `Khiên của ${name} chặn toàn bộ sát thương.` });
      return 0;
    }
    minion.health -= amount;
    dealt = amount;
    log(state, { t: 'damage', iids: [minion.iid], amount, text: `${name} nhận ${amount} sát thương.` });
    if (side !== source) state[source].stats.damageDealt += amount;
    if (opts.attacker && hasKeyword(opts.attacker, 'poison') && minion.health > 0) {
      minion.health = 0;
      log(state, { t: 'info', iids: [minion.iid], text: `Độc giết ${name}.` });
    }
  }
  if (opts.attacker && hasKeyword(opts.attacker, 'lifesteal') && dealt > 0) healHero(state, source, dealt, 'Hút máu');
  return dealt;
}
function healHero(state: MatchState, side: Side, amount: number, why?: string): void {
  const s = state[side];
  const healed = Math.max(0, Math.min(amount, s.maxHp - s.hp));
  if (healed <= 0) return;
  s.hp += healed;
  s.stats.healed += healed;
  log(state, { t: 'heal', hero: side, amount: healed, text: `${why ? `${why}: ` : ''}${heroName(side)} hồi ${healed} máu.` });
}
function healMinion(state: MatchState, owner: Side, m: Minion, amount: number): void {
  const healed = Math.max(0, Math.min(amount, m.maxHealth - m.health));
  if (healed <= 0) return;
  m.health += healed;
  state[owner].stats.healed += healed;
  log(state, { t: 'heal', iids: [m.iid], amount: healed, text: `${cardDef(m.cardId).name} hồi ${healed} máu.` });
}
function makeMinion(state: MatchState, card: CardInstance, position: Position = 'attack'): Minion {
  const def = cardDef(card.cardId);
  const stats = minionStats(def, card.level);
  const keywords = [...(def.keywords ?? [])];
  const ready = keywords.includes('rush') || keywords.includes('charge');
  return { iid: card.iid, cardId: card.cardId, level: card.level, attack: stats.attack, health: stats.health, maxHealth: stats.health, keywords, silenced: false,
    shield: keywords.includes('shield'), frozen: false, stealth: keywords.includes('stealth'),
    attacksLeft: ready ? (keywords.includes('windfury') ? 2 : 1) : 0, summonedTurn: state.turn, position, canSwitch: false };
}
function placeMinion(state: MatchState, side: Side, minion: Minion, text: string): Minion | null {
  const s = state[side];
  const slot = minion.slotId ? slotFor(s.formation, minion.slotId) : (nextFreeSlot(s.formation, occupiedSlots(s.board), 'backline') ?? nextFreeSlot(s.formation, occupiedSlots(s.board)));
  if (!slot) return null;
  minion.slotId = slot.id;
  minion.position = positionForLane(slot.lane);
  s.board.push(minion);
  log(state, { t: 'summon', side, iids: [minion.iid], cardId: minion.cardId, attack: minion.attack, health: minion.health, position: minion.position, slotId: minion.slotId, text });
  return minion;
}
function summon(state: MatchState, side: Side, cardId: string, level: number): Minion | null {
  if (state[side].board.length >= RULES.boardMax) return null;
  const minion = makeMinion(state, { iid: state.nextIid++, cardId, level });
  return placeMinion(state, side, minion, `${sideName(side)} triệu hồi ${cardDef(cardId).name} ${minion.attack}/${minion.health}.`);
}
interface EffectContext { self?: Minion; chosen: TargetRef | null; trigger: TargetRef | null; /** Level bonus: every number of a spell. */ bonus: number; /** Spell power: damage only. */ spellDamage: number; combo: boolean }
function conditionMet(state: MatchState, side: Side, condition: Condition | undefined, ctx: EffectContext): boolean {
  if (!condition) return true;
  switch (condition) {
    case 'combo': return ctx.combo;
    case 'heroBelowHalf': return state[side].hp <= Math.floor(state[side].maxHp / 2);
    case 'enemyBoardEmpty': return state[other(side)].board.length === 0;
    case 'friendlyTaunt': return state[side].board.some(m => m.iid !== ctx.self?.iid && hasKeyword(m, 'taunt'));
    case 'enemyHas3': return state[other(side)].board.length >= 3;
    case 'handEmpty': return state[side].hand.length === 0;
    default: return false;
  }
}
function resolveTargets(state: MatchState, side: Side, target: Target, ctx: EffectContext): TargetRef[] {
  const refs = (minions: Minion[]) => minions.map(m => ({ kind: 'minion', iid: m.iid }) as TargetRef);
  switch (target) {
    case 'self': return ctx.self ? refs([ctx.self]) : [];
    case 'enemyHero': return [{ kind: 'hero', side: other(side) }];
    case 'friendlyHero': return [{ kind: 'hero', side }];
    case 'chosenMinion': case 'chosenEnemyMinion': case 'chosenFriendlyMinion': case 'chosenAny': return ctx.chosen ? [ctx.chosen] : [];
    case 'trigger': return ctx.trigger && (ctx.trigger.kind === 'hero' || findMinion(state, ctx.trigger.iid)) ? [ctx.trigger] : [];
    case 'randomEnemyMinion': { const m = pick(state, state[other(side)].board.filter(x => x.health > 0)); return m ? refs([m]) : []; }
    case 'randomFriendlyOther': { const m = pick(state, state[side].board.filter(x => x.health > 0 && x.iid !== ctx.self?.iid)); return m ? refs([m]) : []; }
    case 'allEnemyMinions': return refs([...state[other(side)].board]);
    case 'allFriendlyMinions': return refs([...state[side].board]);
    case 'allFriendlyOthers': return refs(state[side].board.filter(m => m.iid !== ctx.self?.iid));
    case 'allMinions': return refs([...state.player.board, ...state.ai.board]);
    default: return [];
  }
}
function grantKeyword(state: MatchState, m: Minion, keyword: Keyword): void {
  if (!m.keywords.includes(keyword)) m.keywords.push(keyword);
  if (keyword === 'shield') m.shield = true;
  if (keyword === 'stealth') m.stealth = true;
  if (keyword === 'windfury' && m.attacksLeft === 1) m.attacksLeft = 2;
  if ((keyword === 'rush' || keyword === 'charge') && m.attacksLeft === 0 && m.summonedTurn === state.turn && !m.frozen) m.attacksLeft = 1;
  log(state, { t: 'grant', iids: [m.iid], text: `${cardDef(m.cardId).name} được ${KEYWORD_VI[keyword]}.` });
}
function silenceMinion(state: MatchState, m: Minion): void {
  m.keywords = [];
  m.silenced = true;
  m.shield = false;
  m.stealth = false;
  m.attacksLeft = Math.min(m.attacksLeft, 1);
  log(state, { t: 'silence', iids: [m.iid], text: `${cardDef(m.cardId).name} mất hết từ khóa và hiệu ứng.` });
}
function runEffects(state: MatchState, side: Side, effects: Effect[] | undefined, ctx: EffectContext): void {
  for (const effect of effects ?? []) {
    if (!conditionMet(state, side, effect.if, ctx)) continue;
    switch (effect.k) {
      case 'damage':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) dealDamage(state, side, ref, effect.n + ctx.bonus + ctx.spellDamage);
        break;
      case 'randomDamage': {
        // Total damage lands in bolts of STAT_SCALE (the last bolt carries any remainder) on random living enemies.
        const total = effect.n + ctx.bonus + ctx.spellDamage;
        const bolts = Math.max(1, Math.floor(total / STAT_SCALE));
        for (let i = 0; i < bolts; i++) {
          const enemy = other(side);
          const candidates: TargetRef[] = [{ kind: 'hero', side: enemy }, ...state[enemy].board.filter(m => m.health > 0).map(m => ({ kind: 'minion', iid: m.iid }) as TargetRef)];
          const ref = pick(state, candidates);
          const amount = i === bolts - 1 ? total - STAT_SCALE * (bolts - 1) : STAT_SCALE;
          if (ref) dealDamage(state, side, ref, amount);
        }
        break;
      }
      case 'heal':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind === 'hero') healHero(state, ref.side, effect.n + ctx.bonus);
          else { const found = findMinion(state, ref.iid); if (found) healMinion(state, found.side, found.minion, effect.n + ctx.bonus); }
        }
        break;
      case 'draw':
        for (let i = 0; i < effect.n; i++) drawCard(state, side);
        break;
      case 'discard':
        for (let i = 0; i < effect.n; i++) discardCard(state, effect.side === 'self' ? side : other(side));
        break;
      case 'buff':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found) continue;
          // The level bonus grows every non-zero number in size: +20 becomes +24, a -18 debuff becomes -22.
          const grow = (n: number) => (n > 0 ? n + ctx.bonus : n < 0 ? n - ctx.bonus : 0);
          const attack = grow(effect.attack), health = grow(effect.health);
          found.minion.attack = Math.max(0, found.minion.attack + attack); found.minion.health += health; found.minion.maxHealth += health;
          const sign = (n: number) => (n < 0 ? `${n}` : `+${n}`);
          log(state, { t: 'buff', iids: [found.minion.iid], attack, health, text: `${cardDef(found.minion.cardId).name} được ${sign(attack)}/${sign(health)}.` });
        }
        break;
      case 'grant':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (found) grantKeyword(state, found.minion, effect.keyword);
        }
        break;
      case 'silence':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (found) silenceMinion(state, found.minion);
        }
        break;
      case 'summon':
        for (let i = 0; i < effect.count; i++) summon(state, side, effect.cardId, 0);
        break;
      case 'summonCopy':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found || state[side].board.length >= RULES.boardMax) continue;
          const t = found.minion;
          const ready = t.keywords.includes('rush') || t.keywords.includes('charge');
          const copy: Minion = { iid: state.nextIid++, cardId: t.cardId, level: t.level, attack: t.attack, health: t.health, maxHealth: t.maxHealth, keywords: [...t.keywords], silenced: t.silenced,
            shield: t.shield, frozen: false, stealth: t.stealth, attacksLeft: ready ? (t.keywords.includes('windfury') ? 2 : 1) : 0, summonedTurn: state.turn, position: 'attack', canSwitch: false };
          placeMinion(state, side, copy, `${sideName(side)} tạo bản sao ${cardDef(t.cardId).name} ${copy.attack}/${copy.health}.`);
        }
        break;
      case 'transform':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found) continue;
          const board = state[found.side].board, index = board.indexOf(found.minion);
          const replacement = makeMinion(state, { iid: state.nextIid++, cardId: effect.cardId, level: 0 }, found.minion.position);
          replacement.attacksLeft = 0;
          replacement.slotId = found.minion.slotId;
          board[index] = replacement;
          log(state, { t: 'transform', side: found.side, iids: [found.minion.iid, replacement.iid], cardId: effect.cardId, attack: replacement.attack, health: replacement.health, position: replacement.position, slotId: replacement.slotId,
            text: `${cardDef(found.minion.cardId).name} biến thành ${cardDef(effect.cardId).name} ${replacement.attack}/${replacement.health}.` });
        }
        break;
      case 'swapStats':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found) continue;
          const m = found.minion, attack = m.health;
          m.health = m.attack; m.maxHealth = Math.max(m.attack, 1); m.attack = attack;
          log(state, { t: 'swap', iids: [m.iid], attack: m.attack, health: m.health, text: `${cardDef(m.cardId).name} đổi công và máu: ${m.attack}/${m.health}.` });
        }
        break;
      case 'destroy':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (found) { found.minion.health = 0; log(state, { t: 'info', iids: [found.minion.iid], text: `${cardDef(found.minion.cardId).name} bị tiêu diệt.` }); }
        }
        break;
      case 'freeze':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (found) { found.minion.frozen = true; found.minion.attacksLeft = 0; found.minion.canSwitch = false; log(state, { t: 'freeze', iids: [found.minion.iid], text: `${cardDef(found.minion.cardId).name} bị đóng băng.` }); }
        }
        break;
      case 'shield':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (found && !found.minion.shield) { found.minion.shield = true; log(state, { t: 'shield', iids: [found.minion.iid], text: `${cardDef(found.minion.cardId).name} nhận Khiên.` }); }
        }
        break;
      case 'gainMana': {
        const s = state[side];
        s.mana += effect.n;
        log(state, { t: 'mana', side, amount: effect.n, text: `${sideName(side)} được +${effect.n} mana trong lượt này.` });
        break;
      }
      default: break;
    }
  }
}
function resolveDeaths(state: MatchState): void {
  for (let round = 0; round < 10; round++) {
    const dead: { minion: Minion; side: Side }[] = [];
    for (const side of ['player', 'ai'] as Side[]) {
      for (const minion of state[side].board) if (minion.health <= 0) dead.push({ minion, side });
    }
    if (!dead.length) return;
    for (const { minion, side } of dead) {
      state[side].board = state[side].board.filter(m => m.iid !== minion.iid);
      state[other(side)].stats.kills += 1;
      log(state, { t: 'death', side, iids: [minion.iid], cardId: minion.cardId, text: `${cardDef(minion.cardId).name} ${side === 'player' ? 'của bạn' : 'của AI'} đã chết.` });
    }
    for (const { minion, side } of dead) {
      if (minion.silenced) continue;
      runEffects(state, side, cardDef(minion.cardId).onDeath, { chosen: null, trigger: null, bonus: 0, spellDamage: 0, combo: state[side].playedThisTurn > 0 });
    }
    // Revenge traps belong to the victim and only fire during the opponent's turn.
    for (const { minion, side } of dead) {
      if (state.whoseTurn !== side) fireTrap(state, side, 'allyDestroyed', { kind: 'minion', iid: minion.iid });
    }
  }
}

// ---------------------------------------------------------------------------------------------- traps

/** Fires the oldest face-down trap of `owner` matching `trigger`; returns whether one fired. */
function fireTrap(state: MatchState, owner: Side, trigger: TrapTrigger, triggerRef: TargetRef | null): boolean {
  if (state.status !== 'active') return false;
  const s = state[owner];
  const triggerMinion = triggerRef?.kind === 'minion' ? findMinion(state, triggerRef.iid)?.minion ?? null : null;
  const index = s.traps.findIndex(t => {
    const def = cardDef(t.cardId);
    if (def.trigger !== trigger) return false;
    if (def.targetFilter) return triggerMinion !== null && passesFilter(def, triggerMinion);
    return true;
  });
  if (index < 0) return false;
  const [trapCard] = s.traps.splice(index, 1);
  if (!trapCard) return false;
  const def = cardDef(trapCard.cardId);
  s.stats.trapsFired += 1;
  log(state, { t: 'trap', side: owner, cardId: def.id, ...(triggerRef?.kind === 'minion' ? { iids: [triggerRef.iid] } : {}), text: `${sideName(owner)} lật bẫy ${def.name}!` });
  runEffects(state, owner, def.effects, { chosen: null, trigger: triggerRef, bonus: spellBonus(trapCard.level, def.rarity), spellDamage: 0, combo: false });
  resolveDeaths(state);
  checkEnd(state);
  return true;
}

// ---------------------------------------------------------------------------------------------- actions

function playCard(state: MatchState, side: Side, handIndex: number, targetId?: string, position: Position = 'attack', slotId?: string): void {
  const s = state[side];
  const card = s.hand[handIndex];
  if (!card) throw new EngineError('Lá bài không còn trên tay.');
  const def = cardDef(card.cardId);
  const cost = cardCost(def, card.level);
  if (cost > s.mana) throw new EngineError(`Không đủ mana: cần ${cost}, còn ${s.mana}.`);
  if (def.type === 'minion' && (s.board.length >= RULES.boardMax || occupiedSlots(s.board).size >= s.formation.slots.length)) throw new EngineError('Sân đã đầy hoặc các ô đội hình đã đầy.');
  if (def.type === 'trap' && s.traps.length >= RULES.trapMax) throw new EngineError(`Chỉ úp tối đa ${RULES.trapMax} lá bẫy.`);
  let chosen: TargetRef | null = null;
  if (needsChosenTarget(def)) {
    const options = chosenOptions(state, side, def);
    if (options.length) {
      const ref = parseTarget(targetId);
      if (!ref || !options.some(o => targetKey(o) === targetKey(ref))) throw new EngineError(def.type === 'spell' ? 'Hãy chọn một mục tiêu hợp lệ.' : 'Mục tiêu không hợp lệ.');
      chosen = ref;
    } else if (def.type === 'spell') throw new EngineError('Không có mục tiêu hợp lệ cho lá này.');
  }
  const occupied = occupiedSlots(s.board);
  const chosenSlot = def.type === 'minion'
    ? (slotId ? slotFor(s.formation, slotId) : nextFreeSlot(s.formation, occupied, position === 'defense' ? 'frontline' : 'backline') ?? nextFreeSlot(s.formation, occupied))
    : undefined;
  if (def.type === 'minion' && (!chosenSlot || occupied.has(chosenSlot.id))) throw new EngineError('Chọn một ô trống hợp lệ trong đội hình.');
  s.phase = 'main';
  const combo = s.playedThisTurn > 0;
  s.mana -= cost;
  s.hand.splice(handIndex, 1);
  if (def.type === 'trap') {
    const trap: TrapInstance = { iid: card.iid, cardId: card.cardId, level: card.level, setTurn: state.turn };
    s.traps.push(trap);
    // The opponent must not learn which trap was set: only the owner's own log names it.
    log(state, { t: 'set', side, iids: [trap.iid], ...(side === 'player' ? { cardId: card.cardId } : {}), text: side === 'player' ? `Bạn úp bẫy ${def.name}.` : 'AI úp một lá bẫy.' });
    s.playedThisTurn += 1;
    return;
  }
  log(state, { t: 'play', side, cardId: card.cardId, text: `${sideName(side)} chơi ${def.name}${chosen ? ` lên ${describeTarget(state, chosen)}` : ''}${def.type === 'minion' && position === 'defense' ? ' ở thế thủ' : ''}.` });
  if (def.type === 'minion') {
    const minion = makeMinion(state, card, positionForLane(chosenSlot!.lane));
    minion.slotId = chosenSlot!.id;
    s.board.push(minion);
    s.stats.minionsPlayed += 1;
    if (minion.keywords.includes('taunt')) s.stats.tauntsPlayed += 1;
    log(state, { t: 'summon', side, iids: [minion.iid], cardId: card.cardId, attack: minion.attack, health: minion.health, position: minion.position, slotId: minion.slotId, text: `${def.name} ${minion.attack}/${minion.health} vào sân ${side === 'player' ? 'của bạn' : 'AI'} (${POSITION_VI[position]}).` });
    runEffects(state, side, def.effects, { self: minion, chosen, trigger: null, bonus: 0, spellDamage: 0, combo });
    s.playedThisTurn += 1;
    resolveDeaths(state);
    if (state.status === 'active' && onBoard(state, minion)) fireTrap(state, other(side), 'enemySummon', { kind: 'minion', iid: minion.iid });
  } else {
    s.stats.spellsPlayed += 1;
    const spellDamage = s.board.filter(m => hasKeyword(m, 'spellPower')).length * STAT_SCALE;
    runEffects(state, side, def.effects, { chosen, trigger: null, bonus: spellBonus(card.level, def.rarity), spellDamage, combo });
    s.playedThisTurn += 1;
    resolveDeaths(state);
    if (state.status === 'active') fireTrap(state, other(side), 'enemySpell', null);
  }
  resolveDeaths(state);
  checkEnd(state);
}
function describeTarget(state: MatchState, ref: TargetRef): string {
  if (ref.kind === 'hero') return heroName(ref.side);
  const found = findMinion(state, ref.iid);
  return found ? cardDef(found.minion.cardId).name : 'mục tiêu';
}
function formationAction(state: MatchState, side: Side, action: Extract<Action, { type: 'move' | 'swap' }>): void {
  const s = state[side];
  if (s.phase !== 'formation' || s.formationActionUsed) throw new EngineError('Chỉ điều chỉnh đội hình một lần trước khi chơi bài hoặc tấn công.');
  const get = (iid: number) => {
    const m = s.board.find(x => x.iid === iid);
    if (!m || m.frozen || m.summonedTurn === state.turn) throw new EngineError('Sinh vật không thể di chuyển lúc này.');
    return m;
  };
  if (action.type === 'move') {
    const m = get(action.iid), slot = slotFor(s.formation, action.slotId);
    if (!slot || occupiedSlots(s.board).has(slot.id)) throw new EngineError('Ô đích phải là ô trống trong đội hình.');
    m.slotId = slot.id; m.position = positionForLane(slot.lane);
    log(state, { t: 'position', side, iids: [m.iid], slotId: m.slotId, position: m.position, text: `${cardDef(m.cardId).name} chuyển sang ${slot.lane === 'frontline' ? 'hàng trước' : 'hàng sau'}.` });
  } else {
    const a = get(action.firstIid), b = get(action.secondIid);
    if (a === b || !a.slotId || !b.slotId) throw new EngineError('Chọn hai sinh vật khác nhau để đổi chỗ.');
    [a.slotId, b.slotId] = [b.slotId, a.slotId];
    for (const m of [a, b]) {
      m.position = positionForLane(slotFor(s.formation, m.slotId!)!.lane);
      log(state, { t: 'position', side, iids: [m.iid], slotId: m.slotId, position: m.position, text: `${cardDef(m.cardId).name} đổi chỗ trong đội hình.` });
    }
  }
  s.formationActionUsed = true;
}
function attack(state: MatchState, side: Side, attackerIid: number, targetId: string): void {
  const attacker = state[side].board.find(m => m.iid === attackerIid);
  if (!attacker) throw new EngineError('Sinh vật này không có trên sân của bạn.');
  if (attacker.position === 'defense') throw new EngineError('Sinh vật ở thế thủ không tấn công được. Đổi sang thế công trước.');
  if (attacker.frozen) throw new EngineError('Sinh vật đang bị đóng băng.');
  if (attacker.attack <= 0) throw new EngineError('Sinh vật này không có công để tấn công.');
  if (attacker.attacksLeft <= 0) throw new EngineError(attacker.summonedTurn === state.turn ? 'Sinh vật vừa vào sân, lượt sau mới đánh được.' : 'Sinh vật này đã tấn công trong lượt.');
  const ref = parseTarget(targetId);
  const options = attackOptions(state, side, attacker);
  if (!ref || !options.some(o => targetKey(o) === targetKey(ref))) {
    const enemy = state[other(side)].board.filter(m => !m.stealth);
    if (ref?.kind === 'hero' && enemy.length) throw new EngineError('Địch còn sinh vật trên sân: phải tấn công sinh vật trước, không đánh thẳng tướng.');
    if (enemy.some(m => hasKeyword(m, 'taunt'))) throw new EngineError('Phải tấn công sinh vật có Chắn trước.');
    throw new EngineError('Mục tiêu tấn công không hợp lệ.');
  }
  state[side].phase = 'main';
  attacker.attacksLeft -= 1;
  attacker.canSwitch = false;
  attacker.stealth = false;
  log(state, { t: 'attack', side, iids: [attacker.iid, ...(ref.kind === 'minion' ? [ref.iid] : [])], ...(ref.kind === 'hero' ? { hero: ref.side } : {}),
    text: `${cardDef(attacker.cardId).name} tấn công ${describeTarget(state, ref)}.` });
  // Yu-Gi-Oh: traps answer the attack declaration before damage. A dead or frozen attacker (or a vanished target) cancels the attack.
  if (fireTrap(state, other(side), 'enemyAttack', { kind: 'minion', iid: attacker.iid })) {
    if (state.status !== 'active') return;
    const targetGone = ref.kind === 'minion' && !findMinion(state, ref.iid);
    if (!onBoard(state, attacker) || attacker.frozen || attacker.health <= 0 || targetGone) {
      log(state, { t: 'cancel', side, iids: [attacker.iid], text: 'Đòn tấn công bị hủy.' });
      resolveDeaths(state); checkEnd(state);
      return;
    }
  }
  if (ref.kind === 'hero') dealDamage(state, side, ref, attacker.attack, { attacker });
  else {
    const found = findMinion(state, ref.iid);
    if (found) {
      const defender = found.minion, defenderName = cardDef(defender.cardId).name;
      if (defender.position === 'defense') {
        // Defense rule: ATK vs health. A weaker hit chips half its attack into the wall and still rebounds the remaining gap.
        if (defender.shield) {
          defender.shield = false;
          log(state, { t: 'shield', iids: [defender.iid], text: `Khiên của ${defenderName} chặn đòn tấn công.` });
        } else if (attacker.attack > defender.health) {
          const dealt = defender.health;
          defender.health = 0;
          log(state, { t: 'damage', iids: [defender.iid], amount: dealt, text: `${defenderName} (thế thủ) bị đánh gục.` });
          state[side].stats.damageDealt += dealt;
          if (hasKeyword(attacker, 'lifesteal')) healHero(state, side, dealt, 'Hút máu');
        } else {
          const defenseHealth = defender.health;
          const dealt = Math.max(1, Math.floor(attacker.attack / 2));
          defender.health -= dealt;
          log(state, { t: 'damage', iids: [defender.iid], amount: dealt, text: `${defenderName} ở thế thủ nhận ${dealt} sát thương (50% Công tấn công).` });
          state[side].stats.damageDealt += dealt;
          if (hasKeyword(attacker, 'lifesteal')) healHero(state, side, dealt, 'Hút máu');
          const rebound = defenseHealth - attacker.attack;
          log(state, { t: 'info', iids: [attacker.iid, defender.iid], text: `${defenderName} ở thế thủ bị sứt mẻ (${defender.health} máu còn lại).` });
          dealDamage(state, other(side), { kind: 'hero', side }, rebound);
        }
      } else {
        // v7 compares ATK rather than trading damage against creature HP.
        const difference = attacker.attack - defender.attack;
        const attackerShield = attacker.shield, defenderShield = defender.shield;
        const destroyInBattle = (loser: Minion, owner: Side, source: Side, winner: Minion, overflow: number) => {
          if (loser.shield) {
            loser.shield = false;
            log(state, { t: 'shield', iids: [loser.iid], text: 'Khiên chặn lần bị tiêu diệt trong chiến đấu.' });
            return;
          }
          loser.health = 0;
          if (overflow > 0) dealDamage(state, source, { kind: 'hero', side: owner }, overflow, { attacker: winner });
        };
        if (difference > 0) destroyInBattle(defender, other(side), side, attacker, difference);
        else if (difference < 0) destroyInBattle(attacker, side, other(side), defender, -difference);
        else {
          destroyInBattle(defender, other(side), side, attacker, 0);
          destroyInBattle(attacker, side, other(side), defender, 0);
        }
        // Poison is contact-based in creature combat; shields block contact for that target.
        if (attacker.attack > 0 && hasKeyword(attacker, 'poison') && !defenderShield) defender.health = 0;
        if (defender.attack > 0 && hasKeyword(defender, 'poison') && !attackerShield) attacker.health = 0;
      }
    }
  }
  resolveDeaths(state);
  checkEnd(state);
}

/** Apply one action for `side`. Mutates `state`; callers clone first. Throws EngineError for illegal moves. */
export function apply(state: MatchState, side: Side, action: Action): void {
  if (state.status !== 'active') throw new EngineError('Trận đấu đã kết thúc.');
  if (action.type === 'concede') {
    finish(state, other(side), 'concede');
    return;
  }
  if (state.whoseTurn !== side) throw new EngineError('Chưa đến lượt của bạn.');
  switch (action.type) {
    case 'play': playCard(state, side, action.handIndex, action.targetId, action.position ?? 'attack', action.slotId); break;
    case 'attack': attack(state, side, action.attackerIid, action.targetId); break;
    case 'position': throw new EngineError('Đổi thế bằng cách chuyển sinh vật giữa hàng trước và hàng sau.');
    case 'move': case 'swap': formationAction(state, side, action); break;
    case 'mainPhase': state[side].phase = 'main'; break;
    case 'endTurn': endTurn(state); break;
    default: throw new EngineError('Hành động không hợp lệ.');
  }
}
