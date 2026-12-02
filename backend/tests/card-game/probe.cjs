'use strict';
// Ad-hoc balance probe: random player vs AI, grouped by difficulty and end reason. Not part of the test suite.
const { loader } = require('./harness.cjs');
const load = loader();
const cards = load('config/cardGame/cards.ts');
const rules = load('config/cardGame/rules.ts');
const decks = load('config/cardGame/decks.ts');
const engine = load('services/cardGame/engine/engine.ts');
const { runAiTurn } = load('services/cardGame/engine/ai.ts');
const rng = load('services/cardGame/engine/rng.ts');
const deck = (ids, level = 0) => ({ deckName: 'T', cards: ids.map(cardId => ({ cardId, level })) });
function randomLegal(state, r) {
  const legal = engine.legalMoves(state, 'player');
  const options = [];
  for (const index of legal.playable) {
    const targets = legal.targets[index];
    const position = rng.nextInt(r, 3) === 0 ? 'defense' : 'attack';
    if (targets) options.push({ type: 'play', handIndex: index, targetId: targets[rng.nextInt(r, targets.length)], position });
    else options.push({ type: 'play', handIndex: index, position });
  }
  for (const [iid, targets] of Object.entries(legal.attackers)) options.push({ type: 'attack', attackerIid: Number(iid), targetId: targets[rng.nextInt(r, targets.length)] });
  if (!options.length || rng.nextInt(r, 8) === 0) return { type: 'endTurn' };
  return options[rng.nextInt(r, options.length)];
}
const pool = cards.COLLECTIBLE_CARDS.map(c => c.id);
const games = Number(process.argv[2] || process.env.CARD_PROBE_GAMES || 120);
const seedStart = Number(process.env.CARD_PROBE_SEED || 1);
if (!Number.isSafeInteger(games) || games < 1 || games > 100000 || !Number.isSafeInteger(seedStart) || seedStart < 1) throw new Error('Invalid game count/seed');
const fixedPlayer = process.env.CARD_PROBE_STARTER === '1' ? decks.STARTER_DECK_CARDS : null;
const playerBot = process.env.CARD_PROBE_PLAYER === 'ai' ? 'ai' : 'random';
const output = process.env.CARD_PROBE_OUTPUT || null;
/** Run the existing heuristic as a competent player by mirroring both sides temporarily. */
function runPlayerBot(state) {
  const savedDifficulty = state.difficulty;
  const flip = seat => seat === 'player' ? 'ai' : 'player';
  const mirrorPending = () => {
    for (const effect of state.timedDamage ?? []) {
      effect.source = flip(effect.source);
      effect.owner = flip(effect.owner);
      if (effect.target.kind === 'hero') effect.target.side = flip(effect.target.side);
    }
  };
  mirrorPending();
  const originalPlayer = state.player;
  state.player = state.ai;
  state.ai = originalPlayer;
  state.whoseTurn = 'ai';
  state.difficulty = 'normal';
  runAiTurn(state);
  state.difficulty = savedDifficulty;
  const side = state.player;
  state.player = state.ai;
  state.ai = side;
  mirrorPending();
  // The swapped engine ended its synthetic AI turn; translate back to the real player's turn.
  state.whoseTurn = state.whoseTurn === 'ai' ? 'player' : 'ai';
  if (state.winner && state.winner !== 'draw') state.winner = state.winner === 'ai' ? 'player' : 'ai';
  // Engine terminal statuses are relative to the swapped sides, so restore the real player's result.
  if (state.status === 'won') state.status = 'lost';
  else if (state.status === 'lost') state.status = 'won';
}
const stats = {};
for (const difficulty of rules.DIFFICULTIES) {
  for (const ai of decks.AI_DECKS[difficulty].decks) {
    const key = `${difficulty}/${ai.name}`;
    const st = stats[key] = { won: 0, lost: 0, draw: 0, hp: 0, turnLimit: 0, turns: 0, aiHp: 0, playerHp: 0, aiDef: 0, aiAtk: 0, aiAttacks: 0, pAttacks: 0, peakMana: 0, finalMana: 0, games }; // games per AI deck: see CLI arg 2 or CARD_PROBE_GAMES

    for (let seed = seedStart; seed < seedStart + games; seed++) {
      const r = { rng: seed * 7919 + key.length };
      const ids = fixedPlayer ? [...fixedPlayer] : Array.from({ length: 20 }, () => pool[rng.nextInt(r, pool.length)]); // CARD_PROBE_STARTER=1 uses the real starter deck.
      const s = engine.createMatch({ id: 'p', difficulty, seed, now: '2026-01-01T00:00:00.000Z', player: deck(ids, 0), ai: deck(ai.cards, decks.AI_DECKS[difficulty].level) });
      if (s.whoseTurn === 'ai') runAiTurn(s);
      let guard = 0;
      while (s.status === 'active' && guard++ < 2000) {
        st.peakMana = Math.max(st.peakMana, s.player.mana, s.ai.mana);
        if (playerBot === 'ai') {
          runPlayerBot(s);
        } else {
          const a = randomLegal(s, r);
          if (a.type === 'attack') st.pAttacks++;
          engine.apply(s, 'player', a);
        }
        if (s.status === 'active' && s.whoseTurn === 'ai') {
          const before = s.log.length;
          runAiTurn(s);
          st.aiAttacks += s.log.slice(before).filter(e => e.t === 'attack' && e.side === 'ai').length;
          for (const mm of s.ai.board) { if (mm.position === 'defense') st.aiDef++; else st.aiAtk++; }
        }
      }
      if (s.status === 'active') throw new Error('Probe failed to terminate');
      st[s.status]++;
      st.finalMana += s.player.mana;
      st[s.endReason === 'turnLimit' ? 'turnLimit' : 'hp']++;
      st.turns += s.turn; st.aiHp += s.ai.hp; st.playerHp += s.player.hp;
    }
    st.finalMana = Math.round(st.finalMana / games); st.turns = Math.round(st.turns / games); st.aiHp = Math.round(st.aiHp / games); st.playerHp = Math.round(st.playerHp / games); st.winRate = `${(st.won / games * 100).toFixed(1)}%`; st.aiWinRate = `${(st.lost / games * 100).toFixed(1)}%`; st.drawRate = `${(st.draw / games * 100).toFixed(1)}%`; delete st.games; delete st.hp; delete st.turnLimit; delete st.aiDef; delete st.aiAtk; delete st.aiAttacks; delete st.pAttacks;
  }
}
console.table(stats);
if (output) require('fs').writeFileSync(output, JSON.stringify({ ruleVersion: rules.RULE_VERSION, seedStart, games, playerBot, fixedPlayer: Boolean(fixedPlayer), stats }, null, 2));
