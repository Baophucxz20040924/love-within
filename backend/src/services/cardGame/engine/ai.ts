import { effectiveCardDef, type CardDef, type Effect } from '../../../config/cardGame/cards.js';
import { RULES, STAT_SCALE as U, cardCost, type Difficulty } from '../../../config/cardGame/rules.js';
import { apply, legalMoves, parseTarget, poisonStackCount, targetKey } from './engine.js';
import { pick } from './rng.js';
import type { Action, MatchState, Minion, Position } from './types.js';

/**
 * Heuristic opponent. Runs in a few milliseconds and never calls out. The AI follows the same rules as the
 * player (mana, draws, board size, positions, traps); only its deck and card levels differ per difficulty.
 * Turn order: position changes → plays (minions, spells, traps) → attacks → end.
 */
export function runAiTurn(state: MatchState): void {
  const skipped = new Set<number>();
  for (let guard = 0; guard < 80 && state.status === 'active' && state.whoseTurn === 'ai'; guard++) {
    const action = choosePlay(state) ?? chooseAttack(state, skipped) ?? ({ type: 'endTurn' } as Action);
    try { apply(state, 'ai', action); }
    catch {
      if (action.type === 'attack') skipped.add(action.attackerIid);
      else if (action.type !== 'endTurn') apply(state, 'ai', { type: 'endTurn' });
      else return;
    }
  }
  if (state.status === 'active' && state.whoseTurn === 'ai') apply(state, 'ai', { type: 'endTurn' });
}

/** Board value in stat points (tens): shields and keywords count as a little extra body. */
const poisonTick = (m: Minion) => m.shield ? 0 : RULES.poisonDamagePerStack * poisonStackCount(m.poisonEffects);
const value = (m: Minion) => m.attack + Math.max(0, m.health - poisonTick(m)) + (m.shield ? 2 * U : 0) + (m.keywords.length ? U : 0);
const primary = (def: CardDef): Effect | undefined => def.effects?.[0];
const wantsCombo = (def: CardDef) => (def.effects ?? []).some(e => e.if === 'combo');
const byAttackDesc = (a: Minion, b: Minion) => b.attack - a.attack || b.health - a.health;
const byValueDesc = (a: Minion, b: Minion) => value(b) - value(a);
const ref = (m: Minion) => targetKey({ kind: 'minion', iid: m.iid });
const faceId = targetKey({ kind: 'hero', side: 'player' });

/** Can this attacker kill `v` this turn without bouncing off a wall? */
function canKill(m: Minion, v: Minion): boolean {
  if (v.shield) return false;
  if (v.position === 'defense') return m.attack > v.health;
  return m.attack >= v.health;
}
/** A wall in defense whose health beats our attack only takes half damage and strikes back at the attacker. */
const bounces = (m: Minion, v: Minion) => v.position === 'defense' && !v.shield && m.attack < v.health;

// ---------------------------------------------------------------------------------------------- positions
function summonPosition(state: MatchState, def: CardDef): Position {
  if (state.difficulty === 'easy' || def.type !== 'minion') return 'attack';
  const attack = def.attack ?? 0, health = def.health ?? 1;
  if (attack === 0) return 'defense';
  const strongest = state.player.board.reduce((max, m) => Math.max(max, m.position === 'attack' ? m.attack : 0), 0);
  const ready = def.keywords?.includes('rush');
  return !ready && strongest >= health && attack <= 2 * U ? 'defense' : 'attack';
}
// ---------------------------------------------------------------------------------------------- plays

function choosePlay(state: MatchState): Action | null {
  const legal = legalMoves(state, 'ai');
  if (!legal.playable.length) return null;
  const difficulty = state.difficulty;
  const hand = state.ai.hand;
  if (difficulty === 'easy') {
    const index = legal.playable[0]!;
    const options = legal.targets[index];
    const choice = options ? pick(state, options) : undefined;
    return { type: 'play', handIndex: index, ...(choice ? { targetId: choice } : {}) };
  }
  const definitions = hand.map(card => effectiveCardDef(card.cardId, state.balance));
  const comboReady = state.ai.playedThisTurn > 0;
  const ordered = [...legal.playable].sort((a, b) => {
    const da = definitions[a]!, db = definitions[b]!;
    const score = (d: CardDef, index: number) => cardCost(d, hand[index]!.level) + (d.type === 'minion' ? 1 : 0)
      // Combo cards wait until something else has been played; zero-cost enablers go first; traps are set last with spare mana.
      + (wantsCombo(d) && !comboReady ? -50 : 0) + (d.cost === 0 ? 20 : 0) + (d.type === 'trap' ? -30 : 0);
    return score(db, b) - score(da, a);
  });
  for (const index of ordered) {
    const def = definitions[index]!;
    if (def.type === 'trap') {
      // Keep one trap slot for the turn's best trap; never set a trap instead of developing an empty board early.
      if (state.ai.board.length === 0 && hand.some((card, i) => definitions[i]!.type === 'minion' && cardCost(definitions[i]!, card.level) <= state.ai.mana)) continue;
      return { type: 'play', handIndex: index };
    }
    const plan = planSpellOrMinion(state, def, legal.targets[index], difficulty);
    if (plan) return { type: 'play', handIndex: index, ...(plan.targetId ? { targetId: plan.targetId } : {}), ...(def.type === 'minion' ? { position: summonPosition(state, def) } : {}) };
  }
  return null;
}

function enemyMinions(state: MatchState, options?: string[]): Minion[] {
  const board = state.player.board;
  if (!options) return board;
  return options.map(parseTarget).flatMap(r => (r?.kind === 'minion' ? board.filter(m => m.iid === r.iid) : []));
}
function ownMinions(state: MatchState, options?: string[]): Minion[] {
  const board = state.ai.board;
  if (!options) return board;
  return options.map(parseTarget).flatMap(r => (r?.kind === 'minion' ? board.filter(m => m.iid === r.iid) : []));
}

function planSpellOrMinion(state: MatchState, def: CardDef, options: string[] | undefined, difficulty: Difficulty): { targetId?: string } | null {
  const effect = primary(def);
  if (def.type === 'minion') {
    if (!effect || !options) return {};
    // A minion with a chosen battlecry must name a target when one exists: take the planner's pick or the first option.
    return planEffect(state, effect, options, difficulty, def) ?? { targetId: options[0]! };
  }
  if (!effect) return {};
  return planEffect(state, effect, options, difficulty, def);
}

function planEffect(state: MatchState, effect: Effect, options: string[] | undefined, difficulty: Difficulty, def: CardDef): { targetId?: string } | null {
  const enemyHero = state.player, me = state.ai;
  const hard = difficulty === 'hard';
  switch (effect.k) {
    case 'timedDamage':
    case 'damage': {
      if (options) {
        const minions = enemyMinions(state, options).filter(m => !m.shield && m.health <= effect.n).sort(byAttackDesc);
        if (minions.length && (!hard || minions[0]!.attack >= 2 * U || enemyMinions(state).length >= 3)) return { targetId: ref(minions[0]!) };
        const canFace = options.includes(faceId);
        if (canFace && enemyHero.hp <= effect.n) return { targetId: faceId };
        if (canFace && (!hard || enemyHero.board.length === 0)) return { targetId: faceId };
        if (!canFace && def.type === 'spell') { const any = enemyMinions(state, options).sort(byValueDesc)[0]; return any && (any.health <= effect.n || !hard) ? { targetId: ref(any) } : null; }
        return null;
      }
      if (effect.target === 'enemyHero') return {};
      if (effect.target === 'allEnemyMinions') {
        const board = enemyHero.board;
        const killable = board.filter(m => !m.shield && m.health <= effect.n).length;
        return board.length >= 2 || killable >= 1 ? {} : null;
      }
      if (effect.target === 'allMinions') {
        const mine = me.board.reduce((sum, m) => sum + (m.health <= effect.n ? value(m) : 0), 0);
        const theirs = enemyHero.board.reduce((sum, m) => sum + (m.health <= effect.n ? value(m) : 0), 0);
        return theirs >= mine + 3 * U ? {} : null;
      }
      return {};
    }
    case 'splitDamage':
    case 'randomDamage': return enemyHero.board.length >= 1 || enemyHero.hp <= effect.n + 4 * U || def.type === 'minion' ? {} : null;
    case 'heal': {
      if (options) {
        const own = ownMinions(state, options).filter(m => m.health < m.maxHealth).sort(byValueDesc);
        if (own.length && own[0]!.maxHealth - own[0]!.health >= 2 * U) return { targetId: ref(own[0]!) };
        const selfId = targetKey({ kind: 'hero', side: 'ai' });
        return options.includes(selfId) && me.hp <= me.maxHp - effect.n ? { targetId: selfId } : null;
      }
      return me.hp <= me.maxHp - Math.min(4 * U, effect.n) || def.type === 'minion' ? {} : null;
    }
    case 'draw': return me.deck.length || def.type === 'minion' ? {} : null;
    case 'discard': return effect.side === 'enemy' || def.type === 'minion'
      ? (effect.side === 'self' && !me.hand.length && hard ? null : {})
      : (me.hand.length ? {} : null);
    case 'buff': case 'shield': case 'grant': {
      if (!options) return {};
      if (effect.k === 'buff' && effect.attack < 0) {
        const target = enemyMinions(state, options).sort(byAttackDesc)[0];
        return target && target.attack >= 3 * U ? { targetId: ref(target) } : null;
      }
      let own = ownMinions(state, options);
      if (effect.k === 'grant' && effect.keyword === 'rush') {
        const sleepy = own.filter(m => m.summonedTurn === state.turn && !m.keywords.includes('rush') && m.attacksLeft === 0 && !m.frozen && m.position === 'attack').sort(byAttackDesc);
        return sleepy.length && sleepy[0]!.attack >= 2 * U ? { targetId: ref(sleepy[0]!) } : null;
      }
      if (effect.k === 'grant' && effect.keyword === 'charge') {
        if (!state.player.board.some(m => m.position === 'defense' && !m.stealth)) return null;
        own = own.filter(m => m.position === 'attack' && !m.frozen && !m.keywords.includes('charge')
          && state.player.board.some(v => v.position === 'attack' && !v.stealth && canKill(m, v)));
      }
      own = own.sort((a, b) => (b.attacksLeft - a.attacksLeft) || byAttackDesc(a, b));
      return own.length ? { targetId: ref(own[0]!) } : null;
    }
    case 'silence': {
      const worthy = (m: Minion) => m.keywords.length > 0 || m.shield || value(m) >= 7 * U;
      if (options) {
        const target = enemyMinions(state, options).filter(worthy).sort(byValueDesc)[0];
        return target ? { targetId: ref(target) } : null;
      }
      return enemyHero.board.filter(worthy).length >= (hard ? 1 : 2) ? {} : null;
    }
    case 'freeze': {
      if (options) {
        const target = enemyMinions(state, options).filter(m => m.position === 'attack').sort(byAttackDesc)[0];
        return target && target.attack >= 2 * U ? { targetId: ref(target) } : null;
      }
      return enemyHero.board.reduce((sum, m) => sum + (m.position === 'attack' ? m.attack : 0), 0) >= 4 * U ? {} : null;
    }
    case 'destroy': {
      if (!options) return effect.target === 'allMinions' ? (enemyHero.board.length > me.board.length + 1 ? {} : null) : {};
      const target = enemyMinions(state, options).sort(byValueDesc)[0];
      const threshold = (hard ? 4 : 5) * U;
      return target && value(target) >= threshold ? { targetId: ref(target) } : null;
    }
    case 'transform': {
      if (!options) return {};
      const target = enemyMinions(state, options).sort(byValueDesc)[0];
      return target && value(target) >= (hard ? 5 : 6) * U ? { targetId: ref(target) } : null;
    }
    case 'swapStats': {
      if (!options) return {};
      const enemy = enemyMinions(state, options).filter(m => m.attack - m.health >= 2 * U).sort((a, b) => (b.attack - b.health) - (a.attack - a.health))[0];
      if (enemy) return { targetId: ref(enemy) };
      const own = ownMinions(state, options).filter(m => m.health - m.attack >= 3 * U && m.attacksLeft > 0 && m.position === 'attack').sort((a, b) => (b.health - b.attack) - (a.health - a.attack))[0];
      return own ? { targetId: ref(own) } : null;
    }
    case 'summonCopy': {
      if (!options) return {};
      const pool = effect.target === 'chosenEnemyMinion' ? enemyMinions(state, options) : ownMinions(state, options);
      const target = pool.sort(byValueDesc)[0];
      return target && (value(target) >= 4 * U || def.type === 'minion') ? { targetId: ref(target) } : null;
    }
    case 'copyToHand': {
      if (!options) return {};
      const target = [...enemyMinions(state, options), ...ownMinions(state, options)].sort(byValueDesc)[0];
      return target ? { targetId: ref(target) } : null;
    }
    case 'markForRemoval': {
      if (!options) return {};
      const target = enemyMinions(state, options).sort(byValueDesc)[0];
      return target ? { targetId: ref(target) } : null;
    }
    case 'summon': case 'gainMana': return {};
    default: return def.type === 'minion' ? {} : null;
  }
}

// ---------------------------------------------------------------------------------------------- attacks

function chooseAttack(state: MatchState, skipped: Set<number>): Action | null {
  const legal = legalMoves(state, 'ai');
  const attackers = state.ai.board.filter(m => legal.attackers[m.iid] && !skipped.has(m.iid)).sort(byAttackDesc);
  if (!attackers.length) return null;
  if (state.difficulty === 'easy') {
    const m = attackers[0]!, targets = legal.attackers[m.iid]!;
    if (targets.includes(faceId)) return { type: 'attack', attackerIid: m.iid, targetId: faceId };
    // Even the easy AI will not throw a monster into a wall it cannot break.
    const victims = enemyMinions(state, targets).filter(v => !bounces(m, v));
    if (!victims.length) { skipped.add(m.iid); return chooseAttack(state, skipped); }
    const target = pick(state, victims) ?? victims[0]!;
    return { type: 'attack', attackerIid: m.iid, targetId: ref(target) };
  }
  const hard = state.difficulty === 'hard';
  const facers = attackers.filter(m => legal.attackers[m.iid]!.includes(faceId));
  if (facers.length && facers.reduce((sum, m) => sum + m.attack * m.attacksLeft, 0) >= state.player.hp) return { type: 'attack', attackerIid: facers[0]!.iid, targetId: faceId };
  for (const m of attackers) {
    const targets = legal.attackers[m.iid]!;
    const victims = enemyMinions(state, targets).filter(v => !bounces(m, v));
    const killable = victims.filter(v => canKill(m, v));
    // Removing a living poison source saves future ticks on every ally it hit.
    const threat = (v: Minion) => {
      const affected = [state.ai.heroPoisonEffects, ...state.ai.board.map(ally => ally.poisonEffects)];
      const stacks = affected.reduce((sum, effects) => sum + (effects?.find(e => e.sourceIid === v.iid)?.stacks ?? 0), 0);
      return value(v) + stacks * RULES.poisonDamagePerStack;
    };
    const kills = killable.filter(v => poisonTick(v) < v.health).sort((a, b) => threat(b) - threat(a));
    if (kills[0] && (!targets.includes(faceId) || threat(kills[0]) >= m.attack)) {
      return { type: 'attack', attackerIid: m.iid, targetId: ref(kills[0]) };
    }
    if (targets.includes(faceId)) return { type: 'attack', attackerIid: m.iid, targetId: faceId };
    if (!hard) {
      // Normal keeps pressure on attack-position bodies it can hit back harder than they hit it.
      const soft = victims.filter(v => v.position === 'attack' && v.attack < m.attack && v.attack < m.health).sort((a, b) => a.health - b.health)[0];
      if (soft) return { type: 'attack', attackerIid: m.iid, targetId: ref(soft) };
    }
    skipped.add(m.iid);
  }
  return null;
}
