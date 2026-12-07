import { SET_VERSION, cardDef, effectiveCardDef, isChosenTarget, needsChosenTarget, type CardBalanceSnapshot, type CardDef, type Condition, type Effect, type Keyword, type Target, type TrapTrigger } from '../../../config/cardGame/cards.js';
import { DEFAULT_FORMATION, cloneFormation, formationForBoard, laneForMinion, nextFreeSlot, occupiedSlots, positionForLane, slotFor, temporaryFrontlineSlotId, visibleFrontline, type FormationSlot, type FormationSnapshot } from './formation.js';

import { RULES, RULE_VERSION, STAT_SCALE, cardCost, manaThresholdBonus, minionBonus, spellBonus, type Difficulty } from '../../../config/cardGame/rules.js';
import { nextInt, pick, shuffle } from './rng.js';
import { EngineError, type Action, type CardInstance, type LogEvent, type LogSource, type LogTarget, type MatchState, type Minion, type PoisonEffect, type Position, type Side, type SideState, type TargetRef, type TrapInstance } from './types.js';

/**
 * Formation sets a creature's position. A visible frontline guards the backline and hero,
 * subject to Lao and Xông. A surviving attack-position defender strikes back; a defense-position one strikes back
 * only when the attack fails to break it.
 * Face-down traps fire once, before resolving the attack that triggered them.
 */
export const other = (side: Side): Side => (side === 'player' ? 'ai' : 'player');
const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
// Vs AI the text is written for the human ('player'). In PvP it holds side tokens rendered per viewer by the PvP service.
const sideName = (state: MatchState, side: Side) => (state.pvp ? `{S:${side}}` : side === 'player' ? 'Bạn' : 'AI');
const sideLower = (state: MatchState, side: Side) => (state.pvp ? `{s:${side}}` : sideName(state, side).toLowerCase());
const heroName = (state: MatchState, side: Side) => (state.pvp ? `{h:${side}}` : side === 'player' ? 'tướng của bạn' : 'tướng AI');
const heroTitle = (state: MatchState, side: Side) => (state.pvp ? `{H:${side}}` : cap(heroName(state, side)));
const ownerName = (state: MatchState, side: Side) => (state.pvp ? `của {s:${side}}` : side === 'player' ? 'của bạn' : 'của AI');
const KEYWORD_VI: Record<Keyword, string> = { taunt: 'Chắn', rush: 'Xông', charge: 'Lao', lifesteal: 'Hút máu', shield: 'Khiên', poison: 'Độc', stealth: 'Ẩn thân', windfury: 'Song kích', spellPower: 'Phép mạnh', shapeGuard: 'Giữ Hình' };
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
function protectedFromCardEffect(state: MatchState, source: Side, target: TargetRef): boolean {
  if (target.kind !== 'minion') return false;
  const found = findMinion(state, target.iid);
  return Boolean(found && found.side !== source && found.minion.stealth && cardDef(found.minion.cardId).cardEffectImmuneWhileStealthed);
}
const cardRef = (side: Side, { cardId, iid }: CardInstance) => ({ side, cardId, iid });
const sourceFor = (side: Side, card: CardInstance, via: LogSource['via']): LogSource => ({ ...cardRef(side, card), via });
function clearShapeMarksForSource(state: MatchState, sourceIid: number): void {
  for (const side of ['player', 'ai'] as Side[]) {
    for (const minion of state[side].board) {
      if (minion.shapeMarkSourceIid !== sourceIid) continue;
      minion.shapeMarkSourceIid = undefined;
      minion.shapeMarkRounds = undefined;
      log(state, { t: 'info', iids: [minion.iid], shapeMarkRounds: 0, text: `${cardDef(minion.cardId).name} không còn bị Thợ Đúc Người đánh dấu.` });
    }
  }
}
function targetFor(state: MatchState, ref: TargetRef): LogTarget | undefined {
  if (ref.kind === 'hero') return ref;
  const found = findMinion(state, ref.iid);
  return found ? { kind: 'minion', ...cardRef(found.side, found.minion) } : undefined;
}
const attacksPerTurn = (m: Minion) => (hasKeyword(m, 'windfury') ? 2 : 1);
const onBoard = (state: MatchState, m: Minion) => state.player.board.includes(m) || state.ai.board.includes(m);
function refreshAttacks(state: MatchState, minion: Minion): void {
  const ready = !minion.frozen && (minion.summonedTurn !== state.turn || hasKeyword(minion, 'rush'));
  minion.attacksLeft = ready ? Math.max(0, attacksPerTurn(minion) - (minion.attacksUsed ?? 0)) : 0;
}

// ---------------------------------------------------------------------------------------------- setup

export interface DeckInput { deckName: string; cards: { cardId: string; level: number }[]; formation?: FormationSnapshot }
function newSide(state: MatchState, input: DeckInput): SideState {
  const deck = input.cards.map(card => ({ iid: state.nextIid++, cardId: card.cardId, level: card.level }));
  shuffle(state, deck);
  return { hp: RULES.heroHp, maxHp: RULES.heroHp, mana: 0, heroPoisonEffects: [], formation: cloneFormation(input.formation ?? DEFAULT_FORMATION), formationActionUsed: false, phase: 'start', deck, hand: [], board: [], traps: [], fatigue: 0, turns: 0, playedThisTurn: 0, deckName: input.deckName,
    stats: { spellsPlayed: 0, minionsPlayed: 0, damageDealt: 0, healed: 0, kills: 0, drawn: 0, tauntsPlayed: 0, trapsFired: 0 } };
}
export function createMatch(input: { id: string; difficulty: Difficulty; seed: number; now: string; player: DeckInput; ai: DeckInput; pvp?: boolean; balance?: CardBalanceSnapshot }): MatchState {
  const state = {
    id: input.id, ruleVersion: RULE_VERSION, setVersion: SET_VERSION, difficulty: input.difficulty, status: 'active', seed: input.seed, rng: input.seed >>> 0, nextIid: 1, turn: 0,
    whoseTurn: 'player', first: 'player', startedAt: input.now, lastActionAt: input.now, endedAt: null, winner: null, endReason: null, log: [],
    ...(input.pvp ? { pvp: true } : {}), ...(input.balance ? { balance: structuredClone(input.balance) } : {}),
  } as unknown as MatchState;
  state.player = newSide(state, input.player);
  state.ai = newSide(state, input.ai);
  state.first = nextInt(state, 2) === 0 ? 'player' : 'ai';
  state.whoseTurn = state.first;
  const second = other(state.first);
  for (let i = 0; i < RULES.openingHand; i++) { drawCard(state, state.first, true); drawCard(state, second, true); }
  for (let i = 0; i < RULES.secondPlayerBonusCards; i++) drawCard(state, second, true);
  log(state, { t: 'info', text: `${sideName(state, state.first)} đi trước. ${sideName(state, second)} được thêm 1 lá.` });
  startTurn(state);
  return state;
}

// ---------------------------------------------------------------------------------------------- turn flow

function drawCard(state: MatchState, side: Side, silent = false, filter?: Pick<Extract<Effect, { k: 'draw' }>, 'cardType' | 'rarity'>): void {
  const s = state[side];
  let card: CardInstance | undefined;
  if (filter?.cardType || filter?.rarity) {
    for (let index = s.deck.length - 1; index >= 0; index--) {
      const def = cardDef(s.deck[index]!.cardId);
      if (filter.cardType && def.type !== filter.cardType) continue;
      if (filter.rarity && def.rarity !== filter.rarity) continue;
      [card] = s.deck.splice(index, 1);
      break;
    }
    if (!card) return;
  } else {
    card = s.deck.pop();
  }
  if (!card) {
    s.fatigue += 1;
    const loss = s.fatigue * STAT_SCALE;
    const dealt = Math.min(loss, s.hp);
    s.hp -= dealt;
    if (!silent) log(state, { t: 'fatigue', side, hero: side, amount: dealt, text: `${sideName(state, side)} hết bài: mất ${dealt} máu vì kiệt sức.` });
    return;
  }
  s.hand.push(card);
  if (!silent) s.stats.drawn += 1;
  // PvP keeps both identities; the PvP service shows the card to its owner only.
  const named = side === 'player' && !state.pvp;
  if (!silent) log(state, { t: 'draw', side, ...(side === 'player' || state.pvp ? { cardId: card.cardId, iids: [card.iid], level: card.level } : {}), text: named ? `Bạn rút ${cardDef(card.cardId).name}.` : `${sideName(state, side)} rút 1 lá.` });
}
function discardCard(state: MatchState, side: Side): void {
  const s = state[side];
  if (!s.hand.length) return;
  const index = nextInt(state, s.hand.length);
  const [card] = s.hand.splice(index, 1);
  if (card) log(state, { t: 'discard', side, cardId: card.cardId, iids: [card.iid], text: `${sideName(state, side)} bỏ ${cardDef(card.cardId).name}.` });
}
function startTurn(state: MatchState): void {
  const side = state.whoseTurn, s = state[side];
  state.turn += 1;
  s.turns += 1;
  s.playedThisTurn = 0;
  s.phase = 'main';
  s.formationActionUsed = false;
  const preTurnMana = s.mana;
  const bonus = manaThresholdBonus(preTurnMana);
  s.mana += RULES.manaPerTurn + bonus;
  for (const m of s.board) { m.attacksUsed = 0; refreshAttacks(state, m); m.canSwitch = !m.frozen; }
  log(state, { t: 'mana', side, amount: RULES.manaPerTurn + bonus, text: `Lượt ${s.turns} của ${sideLower(state, side)}: +${RULES.manaPerTurn} mana${bonus ? ` +${bonus} bonus vì đang giữ ${preTurnMana} mana` : ''}. Còn ${s.mana} mana.` });
  log(state, { t: 'turn', side, amount: s.mana, text: `Lượt ${s.turns} của ${sideLower(state, side)} · ${s.mana} mana.` });
  tickPoison(state, side);
  if (state.status !== 'active') return;
  resolveStartEffects(state);
  if (state.status !== 'active') return;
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
    if (def.onTurnEnd?.length) runEffects(state, side, def.onTurnEnd, { source: sourceFor(side, m, 'turnEnd'), self: m, chosen: null, trigger: null, bonus: 0, spellDamage: 0, combo: state[side].playedThisTurn > 0 });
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
function finish(state: MatchState, winner: Side | 'draw', reason: string, cause?: LogEvent['cause']): void {
  if (state.status !== 'active') return;
  state.winner = winner;
  state.endReason = reason;
  state.status = reason === 'concede' ? 'conceded' : winner === 'draw' ? 'draw' : winner === 'player' ? 'won' : 'lost';
  const loser = winner === 'draw' ? null : other(winner);
  const fallen = cause === 'poison' ? 'đã gục vì Độc' : 'đã gục';
  const text = reason === 'concede' ? `${sideName(state, loser ?? 'player')} đã bỏ cuộc.` : reason === 'turnLimit'
    ? (winner === 'draw' ? `Hết ${RULES.turnsPerSide} lượt, hai bên bằng máu: hòa.` : `Hết ${RULES.turnsPerSide} lượt. ${sideName(state, winner)} còn nhiều máu hơn và thắng.`)
    : winner === 'draw' ? 'Hai tướng cùng gục: hòa.'
      : state.pvp ? `${heroTitle(state, loser!)} ${fallen}. ${sideName(state, winner)} thắng!`
        : winner === 'player' ? `Tướng AI ${fallen}. Bạn thắng!` : `Tướng của bạn ${fallen}. Bạn thua.`;
  log(state, { t: 'end', ...(cause ? { cause } : {}), text });
}
function checkEnd(state: MatchState, cause?: LogEvent['cause']): void {
  if (state.status !== 'active') return;
  const p = state.player.hp <= 0, a = state.ai.hp <= 0;
  if (p) state.player.heroPoisonEffects = [];
  if (a) state.ai.heroPoisonEffects = [];
  if (p && a) finish(state, 'draw', 'hp', cause);
  else if (p) finish(state, 'ai', 'hp', cause);
  else if (a) finish(state, 'player', 'hp', cause);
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
  if (f.maxHealth !== undefined && m.health > f.maxHealth) return false;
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
/**
 * Lao adds backline targets and reaches the hero once the enemy frontline is empty. Xông reaches the hero through a visible frontline
 * only on the turn the creature was summoned; afterwards it needs an empty frontline like any other attacker.
 */
export function attackOptions(state: MatchState, side: Side, attacker: Minion): TargetRef[] {
  const enemy = state[other(side)];
  const visible = enemy.board.filter(m => !m.stealth);
  const front = visibleFrontline(enemy.formation, enemy.board);
  const charge = hasKeyword(attacker, 'charge'), rush = hasKeyword(attacker, 'rush');
  const rushTurn = rush && attacker.summonedTurn === state.turn;
  const targets: TargetRef[] = (front.length && !charge ? front : visible).map(m => ({ kind: 'minion', iid: m.iid }));
  if (rushTurn || !front.length) targets.push({ kind: 'hero', side: other(side) });
  return targets;
}

export function canAttack(m: Minion): boolean {
  return m.position === 'attack' && m.attacksLeft > 0 && !m.frozen && m.attack > 0;
}
export function canSwitchPosition(m: Minion): boolean {
  return m.canSwitch && !m.frozen;
}
export interface LegalMoves { playable: number[]; targets: Record<number, string[]>; attackers: Record<number, string[]>; positions: number[]; slots: string[]; sellable: number[] }
export function legalMoves(state: MatchState, side: Side): LegalMoves {
  const moves: LegalMoves = { playable: [], targets: {}, attackers: {}, positions: [], slots: [], sellable: [] };
  if (state.status !== 'active' || state.whoseTurn !== side) return moves;
  const s = state[side];
  const occupied = occupiedSlots(s.board);
  moves.slots = s.formation.slots.filter(slot => !occupied.has(slot.id)).map(slot => slot.id);
  moves.sellable = s.board.map(m => m.iid);
  s.hand.forEach((card, index) => {
    const def = effectiveCardDef(card.cardId, state.balance);
    if (cardCost(def, card.level) > s.mana) return;
    if (def.type === 'minion' && !moves.slots.length) return;
    if (def.type === 'trap' && s.traps.length >= RULES.trapMax) return;
    if (needsChosenTarget(def)) {
      const options = chosenOptions(state, side, def);
      if (def.type === 'spell' && !options.length) return;
      if (options.length) moves.targets[index] = options.map(targetKey);
    }
    moves.playable.push(index);
  });
  for (const m of s.board) {
    if (!canAttack(m)) continue;
    const options = attackOptions(state, side, m);
    if (options.length) moves.attackers[m.iid] = options.map(targetKey);
  }
  return moves;
}

// ---------------------------------------------------------------------------------------------- damage and effects

export function poisonStackCount(effects: readonly PoisonEffect[] = []): number {
  return effects.reduce((total, effect) => total + effect.stacks, 0);
}

const eventTarget = (target: TargetRef) => target.kind === 'hero' ? { hero: target.side } : { iids: [target.iid] };

function logPoison(state: MatchState, target: TargetRef, effects: PoisonEffect[], source?: LogSource): void {
  const poisonStacks = poisonStackCount(effects);
  const name = target.kind === 'hero' ? heroTitle(state, target.side) : describeTarget(state, target);
  log(state, { t: 'poison', ...eventTarget(target), target: targetFor(state, target), ...(source ? { source } : {}), poisonStacks,
    text: poisonStacks ? `${name} đang có ${poisonStacks} cộng dồn Độc.` : `${name} đã hết Độc.` });
}

function addPoison(effects: PoisonEffect[], sourceIid: number): PoisonEffect[] {
  const existing = effects.find(effect => effect.sourceIid === sourceIid);
  return existing
    ? effects.map(effect => effect === existing ? { ...effect, stacks: effect.stacks + 1 } : effect)
    : [...effects, { sourceIid, stacks: 1 }];
}

function clearDepartedPoison(state: MatchState, departed: Set<number>): void {
  const stillActive = (effect: PoisonEffect) => effect.sourceIid === undefined || !departed.has(effect.sourceIid);
  for (const side of ['player', 'ai'] as const) {
    const board = state[side].board;
    const heroEffects = state[side].heroPoisonEffects;
    const keptOnHero = heroEffects.filter(stillActive);
    if (keptOnHero.length !== heroEffects.length) {
      state[side].heroPoisonEffects = keptOnHero;
      logPoison(state, { kind: 'hero', side }, keptOnHero);
    }
    for (const minion of board) {
      const effects = minion.poisonEffects ?? [];
      const kept = effects.filter(stillActive);
      if (kept.length === effects.length) continue;
      minion.poisonEffects = kept;
      logPoison(state, { kind: 'minion', iid: minion.iid }, kept);
    }
  }
}

interface DamageOptions {
  attacker?: Minion;
  counter?: boolean;
  origin?: LogSource;
  cause?: LogEvent['cause'];
  poisonStacks?: number;
  turnsRemaining?: number;
}

/** Returns the actual health lost. Attack keywords only apply to strikes that land. */
function dealDamage(state: MatchState, source: Side, target: TargetRef, amount: number, opts: DamageOptions = {}): number {
  if (amount <= 0) return 0;
  const found = target.kind === 'minion' ? findMinion(state, target.iid) : null;
  const owner = target.kind === 'hero' ? target.side : found?.side;
  if (!owner) return 0;
  if (found && found.minion.stealth && cardDef(found.minion.cardId).cardEffectImmuneWhileStealthed) return 0;
  const name = found ? cardDef(found.minion.cardId).name : heroTitle(state, owner);
  const remainingHp = found ? found.minion.health : state[owner].hp;
  const dealt = Math.min(amount, remainingHp);
  if (dealt <= 0) return 0;

  const { attacker, origin, counter, ...metadata } = opts;
  const damageSource = origin ?? (attacker ? sourceFor(source, attacker, counter ? 'counter' : 'attack') : undefined);
  const attribution = { target: targetFor(state, target), ...(damageSource ? { source: damageSource } : {}) };
  const reason = metadata.cause === 'poison' ? ` do Độc (${metadata.poisonStacks} cộng dồn)` : metadata.cause === 'timedDamage' ? ' theo thời gian' : '';
  if (found?.minion.shield) {
    found.minion.shield = false;
    log(state, { t: 'shield', ...eventTarget(target), ...attribution, ...metadata, shield: false, text: `Khiên của ${name} chặn toàn bộ sát thương${reason}.` });
    return 0;
  }
  if (found) found.minion.health -= dealt;
  else state[owner].hp -= dealt;
  log(state, { t: 'damage', ...eventTarget(target), ...attribution, ...metadata, amount: dealt, text: `${name} nhận ${dealt} sát thương${reason}.` });
  if (owner !== source) state[source].stats.damageDealt += dealt;

  if (attacker && hasKeyword(attacker, 'lifesteal')) healHero(state, source, Math.floor(dealt * 7 / 10), 'Hút máu', damageSource);
  if (attacker && hasKeyword(attacker, 'poison') && remainingHp > dealt) {
    const effects = addPoison(found ? (found.minion.poisonEffects ?? []) : state[owner].heroPoisonEffects, attacker.iid);
    if (found) found.minion.poisonEffects = effects;
    else state[owner].heroPoisonEffects = effects;
    logPoison(state, target, effects, damageSource);
  }
  return dealt;
}

function tickPoison(state: MatchState, side: Side): void {
  const victim = state[side], source = other(side);
  const tick = (target: TargetRef, effects: PoisonEffect[] | undefined) => {
    const poisonStacks = poisonStackCount(effects);
    dealDamage(state, source, target, poisonStacks * RULES.poisonDamagePerStack, { cause: 'poison', poisonStacks });
  };
  tick({ kind: 'hero', side }, victim.heroPoisonEffects);
  if (victim.hp <= 0) { checkEnd(state, 'poison'); return; }
  const deaths = new Set<number>();
  for (const minion of victim.board) {
    tick({ kind: 'minion', iid: minion.iid }, minion.poisonEffects);
    if (minion.health <= 0) deaths.add(minion.iid);
  }
  resolveDeaths(state, deaths);
  checkEnd(state);
}
function healHero(state: MatchState, side: Side, amount: number, why?: string, source?: LogSource): void {
  const s = state[side];
  const healed = Math.max(0, Math.min(amount, s.maxHp - s.hp));
  if (healed <= 0) return;
  s.hp += healed;
  s.stats.healed += healed;
  log(state, { t: 'heal', hero: side, target: { kind: 'hero', side }, ...(source ? { source } : {}), amount: healed,
    text: `${why ? `${why}: ${heroName(state, side)}` : heroTitle(state, side)} hồi ${healed} máu.` });
}
function healMinion(state: MatchState, owner: Side, m: Minion, amount: number): void {
  const healed = Math.max(0, Math.min(amount, m.maxHealth - m.health));
  if (healed <= 0) return;
  m.health += healed;
  state[owner].stats.healed += healed;
  log(state, { t: 'heal', iids: [m.iid], amount: healed, text: `${cardDef(m.cardId).name} hồi ${healed} máu.` });
}
function makeMinion(state: MatchState, card: CardInstance, position: Position = 'attack'): Minion {
  const def = effectiveCardDef(card.cardId, state.balance);
  const stats = minionStats(def, card.level);
  const keywords = [...(def.keywords ?? [])];
  const minion: Minion = { iid: card.iid, cardId: card.cardId, level: card.level, attack: stats.attack, health: stats.health, maxHealth: stats.health, keywords, silenced: false,
    shield: keywords.includes('shield'), frozen: false, stealth: keywords.includes('stealth'),
    poisonEffects: [], attacksLeft: 0, attacksUsed: 0, summonedTurn: state.turn, position, canSwitch: false,
    ...(card.cardId === 'c128' ? { shapeForgeRounds: 1 } : {}) };
  refreshAttacks(state, minion);
  return minion;
}
function placeMinion(state: MatchState, side: Side, minion: Minion, text: (minion: Minion) => string, targetSlot?: FormationSlot): Minion | null {
  const s = state[side];
  const occupied = occupiedSlots(s.board);
  const slot = targetSlot ?? nextFreeSlot(s.formation, occupied, 'backline') ?? nextFreeSlot(s.formation, occupied);
  if (!slot || occupied.has(slot.id)) return null;
  minion.slotId = slot.id;
  minion.position = positionForLane(slot.lane);
  s.board.push(minion);
  log(state, { t: 'summon', side, iids: [minion.iid], cardId: minion.cardId, level: minion.level, attack: minion.attack, health: minion.health,
    maxHealth: minion.maxHealth, keywords: [...minion.keywords], silenced: minion.silenced, stealth: minion.stealth, shield: minion.shield,
    position: minion.position, slotId: minion.slotId, text: text(minion) });
  return minion;
}
function summon(state: MatchState, side: Side, effect: Extract<Effect, { k: 'summon' }>): void {
  const s = state[side];
  const occupied = occupiedSlots(s.board);
  const slot = nextFreeSlot(s.formation, occupied, effect.lane ?? 'backline')
    ?? (effect.lane ? undefined : nextFreeSlot(s.formation, occupied));
  if (!slot && !effect.allowTemporarySlot) return;
  const minion = makeMinion(state, { iid: state.nextIid++, cardId: effect.cardId, level: 0 });
  const targetSlot = slot ?? { id: temporaryFrontlineSlotId(minion.iid), lane: 'frontline', row: 0, column: 0 };
  placeMinion(state, side, minion, m => `${sideName(state, side)} triệu hồi ${cardDef(m.cardId).name} ${m.attack}/${m.health}.`, targetSlot);
}
interface EffectContext { source: LogSource; self?: Minion; chosen: TargetRef | null; trigger: TargetRef | null; /** Level bonus: every number of a spell. */ bonus: number; /** Spell power: damage only. */ spellDamage: number; combo: boolean }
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
function minionsInFormationOrder(side: SideState): Minion[] {
  const slots = formationForBoard(side.formation, side.board).slots.sort((a, b) => a.row - b.row || a.column - b.column);
  return slots.flatMap(slot => side.board.filter(m => m.slotId === slot.id && m.health > 0));
}

function hasPermanentStealth(minion: Minion): boolean {
  return !minion.silenced && cardDef(minion.cardId).permanentStealth === true;
}

function resolveTargets(state: MatchState, side: Side, target: Target, ctx: EffectContext): TargetRef[] {
  const allow = (targets: TargetRef[]) => targets.filter(targetRef => !protectedFromCardEffect(state, side, targetRef));
  const refs = (minions: Minion[]) => allow(minions.filter(m => m.health > 0).map(m => ({ kind: 'minion', iid: m.iid }) as TargetRef));
  switch (target) {
    case 'self': return ctx.self ? allow([{ kind: 'minion', iid: ctx.self.iid }]) : [];
    case 'enemyHero': return [{ kind: 'hero', side: other(side) }];
    case 'friendlyHero': return [{ kind: 'hero', side }];
    case 'chosenMinion': case 'chosenEnemyMinion': case 'chosenFriendlyMinion': case 'chosenAny': return ctx.chosen ? allow([ctx.chosen]) : [];
    case 'trigger': return ctx.trigger && (ctx.trigger.kind === 'hero' || findMinion(state, ctx.trigger.iid)) ? allow([ctx.trigger]) : [];
    case 'randomEnemyMinion': { const m = pick(state, state[other(side)].board.filter(x => x.health > 0 && !protectedFromCardEffect(state, side, { kind: 'minion', iid: x.iid }))); return m ? refs([m]) : []; }
    case 'randomFriendlyOther': { const m = pick(state, state[side].board.filter(x => x.health > 0 && x.iid !== ctx.self?.iid)); return m ? refs([m]) : []; }
    case 'allEnemyMinions': return refs([...state[other(side)].board]);
    case 'allFriendlyMinions': return refs([...state[side].board]);
    case 'allFriendlyOthers': return refs(state[side].board.filter(m => m.iid !== ctx.self?.iid));
    case 'allMinions': return refs([...state.player.board, ...state.ai.board]);
    case 'allEnemyBackline':
    case 'allFriendlyBackline': {
      const owner = state[target === 'allEnemyBackline' ? other(side) : side];
      return refs(owner.board.filter(m => laneForMinion(owner.formation, m) === 'backline'));
    }
    case 'firstFriendlyWithoutShield':
      return refs(minionsInFormationOrder(state[side]).filter(m => !m.shield).slice(0, 1));
    default: return [];
  }
}
function grantKeyword(state: MatchState, m: Minion, keyword: Keyword): void {
  if (!m.keywords.includes(keyword)) m.keywords.push(keyword);
  if (keyword === 'shield') m.shield = true;
  if (keyword === 'stealth') m.stealth = true;
  if (keyword === 'rush' || keyword === 'windfury') refreshAttacks(state, m);
  log(state, { t: 'grant', iids: [m.iid], keyword, text: `${cardDef(m.cardId).name} được ${KEYWORD_VI[keyword]}.` });
}
function silenceMinion(state: MatchState, m: Minion): void {
  if (cardDef(m.cardId).silenceImmune) return;
  m.keywords = [];
  m.silenced = true;
  m.shield = false;
  m.stealth = false;
  refreshAttacks(state, m);
  log(state, { t: 'silence', iids: [m.iid], text: `${cardDef(m.cardId).name} mất hết từ khóa và hiệu ứng.` });
}
function runEffects(state: MatchState, side: Side, effects: Effect[] | undefined, ctx: EffectContext): void {
  for (const effect of effects ?? []) {
    if (!conditionMet(state, side, effect.if, ctx)) continue;
    const firstEvent = state.log.length;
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
          const candidates: TargetRef[] = [{ kind: 'hero', side: enemy }, ...state[enemy].board.filter(m => m.health > 0 && !protectedFromCardEffect(state, side, { kind: 'minion', iid: m.iid })).map(m => ({ kind: 'minion', iid: m.iid }) as TargetRef)];
          const ref = pick(state, candidates);
          const amount = i === bolts - 1 ? total - STAT_SCALE * (bolts - 1) : STAT_SCALE;
          if (ref) dealDamage(state, side, ref, amount);
        }
        break;
      }
      case 'splitDamage': {
        const enemy = other(side);
        const minions = minionsInFormationOrder(state[enemy]).filter(m => !protectedFromCardEffect(state, side, { kind: 'minion', iid: m.iid }));
        const targets: TargetRef[] = [...minions.map((m): TargetRef => ({ kind: 'minion', iid: m.iid })), { kind: 'hero', side: enemy }];
        const total = effect.n + ctx.bonus + ctx.spellDamage;
        const share = Math.floor(total / targets.length), remainder = total % targets.length;
        targets.forEach((target, index) => dealDamage(state, side, target, share + (index < remainder ? 1 : 0)));
        break;
      }
      case 'timedDamage':
        for (const target of resolveTargets(state, side, effect.target, ctx)) {
          const owner = target.kind === 'hero' ? target.side : findMinion(state, target.iid)?.side;
          if (!owner) continue;
          const amount = effect.n + ctx.bonus + ctx.spellDamage;
          (state.timedDamage ??= []).push({ source: side, origin: ctx.source, owner, target, amount, turnsRemaining: effect.turns });
          log(state, { t: 'info', side, cause: 'timedDamage', turnsRemaining: effect.turns,
            ...(target.kind === 'hero' ? { hero: target.side } : { iids: [target.iid] }),
            text: `${describeTarget(state, target)} sẽ nhận ${amount} sát thương vào đầu mỗi lượt trong ${effect.turns} lượt.` });
        }
        break;
      case 'heal':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind === 'hero') healHero(state, ref.side, effect.n + ctx.bonus);
          else { const found = findMinion(state, ref.iid); if (found) healMinion(state, found.side, found.minion, effect.n + ctx.bonus); }
        }
        break;
      case 'draw':
        for (let i = 0; i < effect.n; i++) drawCard(state, side, false, effect);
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
        for (let i = 0; i < effect.count; i++) summon(state, side, effect);
        break;
      case 'summonCopy':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found || found.minion.health <= 0) continue;
          const t = found.minion;
          const copy: Minion = { iid: state.nextIid++, cardId: t.cardId, level: t.level, attack: t.attack, health: t.health, maxHealth: t.maxHealth, keywords: [...t.keywords], silenced: t.silenced,
            shield: t.shield, frozen: false, stealth: t.stealth, poisonEffects: [], attacksLeft: 0, attacksUsed: 0, summonedTurn: state.turn, position: 'attack', canSwitch: false };
          refreshAttacks(state, copy);
          placeMinion(state, side, copy, () => `${sideName(state, side)} tạo bản sao ${cardDef(t.cardId).name} ${copy.attack}/${copy.health}.`);
        }
        break;
      case 'copyToHand':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found || found.minion.health <= 0) continue;
          const copy = { iid: state.nextIid++, cardId: found.minion.cardId, level: found.minion.level };
          state[side].hand.push(copy);
          log(state, { t: 'draw', side, cardId: copy.cardId, iids: [copy.iid], level: copy.level, cause: 'copy',
            text: `${sideName(state, side)} nhận bản sao ${cardDef(copy.cardId).name} trên tay.` });
        }
        break;
      case 'transform':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found) continue;
          if (found.side !== side && found.minion.keywords.includes('shapeGuard')) {
            found.minion.keywords = found.minion.keywords.filter(keyword => keyword !== 'shapeGuard');
            log(state, { t: 'grant', iids: [found.minion.iid], keyword: 'shapeGuard', removed: true,
              text: `${cardDef(found.minion.cardId).name} giữ nguyên hình dạng nhờ Giữ Hình.` });
            continue;
          }
          const board = state[found.side].board, index = board.indexOf(found.minion);
          clearShapeMarksForSource(state, found.minion.iid);
          const replacement = makeMinion(state, { iid: state.nextIid++, cardId: effect.cardId, level: 0 }, found.minion.position);
          replacement.attacksLeft = 0;
          replacement.slotId = found.minion.slotId;
          board[index] = replacement;
          log(state, { t: 'transform', side: found.side, iids: [found.minion.iid, replacement.iid], target: { kind: 'minion', ...cardRef(found.side, found.minion) }, cardId: effect.cardId, attack: replacement.attack, health: replacement.health, maxHealth: replacement.maxHealth, level: replacement.level,
            keywords: [...replacement.keywords], silenced: replacement.silenced, stealth: replacement.stealth, shield: replacement.shield, position: replacement.position, slotId: replacement.slotId,
            text: `${cardDef(found.minion.cardId).name} biến thành ${cardDef(effect.cardId).name} ${replacement.attack}/${replacement.health}.` });
          clearDepartedPoison(state, new Set([found.minion.iid]));
        }
        break;
      case 'markForRemoval': {
        const forge = ctx.self;
        if (!forge || forge.cardId !== 'c128') break;
        const markNextTarget = (): void => {
          const target = resolveTargets(state, side, effect.target, ctx)[0];
          if (target?.kind !== 'minion') return;
          const found = findMinion(state, target.iid);
          if (!found) return;
          found.minion.shapeMarkRounds = effect.turns;
          found.minion.shapeMarkSourceIid = forge.iid;
          forge.shapeForgeTargetIid = found.minion.iid;
          log(state, { t: 'info', iids: [found.minion.iid], shapeMarkRounds: effect.turns,
            text: `${cardDef(found.minion.cardId).name} bị Thợ Đúc Người đánh dấu trong ${effect.turns} lượt.` });
        };
        const markedIid = forge.shapeForgeTargetIid;
        if (markedIid !== undefined) {
          const found = findMinion(state, markedIid);
          if (!found || found.side !== other(side) || found.minion.health <= 0) {
            forge.shapeForgeTargetIid = undefined;
            markNextTarget();
            break;
          }
          found.minion.shapeMarkRounds = Math.max(0, (found.minion.shapeMarkRounds ?? effect.turns) - 1);
          log(state, { t: 'info', iids: [found.minion.iid], shapeMarkRounds: found.minion.shapeMarkRounds,
            text: `${cardDef(found.minion.cardId).name} còn ${found.minion.shapeMarkRounds} lượt trước khi bị Thợ Đúc Người loại bỏ.` });
          if (found.minion.shapeMarkRounds <= 0) {
            found.minion.health = 0;
            log(state, { t: 'info', iids: [found.minion.iid], text: `${cardDef(found.minion.cardId).name} bị Thợ Đúc Người loại bỏ.` });
            resolveDeaths(state);
            forge.shapeForgeTargetIid = undefined;
            markNextTarget();
          }
          break;
        }
        forge.shapeForgeRounds = (forge.shapeForgeRounds ?? 1) + 1;
        if (forge.shapeForgeRounds < 3) break;
        forge.shapeForgeRounds = 0;
        markNextTarget();
        break;
      }
      case 'swapStats':
        for (const ref of resolveTargets(state, side, effect.target, ctx)) {
          if (ref.kind !== 'minion') continue;
          const found = findMinion(state, ref.iid);
          if (!found) continue;
          const m = found.minion, drain = effect.drain ?? 0, attack = Math.max(0, m.health - drain);
          m.health = Math.max(0, m.attack - drain); m.maxHealth = Math.max(m.health, 1); m.attack = attack;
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
          if (found && !found.minion.shield) { found.minion.shield = true; log(state, { t: 'shield', iids: [found.minion.iid], shield: true, text: `${cardDef(found.minion.cardId).name} nhận Khiên.` }); }
        }
        break;
      case 'gainMana': {
        const s = state[side];
        s.mana += effect.n;
        log(state, { t: 'mana', side, amount: effect.n, text: `${sideName(state, side)} được +${effect.n} mana trong lượt này.` });
        break;
      }
      default: break;
    }
    // Capture each effect's events before a later effect can transform or remove its target.
    for (let index = firstEvent; index < state.log.length; index++) {
      const event = state.log[index]!;
      event.source ??= ctx.source;
      if (event.target) continue;
      if (event.hero) event.target = { kind: 'hero', side: event.hero };
      else if (event.iids?.length) {
        const target = targetFor(state, { kind: 'minion', iid: event.iids[0]! });
        if (target) event.target = target;
      }
    }
  }
}

function resolveStartEffects(state: MatchState): void {
  const side = state.whoseTurn;
  for (const pending of state.timedDamage ?? []) {
    if (pending.owner !== side || pending.turnsRemaining <= 0) continue;
    pending.turnsRemaining--;
    dealDamage(state, pending.source, pending.target, pending.amount, { origin: pending.origin, cause: 'timedDamage', turnsRemaining: pending.turnsRemaining });
    resolveDeaths(state);
    checkEnd(state, 'timedDamage');
    if (state.status !== 'active') break;
  }
  if (state.timedDamage) {
    state.timedDamage = state.timedDamage.filter(pending => pending.turnsRemaining > 0
      && (pending.target.kind === 'hero' || findMinion(state, pending.target.iid)));
  }
  if (state.status !== 'active') return;
  for (const minion of [...state[side].board]) {
    if (minion.health <= 0 || (minion.silenced && minion.cardId !== 'c128') || !onBoard(state, minion)) continue;
    const effects = cardDef(minion.cardId).onTurnStart;
    if (!effects?.length) continue;
    runEffects(state, side, effects, { source: sourceFor(side, minion, 'turnStart'), self: minion, chosen: null, trigger: null, bonus: 0, spellDamage: 0, combo: false });
    resolveDeaths(state);
    checkEnd(state);
    if (state.status !== 'active') return;
  }
}
function resolveDeaths(state: MatchState, poisonDeaths?: Set<number>): void {
  for (let round = 0; round < 10; round++) {
    const dead: { minion: Minion; side: Side }[] = [];
    for (const side of ['player', 'ai'] as Side[]) {
      for (const minion of state[side].board) if (minion.health <= 0) dead.push({ minion, side });
    }
    if (!dead.length) return;
    for (const { minion, side } of dead) {
      state[side].board = state[side].board.filter(m => m.iid !== minion.iid);
      state[other(side)].stats.kills += 1;
      const fromPoison = poisonDeaths?.has(minion.iid);
      log(state, { t: 'death', side, iids: [minion.iid], cardId: minion.cardId, ...(fromPoison ? { cause: 'poison' } : {}), text: `${cardDef(minion.cardId).name} ${ownerName(state, side)} đã chết${fromPoison ? ' vì Độc' : ''}.` });
    }
    clearDepartedPoison(state, new Set(dead.map(({ minion }) => minion.iid)));
    for (const { minion } of dead) clearShapeMarksForSource(state, minion.iid);
    for (const { minion, side } of dead) {
      if (minion.silenced) continue;
      runEffects(state, side, cardDef(minion.cardId).onDeath, { source: sourceFor(side, minion, 'death'), chosen: null, trigger: null, bonus: 0, spellDamage: 0, combo: state[side].playedThisTurn > 0 });
    }
    // Revenge traps belong to the victim and only fire during the opponent's turn.
    for (const { minion, side } of dead) {
      if (state.whoseTurn !== side) fireTrap(state, side, 'allyDestroyed', { kind: 'minion', iid: minion.iid }, { kind: 'minion', ...cardRef(side, minion) });
    }
  }
}

// ---------------------------------------------------------------------------------------------- traps

/** Fires the oldest face-down trap of `owner` matching `trigger`; returns whether one fired. */
function fireTrap(state: MatchState, owner: Side, trigger: TrapTrigger, triggerRef: TargetRef | null, departedTarget?: LogTarget): boolean {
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
  const source = sourceFor(owner, trapCard, 'trap');
  s.stats.trapsFired += 1;
  const target = departedTarget ?? (triggerRef ? targetFor(state, triggerRef) : undefined);
  log(state, { t: 'trap', side: owner, source, target, cardId: def.id, ...(triggerRef?.kind === 'minion' ? { iids: [triggerRef.iid] } : {}), text: `${sideName(state, owner)} lật bẫy ${def.name}!` });
  runEffects(state, owner, def.effects, { source, chosen: null, trigger: triggerRef, bonus: spellBonus(trapCard.level, def.rarity), spellDamage: 0, combo: false });
  resolveDeaths(state);
  checkEnd(state);
  return true;
}

// ---------------------------------------------------------------------------------------------- actions

function playCard(state: MatchState, side: Side, handIndex: number, targetId?: string, position: Position = 'attack', slotId?: string): void {
  const s = state[side];
  const card = s.hand[handIndex];
  if (!card) throw new EngineError('Lá bài không còn trên tay.');
  const def = effectiveCardDef(card.cardId, state.balance);
  const cost = cardCost(def, card.level);
  if (cost > s.mana) throw new EngineError(`Không đủ mana: cần ${cost}, còn ${s.mana}.`);
  const occupied = occupiedSlots(s.board);
  const freeSlot = nextFreeSlot(s.formation, occupied);
  if (def.type === 'minion' && !freeSlot) throw new EngineError('Sân đã đầy hoặc các ô đội hình đã đầy.');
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
  const chosenSlot = def.type === 'minion'
    ? (slotId ? slotFor(s.formation, slotId) : nextFreeSlot(s.formation, occupied, position === 'defense' ? 'frontline' : 'backline') ?? freeSlot)
    : undefined;
  if (def.type === 'minion' && (!chosenSlot || occupied.has(chosenSlot.id))) throw new EngineError('Chọn một ô trống hợp lệ trong đội hình.');
  s.phase = 'main';
  const combo = s.playedThisTurn > 0;
  s.mana -= cost;
  s.hand.splice(handIndex, 1);
  if (def.type === 'trap') {
    const trap: TrapInstance = { iid: card.iid, cardId: card.cardId, level: card.level, setTurn: state.turn };
    s.traps.push(trap);
    // The opponent must not learn which trap was set: only the owner's own log names it (PvP: the service redacts it per viewer).
    log(state, { t: 'set', side, iids: [trap.iid], amount: cost, ...(side === 'player' || state.pvp ? { cardId: card.cardId } : {}), text: side === 'player' && !state.pvp ? `Bạn úp bẫy ${def.name}.` : `${sideName(state, side)} úp một lá bẫy.` });
    s.playedThisTurn += 1;
    return;
  }
  const source = sourceFor(side, card, 'play');
  log(state, { t: 'play', side, source, target: chosen ? targetFor(state, chosen) : undefined, cardId: card.cardId, iids: [card.iid], amount: cost,
    text: `${sideName(state, side)} chơi ${def.name}${chosen ? ` lên ${describeTarget(state, chosen)}` : ''}${def.type === 'minion' && position === 'defense' ? ' ở thế thủ' : ''}.` });
  if (def.type === 'minion') {
    const minion = makeMinion(state, card, positionForLane(chosenSlot!.lane));
    placeMinion(state, side, minion, m => `${def.name} ${m.attack}/${m.health} vào sân ${state.pvp ? ownerName(state, side) : side === 'player' ? 'của bạn' : 'AI'} (${POSITION_VI[m.position]}).`, chosenSlot);
    s.stats.minionsPlayed += 1;
    if (minion.keywords.includes('taunt')) s.stats.tauntsPlayed += 1;
    runEffects(state, side, def.effects, { source: sourceFor(side, minion, 'enter'), self: minion, chosen, trigger: null, bonus: 0, spellDamage: 0, combo });
    s.playedThisTurn += 1;
    resolveDeaths(state);
    if (state.status === 'active' && onBoard(state, minion)) fireTrap(state, other(side), 'enemySummon', { kind: 'minion', iid: minion.iid });
  } else {
    s.stats.spellsPlayed += 1;
    const spellDamage = s.board.filter(m => hasKeyword(m, 'spellPower')).length * STAT_SCALE;
    runEffects(state, side, def.effects, { source, chosen, trigger: null, bonus: spellBonus(card.level, def.rarity), spellDamage, combo });
    s.playedThisTurn += 1;
    resolveDeaths(state);
    if (state.status === 'active') fireTrap(state, other(side), 'enemySpell', null);
  }
  resolveDeaths(state);
  checkEnd(state);
}
function describeTarget(state: MatchState, ref: TargetRef): string {
  if (ref.kind === 'hero') return heroName(state, ref.side);
  const found = findMinion(state, ref.iid);
  return found ? cardDef(found.minion.cardId).name : 'mục tiêu';
}
function sellMinion(state: MatchState, side: Side, iid: number): void {
  const s = state[side];
  const index = s.board.findIndex(m => m.iid === iid);
  if (index < 0) throw new EngineError('Sinh v\u1eadt n\u00e0y kh\u00f4ng c\u00f3 tr\u00ean s\u00e2n c\u1ee7a b\u1ea1n.');
  const minion = s.board[index]!;
  const def = effectiveCardDef(minion.cardId, state.balance);
  const refund = Math.floor(cardCost(def, minion.level) / 2);
  clearShapeMarksForSource(state, minion.iid);
  s.board.splice(index, 1);
  s.mana += refund;
  s.phase = 'main';
  log(state, { t: 'sell', side, iids: [iid], cardId: minion.cardId, amount: refund, text: `${sideName(state, side)} bán ${def.name}, nhận ${refund} mana.` });
  clearDepartedPoison(state, new Set([iid]));
}
function attack(state: MatchState, side: Side, attackerIid: number, targetId: string): void {
  const attacker = state[side].board.find(m => m.iid === attackerIid);
  if (!attacker) throw new EngineError('Sinh vật này không có trên sân của bạn.');
  if (attacker.position === 'defense') throw new EngineError('Sinh vật ở thế thủ không tấn công được. Đổi sang thế công trước.');
  if (attacker.frozen) throw new EngineError('Sinh vật đang bị đóng băng.');
  if (attacker.attack <= 0) throw new EngineError('Sinh vật này không có công để tấn công.');
  if (attacker.attacksLeft <= 0) throw new EngineError(attacker.summonedTurn === state.turn && !hasKeyword(attacker, 'rush') ? 'Sinh vật vừa vào sân, lượt sau mới đánh được.' : 'Sinh vật này đã tấn công trong lượt.');
  const ref = parseTarget(targetId);
  const options = attackOptions(state, side, attacker);
  if (!ref || !options.some(o => targetKey(o) === targetKey(ref))) {
    const enemy = state[other(side)];
    if (ref?.kind === 'hero' && ref.side === other(side)) {
      if (visibleFrontline(enemy.formation, enemy.board).length) {
        throw new EngineError(hasKeyword(attacker, 'rush')
          ? 'Xông chỉ đánh thẳng tướng trong lượt vào sân. Hàng thủ còn sinh vật: phải tấn công hàng thủ trước.'
          : 'Hàng thủ còn sinh vật: phải tấn công hàng thủ trước.');
      }
    }
    throw new EngineError('Mục tiêu tấn công không hợp lệ.');
  }
  state[side].phase = 'main';
  attacker.attacksLeft -= 1;
  attacker.attacksUsed = (attacker.attacksUsed ?? 0) + 1;
  attacker.canSwitch = false;
  if (!hasPermanentStealth(attacker)) attacker.stealth = false;
  const source = sourceFor(side, attacker, 'attack'), target = targetFor(state, ref);
  log(state, { t: 'attack', side, source, target, iids: [attacker.iid, ...(ref.kind === 'minion' ? [ref.iid] : [])], stealth: attacker.stealth, ...(ref.kind === 'hero' ? { hero: ref.side } : {}),
    text: `${cardDef(attacker.cardId).name} tấn công ${describeTarget(state, ref)}.` });
  // Yu-Gi-Oh: traps answer the attack declaration before damage. A dead or frozen attacker (or a vanished target) cancels the attack.
  if (fireTrap(state, other(side), 'enemyAttack', { kind: 'minion', iid: attacker.iid })) {
    if (state.status !== 'active') return;
    const targetGone = ref.kind === 'minion' && !findMinion(state, ref.iid);
    if (!onBoard(state, attacker) || attacker.frozen || attacker.health <= 0 || targetGone) {
      log(state, { t: 'cancel', side, source, target, iids: [attacker.iid], text: 'Đòn tấn công bị hủy.' });
      resolveDeaths(state); checkEnd(state);
      return;
    }
  }
  if (ref.kind === 'hero') dealDamage(state, side, ref, attacker.attack, { attacker });
  else {
    const found = findMinion(state, ref.iid);
    if (found) {
      const defender = found.minion;
      if (defender.position === 'defense') {
        // A strike above the defender's health breaks it with no counter. A weaker strike lands at half strength and the
        // defender strikes back at the attacking creature with its own attack, like an attack-position counter.
        const breaksDefense = attacker.attack > defender.health;
        const strike = breaksDefense ? attacker.attack : Math.max(1, Math.floor(attacker.attack / 2));
        dealDamage(state, side, ref, strike, { attacker });
        if (!breaksDefense && defender.health > 0) dealDamage(state, found.side, { kind: 'minion', iid: attacker.iid }, defender.attack, { attacker: defender, counter: true });
      } else {
        dealDamage(state, side, ref, attacker.attack, { attacker });
        if (defender.health > 0) dealDamage(state, found.side, { kind: 'minion', iid: attacker.iid }, defender.attack, { attacker: defender, counter: true });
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
    case 'sell': sellMinion(state, side, action.iid); break;
    case 'position': throw new EngineError('Vị trí sinh vật do Formation quyết định.');
    case 'endTurn': endTurn(state); break;
    default: throw new EngineError('Hành động không hợp lệ.');
  }
}
