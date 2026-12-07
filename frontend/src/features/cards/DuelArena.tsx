import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ApiRequestError } from '../../lib/apiClient';
import { CardArt } from './CardArt';
import { CardFace } from './CardFace';
import { DuelEffects, duelEffectDuration, type DuelEffectCue } from './DuelEffects';
import { duelBeats, duelCue, type DuelBeat } from './duelPlayback';
import { KEYWORD_BADGE, KEYWORD_HELP, KEYWORD_LABEL, cardCost, cardKeywords, cardText, hasNoAbility, keywordHelpText, levelSummary, ruleTermsFor, scaledStats, upgradeKind, visibleKeywords } from './presentation';
import type { Action, CardDef, Catalog, FormationSlot, FormationSnapshot, Keyword, LegalMoves, LogEvent, MatchReward, MatchView, Minion } from './types';

type Selection = { kind: 'hand'; index: number } | { kind: 'minion'; iid: number } | null;
interface Narration { beats: DuelBeat[]; index: number; ownCount: number; final: MatchView; reward: MatchReward | null }
interface AttackMotion { attackerIid: number; targetIid?: number; hero?: 'player' | 'ai' }
interface CombatFlash { iids: number[]; hero?: 'player' | 'ai'; amount?: number; kind: string }
type Speed = 'slow' | 'normal' | 'fast';
const SPEED_MS: Record<Speed, number> = { slow: 2200, normal: 1500, fast: 850 };
const SPEED_LABEL: Record<Speed, string> = { slow: 'Chậm', normal: 'Vừa', fast: 'Nhanh' };
/** Events that deserve a longer beat than a plain state change. */
const WEIGHT: Record<string, number> = { trap: 1.9, play: 1.4, attack: 1.3, death: 1.2, transform: 1.4, end: 1.5, cancel: 1.3, turn: 0.7, draw: 0.6, mana: 0.6, set: 1.1, position: 0.9, sell: 1.1, shield: 1.3, poison: 1.5 };
const NO_MOVES: LegalMoves = { playable: [], targets: {}, attackers: {}, positions: [], slots: [], sellable: [] };
export const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const readSpeed = (): Speed => { try { const v = localStorage.getItem('lw.cards.speed'); return v === 'slow' || v === 'fast' ? v : 'normal'; } catch { return 'normal'; } };
/** The opponent's played and set cards stay out of the log: the board and the following events tell the story. */
export const inHistory = (event: LogEvent) => !(event.side === 'ai' && (event.t === 'play' || event.t === 'set'));
const feedbackKind = (event: LogEvent) => event.t === 'damage' && event.cause === 'poison' ? 'poison' : event.t;

/** Everything that differs between the AI opponent and a friend. */
export interface DuelOpponent {
  /** Hero bar title: "Tướng AI" or the friend's name. */
  title: string;
  /** The enemy hero mid-sentence: "tướng AI", "tướng của Lan". */
  heroRef: string;
  portrait: ReactNode;
  /** Header and button while the opponent's moves are replayed: "AI đang đi…". */
  acting: string;
  /** Header while the opponent holds the turn and nothing is replayed. */
  waiting: string;
  /** End-turn button while waiting for the opponent. */
  waitingButton: string;
}
export interface DuelSubmitResult { final: MatchView; events: LogEvent[]; reward: MatchReward | null; revision?: number }
/** A newer server view. With `revision`, the log entries after the shown revision are replayed before the view is adopted. */
export interface DuelIncoming { view: MatchView; revision?: number; log?: { revision: number; events: LogEvent[] }[] }

interface Props {
  initial: MatchView;
  initialRevision?: number;
  incoming: DuelIncoming | null;
  catalog: Catalog;
  byId: Map<string, CardDef>;
  initialHistory: LogEvent[];
  opponent: DuelOpponent;
  /** Card level used to mirror the opponent's summons while their turn is replayed. */
  opponentLevel: number;
  /** Second header line. */
  meta: (view: MatchView) => ReactNode;
  leaveLabel: string;
  submit: (action: Action, revision: number) => Promise<DuelSubmitResult | null>;
  /** The server moved first (another device, the opponent, expiry): resync. */
  onStale: () => Promise<unknown> | void;
  onRevision?: (revision: number) => void;
  renderEnd: (ctx: { view: MatchView; reward: MatchReward | null }) => ReactNode;
}

/** The duel board shared by the AI and friends modes. Server-authoritative: it renders views, sends actions and replays the opponent's events. */
export function DuelArena({ initial, initialRevision = 0, incoming, catalog, byId, initialHistory, opponent, opponentLevel, meta, leaveLabel, submit, onStale, onRevision, renderEnd }: Props) {
  const [view, setView] = useState<MatchView>(initial);
  const [narration, setNarration] = useState<Narration | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<LogEvent[]>(initialHistory);
  const [flashes, setFlashes] = useState<CombatFlash[]>([]);
  const [attackMotion, setAttackMotion] = useState<AttackMotion | null>(null);
  const [cue, setCue] = useState<DuelEffectCue | null>(null);
  const arenaRef = useRef<HTMLDivElement>(null);
  const cueId = useRef(0);
  const def = useCallback((id: string) => byId.get(id), [byId]);
  const [reward, setReward] = useState<MatchReward | null>(null);
  const [showEnd, setShowEnd] = useState(initial.status !== 'active');
  const [confirmConcede, setConfirmConcede] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspectIid, setInspect] = useState<number | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [speed, setSpeed] = useState<Speed>(readSpeed);
  const [summonSlot, setSummonSlot] = useState<string | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const appliedNarration = useRef<Narration | null>(null);
  const revisionRef = useRef(initialRevision);
  const logEnd = useRef<HTMLLIElement>(null);
  const showCue = useCallback((effect: Omit<DuelEffectCue, 'id'> | null) => {
    if (effect) setCue({ ...effect, id: ++cueId.current });
  }, []);
  const showStaticCue = useCallback((beats: DuelBeat[], initialBoard: MatchView) => {
    let board = initialBoard;
    let latest: Omit<DuelEffectCue, 'id'> | null = null;
    let reveal: DuelBeat['reveal'];
    for (const beat of beats) {
      latest = duelCue(beat, board, byId) ?? latest;
      reveal = beat.reveal ?? reveal;
      board = beat.events.reduce((v, entry) => applyEvent(v, entry, def, opponentLevel), board);
    }
    showCue(reveal ?? latest);
  }, [byId, def, opponentLevel, showCue]);
  const markRevision = useCallback((revision: number) => {
    if (revision <= revisionRef.current) return;
    revisionRef.current = revision;
    onRevision?.(revision);
  }, [onRevision]);
  useEffect(() => { try { localStorage.setItem('lw.cards.speed', speed); } catch { /* storage disabled */ } }, [speed]);
  // Server state can move underneath us (another tab, the opponent, expiry). Adopt it when we are idle.
  useEffect(() => {
    if (!incoming || narration || busy || incoming.view.id !== viewRef.current.id) return;
    if (incoming.revision === undefined) { setView(incoming.view); return; }
    if (incoming.revision <= revisionRef.current) return;
    const entries = (incoming.log ?? []).filter(entry => entry.revision > revisionRef.current);
    const contiguous = entries.length > 0 && entries[0]!.revision === revisionRef.current + 1;
    const events = entries.flatMap(entry => entry.events);
    markRevision(incoming.revision);
    if (contiguous && events.length && !reducedMotion()) {
      // The board on screen is exactly what the opponent acted on: replay their events on top of it.
      setSelection(null); setInspect(null); setSummonSlot(null); setConfirmConcede(false);
      setView(v => ({ ...v, legal: NO_MOVES }));
      setNarration({ beats: duelBeats(events, byId), index: 0, ownCount: 0, final: incoming.view, reward: null });
    } else {
      if (contiguous && events.length) showStaticCue(duelBeats(events, byId), viewRef.current);
      setHistory(h => [...h, ...events.filter(inHistory)]);
      setView(incoming.view);
    }
  }, [incoming, narration, busy, markRevision, showStaticCue, byId]);
  useEffect(() => { if (!flashes.length || narration) return; const t = setTimeout(() => setFlashes([]), 1400); return () => clearTimeout(t); }, [flashes, narration]);
  useEffect(() => { if (!attackMotion) return; const t = setTimeout(() => setAttackMotion(null), 1050); return () => clearTimeout(t); }, [attackMotion]);
  // A match can end without a local action (idle expiry, another device, the opponent): always surface the result screen.
  useEffect(() => { if (view.status !== 'active' && !narration && !showEnd) setShowEnd(true); }, [view.status, narration, showEnd]);
  useEffect(() => { if (logOpen) logEnd.current?.scrollIntoView({ block: 'end' }); }, [history, logOpen]);

  const myTurn = view.status === 'active' && view.whoseTurn === 'player' && !narration;
  const locked = busy || Boolean(narration) || !myTurn;

  // Resolve each cast or strike together, retaining every event in the match history.
  useEffect(() => {
    if (!narration || appliedNarration.current === narration) return;
    appliedNarration.current = narration;
    if (narration.index >= narration.beats.length) {
      appliedNarration.current = null;
      setNarration(null); setFlashes([]); setView(narration.final);
      if (narration.final.status !== 'active') { setReward(narration.reward); setShowEnd(true); }
      return;
    }
    const beat = narration.beats[narration.index]!;
    const effect = duelCue(beat, viewRef.current, byId);
    showCue(effect);
    setHistory(h => [...h, ...beat.events.filter(inHistory)]);
    setFlashes(combatFlashes(beat.events));
    if (effect?.kind === 'attack') {
      const attackerIid = beat.source?.iid ?? beat.events[0]?.iids?.[0];
      const impact = beat.events.find(e => e.t === 'damage' || (e.t === 'shield' && e.shield === false));
      if (attackerIid !== undefined) setAttackMotion({ attackerIid, targetIid: impact?.iids?.[0], hero: impact?.hero });
    }
    setView(v => beat.events.reduce((board, entry) => applyEvent(board, entry, def, opponentLevel), v));
  }, [narration, def, opponentLevel, byId, showCue]);
  useEffect(() => {
    const beat = narration?.beats[narration.index];
    if (!narration || !beat) return;
    const event = beat.events[0]!;
    const effect = duelCue(beat, viewRef.current, byId);
    const effectMs = effect ? duelEffectDuration(effect) : 0;
    const delay = narration.index < narration.ownCount
      ? Math.max(effectMs, effect ? SPEED_MS[speed] * 0.32 : 100)
      : Math.max(effectMs, SPEED_MS[speed] * (WEIGHT[feedbackKind(event)] ?? 1));
    const timer = setTimeout(() => setNarration(n => (n ? { ...n, index: n.index + 1 } : n)), delay);
    return () => clearTimeout(timer);
  }, [narration, speed, byId]);
  function skipNarration() {
    if (!narration) return;
    const nextEvent = narration.index + (appliedNarration.current === narration ? 1 : 0);
    appliedNarration.current = null;
    setHistory(h => [...h, ...narration.beats.slice(nextEvent).flatMap(beat => beat.events.filter(inHistory))]);
    setNarration(null); setFlashes([]); setCue(null); setAttackMotion(null); setView(narration.final);
    if (narration.final.status !== 'active') { setReward(narration.reward); setShowEnd(true); }
  }

  async function send(action: Action) {
    // Conceding is the one move allowed while the opponent holds the turn.
    if (busy || narration || view.status !== 'active' || (action.type !== 'concede' && !myTurn)) return;
    setBusy(true); setError(null); setSelection(null); setInspect(null);
    try {
      const r = await submit(action, revisionRef.current);
      if (!r) return;
      if (r.revision !== undefined) markRevision(r.revision);
      const events = r.events, final = r.final;
      const aiStart = events.findIndex(e => e.t === 'turn' && e.side === 'ai');
      const aiMana = events[aiStart - 1];
      const opponentStart = aiMana?.t === 'mana' && aiMana.side === 'ai' ? aiStart - 1 : aiStart;
      const mine = opponentStart === -1 ? events : events.slice(0, opponentStart);
      const ownBeats = duelBeats(mine, byId);
      const beats = opponentStart === -1 ? ownBeats : [...ownBeats, ...duelBeats(events.slice(opponentStart), byId)];
      if (!reducedMotion() && (opponentStart !== -1 || ownBeats.some(beat => beat.reveal || beat.source || beat.events[0]?.t === 'attack') ||
          mine.some(event => (event.t === 'shield' && event.shield === true) || event.cause === 'poison'))) {
        setView(v => ({ ...v, legal: NO_MOVES }));
        setNarration({ beats, index: 0, ownCount: ownBeats.length, final, reward: r.reward });
        return;
      }
      showStaticCue(beats, viewRef.current);
      setHistory(h => [...h, ...events.filter(inHistory)]);
      const lastBeat = beats[beats.length - 1];
      setFlashes(lastBeat ? combatFlashes(lastBeat.events) : []);
      setView(final);
      if (final.status !== 'active') { setReward(r.reward); setShowEnd(true); }
    } catch (e) {
      if (e instanceof ApiRequestError) {
        if (e.code === 'CARD_MATCH_OVER' || e.code === 'CARD_STATE_CHANGED') await onStale();
        else setError(e.message);
      } else setError('Không gửi được. Kiểm tra mạng rồi thử lại.');
    } finally { setBusy(false); }
  }

  // ---- selection and targeting
  const legal = view.legal;
  const selectedHand = selection?.kind === 'hand' ? view.player.hand[selection.index] : undefined;
  const selectedDef = selectedHand ? def(selectedHand.cardId) : undefined;
  const selectedHandKeywords = selectedDef ? cardKeywords(selectedDef) : [];
  const selectedLevel = selectedHand?.level ?? 0;
  const selectedStats = selectedDef?.type === 'minion' ? scaledStats(selectedDef, selectedLevel) : null;
  const selectedBonus = selectedDef && selectedLevel > 0 && upgradeKind(selectedDef) === 'numbers' ? levelSummary(selectedDef, selectedLevel) : '';
  const needsSummonSlot = selectedDef?.type === 'minion' && !summonSlot;
  const selectedMinion = selection?.kind === 'minion' ? view.player.board.find(m => m.iid === selection.iid) : undefined;
  const selectedMinionDef = selectedMinion ? def(selectedMinion.cardId) : undefined;
  const inspectEnemy = inspectIid === null ? undefined : view.ai.board.find(m => m.iid === inspectIid);
  const inspect = inspectEnemy ?? (inspectIid === null ? undefined : view.player.board.find(m => m.iid === inspectIid));
  const selectedTrap = selectedDef?.type === 'trap' && selectedDef.trigger ? catalog.trapTriggers[selectedDef.trigger] : undefined;
  const selectedMinionRefund = selectedMinionDef && selectedMinion ? Math.floor(cardCost(selectedMinionDef, selectedMinion.level) / 2) : 0;
  const targets: string[] | null = useMemo(() => {
    if (!myTurn || !selection) return null;
    if (selection.kind === 'hand') return needsSummonSlot ? null : legal.targets[selection.index] ?? null;
    return legal.attackers[selection.iid] ?? null;
  }, [myTurn, selection, legal, needsSummonSlot]);
  const targetable = (id: string) => Boolean(targets?.includes(id));
  function tapTarget(id: string) {
    if (!selection || !targets?.includes(id)) return;
    if (selection.kind === 'hand') void send({ type: 'play', handIndex: selection.index, targetId: id, ...(summonSlot ? { slotId: summonSlot } : {}) });
    else void send({ type: 'attack', attackerIid: selection.iid, targetId: id });
  }
  /** A tap that does not pick a target reads the minion: its effects and keywords show at once, no extra tap. */
  function readMinion(m: Minion) {
    setError(null); setSelection(null); setSummonSlot(null);
    setInspect(iid => (iid === m.iid ? null : m.iid));
  }
  function tapEnemyMinion(m: Minion) {
    if (selection && targetable(`m:${m.iid}`)) { tapTarget(`m:${m.iid}`); return; }
    readMinion(m);
  }
  function tapHand(index: number) {
    if (locked) return;
    setError(null); setInspect(null); setSummonSlot(null);
    setSelection(s => (s?.kind === 'hand' && s.index === index ? null : { kind: 'hand', index }));
  }
  function tapOwnMinion(m: Minion) {
    // Outside your turn (or while a move resolves) your own minions can still be read.
    if (locked) { readMinion(m); return; }
    if (selection?.kind === 'hand' && targetable(`m:${m.iid}`)) { tapTarget(`m:${m.iid}`); return; }
    setError(null); setInspect(null);
    // Own minions always open the action panel (attack / sell / details), even when they cannot attack yet.
    setSelection(s => (s?.kind === 'minion' && s.iid === m.iid ? null : { kind: 'minion', iid: m.iid }));
  }
  function playSelected() {
    if (selection?.kind !== 'hand') return;
    if (legal.targets[selection.index]) { setError('Hãy chạm vào mục tiêu trên sân.'); return; }
    if (selectedDef?.type === 'minion' && !summonSlot) { setError('Hãy chọn một ô trống trong đội hình.'); return; }
    void send({ type: 'play', handIndex: selection.index, ...(summonSlot ? { slotId: summonSlot } : {}) });
  }
  const playableReason = (index: number): string | null => {
    const card = view.player.hand[index]; const d = card ? def(card.cardId) : undefined;
    if (!d) return null;
    if (legal.playable.includes(index)) return null;
    const cost = cardCost(d, card!.level);
    if (cost > view.player.mana) return `Cần ${cost} mana, bạn còn ${view.player.mana}.`;
    if (d.type === 'minion' && legal.slots.length === 0) return 'Sân đã đầy.';
    if (d.type === 'trap' && view.player.traps.length >= catalog.rules.trapMax) return `Chỉ úp tối đa ${catalog.rules.trapMax} bẫy.`;
    return 'Không có mục tiêu hợp lệ cho lá này.';
  };
  const whyNoAttack = (m: Minion): string => {
    if (m.position === 'defense') return 'Sinh vật hàng thủ dùng để phòng thủ.';
    if (m.frozen) return 'Đang bị đóng băng.';
    if (m.attack <= 0) return 'Không có công để tấn công.';
    if (m.attacksLeft <= 0) return m.summonedTurn === view.turn ? 'Vừa vào sân, lượt sau mới đánh được.' : 'Đã tấn công trong lượt này.';
    return 'Không có mục tiêu hợp lệ.';
  };

  const last = history[history.length - 1];
  const impact = flashes.length === 1 && flashes[0]?.amount ? flashes[0] : null;
  const narrationLabel = narration && narration.index < narration.ownCount ? 'Đang phát lại…' : opponent.acting;
  const statusLine = narration ? narrationLabel : busy ? 'Đang gửi…' : view.status !== 'active' ? 'Trận đã kết thúc' : myTurn ? 'Lượt của bạn' : opponent.waiting;
  const poisonDamage = catalog.rules.poisonDamagePerStack;
  return (
    <div className={`battle battle--one-screen${narration ? ' is-narrating' : ''}`} ref={arenaRef} aria-busy={busy || Boolean(narration)}>
      <DuelEffects cue={cue} arenaRef={arenaRef} />
      <header className="battle__top">
        <Link to="/friends/cards" className="battle__leave" aria-label={leaveLabel}><Icon name="chevronLeft" size={22} /> <span>Rời</span></Link>
        <div className="battle__turn" aria-live="polite">
          <strong>{statusLine}</strong>
          <span>{meta(view)}</span>
        </div>
        <div className="battle__tools">
          <button type="button" className="btn btn-ghost battle__tool" aria-pressed={logOpen} onClick={() => setLogOpen(o => !o)} aria-label="Nhật ký trận"><Icon name="list" size={18} /></button>
          {view.status === 'active' && (confirmConcede
            ? <span className="battle__concede"><button type="button" className="btn btn-danger" disabled={busy || Boolean(narration)} onClick={() => { setConfirmConcede(false); void send({ type: 'concede' }); }}>Bỏ cuộc thật</button><button type="button" className="btn btn-ghost" onClick={() => setConfirmConcede(false)}>Thôi</button></span>
            : <button type="button" className="btn btn-ghost battle__concede-btn" onClick={() => setConfirmConcede(true)}>Bỏ cuộc</button>)}
        </div>
      </header>

      <HeroBar side="ai" label={opponent.title} portrait={opponent.portrait} name={view.ai.deckName} hp={view.ai.hp} maxHp={view.ai.maxHp} mana={view.ai.mana} hand={view.ai.handCount} deck={view.ai.deckCount} traps={view.ai.trapCount}
        poisonStacks={view.ai.poisonStacks} poisonDamage={poisonDamage} targetable={targetable('h:ai')} flash={flashes.find(f => f.hero === 'ai') ?? null} onClick={() => tapTarget('h:ai')} active={view.whoseTurn === 'ai' && view.status === 'active'} />

      <LaneBoard minions={view.ai.board} formation={view.ai.formation} side="ai" def={def} flashes={flashes} attackMotion={attackMotion} targetable={targetable} onTap={tapEnemyMinion} inspectIid={inspect?.iid} poisonDamage={poisonDamage} />
      <p className="battle__lane-phase"><strong>Main Phase</strong></p>
      <BattleLegend />

      <div className={`battle__mid${last?.cause === 'poison' ? ' battle__mid--poison' : ''}`}>
        {impact && <CombatFeedback flash={impact} />}
        <p className="battle__ticker" aria-live="polite">{last ? last.text : 'Trận đấu bắt đầu.'}</p>
        {error && <p className="battle__error" role="alert">{error}</p>}
        {narration && <div className="battle__narration-bar">
          <span className="text-sm text-muted">Tốc độ:</span>
          {(['slow', 'normal', 'fast'] as Speed[]).map(s => <button key={s} type="button" className={`chip${speed === s ? ' chip--brand' : ''}`} aria-pressed={speed === s} onClick={() => setSpeed(s)}>{SPEED_LABEL[s]}</button>)}
          <button type="button" className="btn btn-ghost btn-sm" onClick={skipNarration}>Bỏ qua</button>
        </div>}
      </div>

      <LaneBoard minions={view.player.board} formation={view.player.formation} side="player" def={def} flashes={flashes} attackMotion={attackMotion} targetable={targetable} selectedIid={selection?.kind === 'minion' ? selection.iid : undefined} canAttack={iid => Boolean(legal.attackers[iid]) && myTurn} onTap={tapOwnMinion} inspectIid={inspect?.iid} poisonDamage={poisonDamage} />

      <HeroBar side="player" label="Tướng của bạn" portrait="🧑" name={view.player.deckName} hp={view.player.hp} maxHp={view.player.maxHp} mana={view.player.mana} deck={view.player.deckCount}
        poisonStacks={view.player.poisonStacks} poisonDamage={poisonDamage} traps={view.player.traps.length} trapNames={view.player.traps.map(t => def(t.cardId)?.name ?? 'Bẫy')}
        targetable={targetable('h:player')} flash={flashes.find(f => f.hero === 'player') ?? null} onClick={() => tapTarget('h:player')} active={myTurn} fatigue={view.player.fatigue} />

      <div className="battle__dock">
      <section className="battle__action" aria-label="Hành động">
        {selection?.kind === 'hand' && selectedDef ? (
          <div className="battle__selected">
            <div className="battle__selected-info">
              <strong>{selectedDef.name}{selectedLevel > 0 ? ` +${selectedLevel}` : ''}</strong>
              <span>{cardCost(selectedDef, selectedLevel)} mana · {selectedStats ? `${selectedStats.attack}/${selectedStats.health}` : selectedDef.type === 'trap' ? 'Bẫy úp sấp' : 'Phép'}{selectedHandKeywords.length ? ` · ${selectedHandKeywords.map(k => KEYWORD_LABEL[k]).join(', ')}` : ''}</span>
              <RulesText def={selectedDef} text={[cardText(selectedDef), selectedBonus].filter(Boolean).join(' ')} keywords={selectedHandKeywords}
                notes={selectedTrap ? [selectedTrap] : []} />
            </div>
            {playableReason(selection.index) ? <span className="chip chip--warning">{playableReason(selection.index)}</span> : <>
              {selectedDef.type === 'minion' && <SummonSlotPicker formation={view.player.formation} slots={legal.slots} selected={summonSlot} onSelect={setSummonSlot} />}
              {legal.targets[selection.index] ? <span className="chip chip--brand battle__hint">{needsSummonSlot ? 'Chọn hàng để triệu hồi' : 'Chạm vào mục tiêu đang sáng'}</span>
                : <button type="button" className="btn btn-primary" disabled={locked} onClick={playSelected}>{selectedDef.type === 'minion' ? 'Triệu hồi vào ô đã chọn' : selectedDef.type === 'trap' ? 'Úp bẫy' : 'Dùng phép'}</button>}
            </>}
            <button type="button" className="btn btn-ghost" onClick={() => setSelection(null)}>Hủy</button>
          </div>
        ) : selection?.kind === 'minion' && selectedMinion ? (
          <div className="battle__selected">
            <div className="battle__selected-info">
              <strong>{def(selectedMinion.cardId)?.name} · {selectedMinion.attack}/{selectedMinion.health} · {selectedMinion.position === 'attack' ? 'thế công' : 'thế thủ'}</strong>
              <span>{targets?.length ? (targets.length === 1 && targets[0] === 'h:ai' ? `Chạm vào ${opponent.heroRef} đang sáng để tấn công.` : 'Chạm vào mục tiêu đang sáng để tấn công.') : whyNoAttack(selectedMinion)}</span>
              <MinionDetails minion={selectedMinion} def={selectedMinionDef} poisonDamage={poisonDamage} />
            </div>
            {myTurn && legal.sellable.includes(selectedMinion.iid) && <button type="button" className="btn btn-outline battle__sell" disabled={locked} onClick={() => void send({ type: 'sell', iid: selectedMinion.iid })}>Bán · +{selectedMinionRefund} mana</button>}
            <button type="button" className="btn btn-ghost" onClick={() => setSelection(null)}>Hủy</button>
          </div>
        ) : inspect && def(inspect.cardId) ? (
          <div className="battle__selected battle__selected--inspect">
            <div className="battle__selected-info">
              <strong>{def(inspect.cardId)!.name}{inspect.level > 0 ? ` +${inspect.level}` : ''} · {inspect.attack}/{inspect.health} · {inspect.position === 'attack' ? 'thế công' : 'thế thủ'}{inspectEnemy ? '' : ' · của bạn'}</strong>
              {inspectEnemy && inspect.position === 'defense' && <span>Cần hơn {inspect.health} công để phá. Không phá được thì nó chỉ mất nửa công của bạn{inspect.attack > 0 ? ` và đánh trả ${inspect.attack}` : ''}.</span>}
              <MinionDetails minion={inspect} def={def(inspect.cardId)} poisonDamage={poisonDamage} />
            </div>
            {!locked && <button type="button" className="btn btn-outline" onClick={() => { setInspect(null); void send({ type: 'endTurn' }); }}>Kết thúc lượt</button>}
            <button type="button" className="btn btn-ghost" onClick={() => setInspect(null)}>Đóng</button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary btn-lg battle__end" disabled={locked} onClick={() => void send({ type: 'endTurn' })}>
            {busy || narration ? <span className="spinner" aria-hidden="true" /> : null}{narration ? narrationLabel : view.status === 'active' && !myTurn ? opponent.waitingButton : 'Kết thúc lượt'}
          </button>
        )}
      </section>

      <section className="battle__hand" aria-label="Tay bài của bạn">
        {view.player.hand.length === 0 && <p className="text-sm text-muted battle__hand-empty">Tay bài trống.</p>}
        {view.player.hand.map((card, index) => {
          const d = def(card.cardId); if (!d) return null;
          const playable = myTurn && legal.playable.includes(index);
          return <CardFace key={card.iid} def={d} level={card.level} size="md" selected={selection?.kind === 'hand' && selection.index === index} highlight={playable && !selection}
            dim={!playable} onClick={() => tapHand(index)} className="battle__card" />;
        })}
      </section>
      </div>

      {logOpen && (
        <aside className="battle__log" aria-label="Nhật ký trận">
          <header><strong>Nhật ký</strong><button type="button" className="btn btn-ghost btn-sm" onClick={() => setLogOpen(false)}>Đóng</button></header>
          <ol>
            {history.map((e, i) => <li key={i} className={`battle__log-item battle__log-item--${e.side ?? 'none'} battle__log-item--${feedbackKind(e)}`}>{e.text}</li>)}
            <li ref={logEnd} aria-hidden="true" />
          </ol>
        </aside>
      )}

      {showEnd && !narration && view.status !== 'active' && renderEnd({ view, reward })}
    </div>
  );
}

function BattleLegend() {
  return <div className="battle__legend" aria-label="Chú thích màu chỉ số và thế đứng">
    <span><i className="battle__legend-swatch battle__legend-swatch--attack" />Công</span>
    <span><i className="battle__legend-swatch battle__legend-swatch--health" />Máu</span>
    <span><i className="battle__legend-swatch battle__legend-swatch--defense" />Thế thủ</span>
  </div>;
}

function combatFlashes(events: LogEvent[]): CombatFlash[] {
  const impacts = events.filter(e => e.t === 'damage' || e.t === 'heal' || e.t === 'fatigue');
  const entries = impacts.length ? impacts : events.slice(-1);
  return entries.filter(e => e.t !== 'attack' && e.t !== 'cancel' && (e.hero || e.iids?.length)).map(e => ({
    iids: e.iids ?? [], hero: e.hero, amount: impacts.length ? e.amount : undefined, kind: feedbackKind(e),
  }));
}

function CombatFeedback({ flash }: { flash: CombatFlash }) {
  const healing = flash.kind === 'heal';
  const poison = flash.kind === 'poison';
  return <div className={`battle__impact battle__impact--${poison ? 'poison' : healing ? 'heal' : 'damage'}`} aria-hidden={poison || undefined} role={poison ? undefined : 'status'}><strong>{healing ? `+${flash.amount}` : `−${flash.amount}`}</strong><span>{poison ? 'Sát thương Độc' : healing ? 'Hồi máu' : 'Sát thương'}</span></div>;
}

const positionLabel = (minion: Minion) => minion.position === 'defense' ? 'thế thủ' : 'thế công';
const poisonLabel = (stacks: number, damage: number) => `Độc ×${stacks} · ${stacks * damage} sát thương đầu lượt`;

function liveKeywords(minion: Minion): Keyword[] {
  const keywords = visibleKeywords(minion.keywords).filter(keyword => keyword !== 'shield' && keyword !== 'stealth');
  return [...keywords, ...(minion.shield ? ['shield'] as const : []), ...(minion.stealth ? ['stealth'] as const : [])];
}

interface RuleNote { label: string; help: string }
const NO_ABILITY = 'Không có kỹ năng đặc biệt: chỉ đánh bằng Công và chịu đòn bằng Máu.';
const FROZEN_NOTE: RuleNote = { label: 'Đóng băng', help: 'Không tấn công được cho đến khi bên sở hữu kết thúc lượt.' };
const SILENCED_NOTE: RuleNote = { label: 'Im lặng', help: 'Đã mất hết từ khóa và hiệu ứng in trên lá.' };

/** Effects, keywords and rule terms, always open: tapping a card or minion is enough to read it. */
function RulesText({ def, text, keywords, notes = [] }: { def?: CardDef; text: string; keywords: Keyword[]; notes?: RuleNote[] }) {
  // A minion without any ability only carries flavour text: say so plainly instead of passing the flavour off as an effect.
  const plain = def ? hasNoAbility(def) : false;
  const flavor = plain && def ? cardText(def) : '';
  const effect = plain ? (keywords.length ? '' : NO_ABILITY) : text;
  const items = [
    ...keywords.map(k => ({ label: KEYWORD_LABEL[k] ?? k, help: KEYWORD_HELP[k] ?? '' })),
    ...(plain ? [] : ruleTermsFor(text)),
    ...notes,
  ].filter((item, index, all) => all.findIndex(other => other.label === item.label) === index);
  if (!effect && !flavor && !items.length) return null;
  return <div className="battle__rules">
    {effect && <p>{effect}</p>}
    {items.length > 0 && <ul>{items.map(item => <li key={item.label}><strong>{item.label}:</strong> {item.help}</li>)}</ul>}
    {flavor && <p className="battle__rules-flavor">“{flavor}”</p>}
  </div>;
}

function MinionDetails({ minion, def, poisonDamage }: { minion: Minion; def?: CardDef; poisonDamage: number }) {
  const keywords = liveKeywords(minion);
  const statuses = [...keywords.map(k => KEYWORD_LABEL[k]), minion.frozen ? 'Đóng băng' : '', minion.silenced ? 'Im lặng' : '', minion.shapeMarkRounds ? `Bị đánh dấu còn ${minion.shapeMarkRounds} lượt` : '', minion.poisonStacks > 0 ? poisonLabel(minion.poisonStacks, poisonDamage) : ''].filter(Boolean);
  const notes = [...(minion.frozen ? [FROZEN_NOTE] : []), ...(minion.silenced ? [SILENCED_NOTE] : [])];
  return <>
    {statuses.length > 0 && <span>{statuses.join(' · ')}</span>}
    <RulesText def={minion.silenced ? undefined : def} text={minion.silenced || !def ? '' : minionEffectText(def)} keywords={keywords} notes={notes} />
  </>;
}

function minionEffectText(def: CardDef) {
  const labels = new Set(visibleKeywords(def.keywords).map(keyword => `${KEYWORD_LABEL[keyword]}.`));
  return (cardText(def).match(/[^.]+\.?/g) ?? []).map(sentence => sentence.trim()).filter(sentence => !labels.has(sentence)).join(' ');
}

function HeroBar({ side, label, portrait, name, hp, maxHp, mana, hand, deck, traps, trapNames, targetable, flash, onClick, active, fatigue, poisonStacks, poisonDamage }: {
  side: 'ai' | 'player'; label: string; portrait: ReactNode; name: string; hp: number; maxHp: number; mana: number; hand?: number; deck: number; traps: number; trapNames?: string[]; targetable: boolean;
  flash: CombatFlash | null; onClick: () => void; active: boolean; fatigue?: number; poisonStacks: number; poisonDamage: number;
}) {
  const poison = poisonStacks > 0 ? poisonLabel(poisonStacks, poisonDamage) : '';
  return (
    <div className={`duel-hero duel-hero--${side}${active ? ' is-active' : ''}${targetable ? ' is-targetable' : ''}${flash ? ` is-flash is-flash--${flash.kind}` : ''}`}>
      <button type="button" className="duel-hero__portrait" data-duel-fx-anchor={`h:${side}`} onClick={onClick} disabled={!targetable} aria-label={[label, `${hp} máu`, poison, targetable ? 'chạm để chọn làm mục tiêu' : ''].filter(Boolean).join(', ')}>
        <span aria-hidden="true">{portrait}</span>
        {flash?.amount ? <span className="duel-hero__float" aria-hidden="true">{flash.kind === 'heal' ? `+${flash.amount}` : `−${flash.amount}`}</span> : null}
      </button>
      <div className="duel-hero__body">
        <div className="duel-hero__name"><strong>{label}</strong><span>{name}</span></div>
        <div className="duel-hero__hp" aria-label={`${hp} trên ${maxHp} máu`}><span className="duel-hero__hp-fill" style={{ width: `${Math.max(0, (hp / maxHp) * 100)}%` }} /><b>{hp}</b></div>
        <div className="duel-hero__meta">
          <span className="duel-hero__mana" aria-label={`${mana} mana đang có`}><b>{mana} mana</b></span>
          {poison && <span className="battle__poison" title={poison}>Độc ×{poisonStacks}</span>}
          {hand !== undefined && <span title="Số lá trên tay">Tay {hand}</span>}
          <span title="Số lá còn trong bộ">Bộ {deck}</span>
          <span className={`duel-hero__traps${traps ? ' has-traps' : ''}`} title={trapNames?.length ? `Bẫy đã úp: ${trapNames.join(', ')}` : 'Bẫy úp sấp'}>
            {Array.from({ length: 2 }, (_, i) => <i key={i} className={i < traps ? 'is-set' : ''} />)} {traps ? `${traps} bẫy` : 'bẫy'}
          </span>
          {fatigue ? <span className="text-warning">kiệt sức {fatigue}</span> : null}
        </div>
      </div>
    </div>
  );
}

function SummonSlotPicker({ formation, slots, selected, onSelect }: { formation: FormationSnapshot; slots: string[]; selected: string | null; onSelect: (slotId: string) => void }) {
  const available = formation.slots.filter(slot => slots.includes(slot.id)).sort((a, b) => a.column - b.column);
  const lanes = (['frontline', 'backline'] as const).map(lane => ({ lane, slot: available.find(item => item.lane === lane) })).filter(item => item.slot);
  return <div className="battle__slot-picker" aria-label="Chọn ô triệu hồi">
    <span className="text-sm text-muted">Chọn hàng, hệ thống tự xếp từ trái qua phải</span>
    <div className="battle__slot-buttons">
      {lanes.map(({ lane, slot }) => <button key={lane} type="button" className={`chip${selected === slot!.id ? ' chip--brand' : ''}`} aria-pressed={selected === slot!.id} onClick={() => onSelect(slot!.id)}>{lane === 'frontline' ? 'Hàng thủ' : 'Hàng công'}</button>)}
      {!lanes.length && <span className="chip chip--warning">Không còn ô trống</span>}
    </div>
  </div>;
}

interface LaneControls {
  def: (id: string) => CardDef | undefined;
  flashes: CombatFlash[];
  attackMotion: AttackMotion | null;
  targetable: (id: string) => boolean;
  onTap: (minion: Minion) => void;
  selectedIid?: number;
  canAttack?: (iid: number) => boolean;
  inspectIid?: number;
  poisonDamage: number;
}

function LaneBoard({ minions, formation, side, ...controls }: LaneControls & { minions: Minion[]; formation: FormationSnapshot; side: 'ai' | 'player' }) {
  const occupied = new Map(minions.map(minion => [minion.slotId, minion]));
  const lane = (name: 'frontline' | 'backline') => {
    const slots = formation.slots.filter(slot => slot.lane === name && (!slot.temporary || occupied.has(slot.id))).sort((a, b) => a.column - b.column);
    if (name === 'frontline') {
      // During replay a summon can open a slot before the next server snapshot arrives.
      for (const slotId of occupied.keys()) {
        if (slotId?.startsWith('temp:') && !slots.some(slot => slot.id === slotId)) {
          slots.push({ id: slotId, lane: name, row: 0, column: (slots[slots.length - 1]?.column ?? -1) + 1, temporary: true });
        }
      }
    }
    return <div key={name} className={`battle-lane battle-lane--${name}`} style={{ '--lane-slots': slots.length } as CSSProperties}>
      {slots.map(slot => <LaneSlot key={slot.id} side={side} slot={slot} minion={occupied.get(slot.id)} {...controls} />)}
    </div>;
  };
  const ordered = side === 'player' ? ['frontline', 'backline'] as const : ['backline', 'frontline'] as const;
  return <div className={`battle-lane-wrap battle-lane-wrap--${side}`}><span className="battle-lane__label">{side === 'ai' ? 'Sân đối thủ' : 'Sân của bạn'}</span>{ordered.map(lane)}</div>;
}
function LaneSlot({ slot, side, minion: m, def, flashes, attackMotion, targetable, onTap, selectedIid, canAttack, inspectIid, poisonDamage }: LaneControls & { slot: FormationSlot; side: 'player' | 'ai'; minion?: Minion }) {
  const slotAnchor = `slot:${side}:${slot.id}`;
  if (!m) return <span className="formation-slot" data-duel-fx-slot={slotAnchor} aria-label={`Ô trống ${slot.id}`}>Ô trống</span>;
  const d = def(m.cardId);
  const hit = flashes.find(f => f.iids.includes(m.iid));
  const motion = attackMotion?.attackerIid === m.iid ? 'is-attacking' : attackMotion?.targetIid === m.iid ? 'is-colliding' : '';
  const keywords = liveKeywords(m);
  const poison = m.poisonStacks > 0 ? poisonLabel(m.poisonStacks, poisonDamage) : '';
  const classes = ['minion', `minion--${d?.rarity ?? 'common'}`, `minion--${m.position}`, slot.temporary ? 'minion--temporary' : '',
    targetable(`m:${m.iid}`) ? 'is-targetable' : '', selectedIid === m.iid || inspectIid === m.iid ? 'is-selected' : '', canAttack?.(m.iid) ? 'can-attack' : '',
    m.frozen ? 'is-frozen' : '', m.stealth ? 'is-stealth' : '', m.shield ? 'has-shield' : '', hit ? `is-flash is-flash--${hit.kind}` : '', motion].filter(Boolean).join(' ');
  const label = [d?.name ?? 'Sinh vật', `${m.attack} công`, `${m.health} máu`, positionLabel(m), slot.temporary ? 'ô tạm' : '', poison,
    m.frozen ? 'Đóng băng' : '', m.silenced ? 'Im lặng' : '', m.shapeMarkRounds ? `bị đánh dấu còn ${m.shapeMarkRounds} lượt` : '', keywordHelpText(keywords), !m.silenced && d ? minionEffectText(d) : ''].filter(Boolean).join(', ');
  return <button type="button" className={classes} data-duel-fx-anchor={`m:${m.iid}`} data-duel-fx-slot={slotAnchor} onClick={() => onTap(m)} aria-label={label}>
    <span className="minion__inner">
      {d && <CardArt def={d} size="xs" className="minion__art" />}
      <span className="minion__name">{d?.name}</span>
      <span className="minion__badges" aria-hidden="true">
        {keywords.map(k => <i key={k} className={k === 'shield' ? 'minion__shield' : undefined} title={KEYWORD_LABEL[k]}>{KEYWORD_BADGE[k]}</i>)}
        {m.shapeMarkRounds ? <b className="battle__poison" title={`Bị đánh dấu còn ${m.shapeMarkRounds} lượt`}>⌛{m.shapeMarkRounds}</b> : null}
        {poison && <b className="battle__poison" title={poison}>Độc ×{m.poisonStacks}</b>}
      </span>
      <span className={`minion__pos minion__pos--${m.position}`}>{slot.temporary ? 'Thủ tạm' : m.position === 'attack' ? 'Công' : 'Thủ'}</span>
      <span className="minion__stats"><b className="minion__atk">{m.attack}</b><b className="minion__hp">{m.health}</b></span>
      {hit?.amount ? <span className={`minion__float minion__float--${hit.kind}`} aria-hidden="true">{hit.kind === 'heal' ? `+${hit.amount}` : `−${hit.amount}`}</span> : null}
    </span>
  </button>;
}

/** Cheap local mirror of the most visible events, so the board moves while the opponent's turn is narrated. The final view replaces everything. */
function applyEvent(v: MatchView, e: LogEvent, def: (id: string) => CardDef | undefined, opponentLevel: number): MatchView {
  const next: MatchView = { ...v, player: { ...v.player, board: v.player.board.map(m => ({ ...m })), traps: [...v.player.traps] }, ai: { ...v.ai, board: v.ai.board.map(m => ({ ...m })) } };
  const iid = e.iids?.[0];
  const find = (iid: number) => next.ai.board.find(m => m.iid === iid) ?? next.player.board.find(m => m.iid === iid);
  const fresh = (iid: number, cardId: string, fallbackLevel: number, fallbackHealth: number): Minion => {
    const d = def(cardId);
    const level = e.level ?? fallbackLevel;
    const stats = d ? scaledStats(d, level) : { attack: 0, health: fallbackHealth };
    const health = e.health ?? stats.health;
    const keywords = [...(e.keywords ?? d?.keywords ?? [])];
    return { iid, cardId, level, attack: e.attack ?? stats.attack, health, maxHealth: e.maxHealth ?? health, keywords,
      silenced: e.silenced ?? false, shield: e.shield ?? keywords.includes('shield'), frozen: false, stealth: e.stealth ?? keywords.includes('stealth'),
      attacksLeft: 0, summonedTurn: next.turn, position: e.position ?? 'attack', canSwitch: false, poisonStacks: e.poisonStacks ?? 0, shapeMarkRounds: e.shapeMarkRounds, slotId: e.slotId };
  };
  const updatePoison = (stacks: number) => {
    if (e.hero) next[e.hero].poisonStacks = stacks;
    else for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.poisonStacks = stacks; }
  };
  const removeHandCard = () => {
    if (e.side === 'ai') next.ai.handCount = Math.max(0, next.ai.handCount - 1);
    if (e.side === 'player' && iid !== undefined) next.player.hand = next.player.hand.filter(card => card.iid !== iid);
  };
  switch (e.t) {
    case 'turn': if (e.side) { next.turn += 1; next.whoseTurn = e.side; next[e.side].mana = e.amount ?? next[e.side].mana; next[e.side].turns += 1; } break;
    case 'mana': if (e.side) next[e.side].mana += e.amount ?? 0; break;
    case 'draw':
      if (e.side === 'ai') next.ai.handCount += 1;
      if (e.side === 'player' && iid !== undefined && e.cardId) {
        next.player.hand = [...next.player.hand, { iid, cardId: e.cardId, level: e.level ?? 0 }];
      }
      if (e.side && e.cause !== 'copy') next[e.side].deckCount = Math.max(0, next[e.side].deckCount - 1);
      break;
    case 'burn': if (e.side) next[e.side].deckCount = Math.max(0, next[e.side].deckCount - 1); break;
    case 'fatigue': if (e.hero) { next[e.hero].hp = Math.max(0, next[e.hero].hp - (e.amount ?? 0)); next[e.hero].fatigue += 1; } break;
    case 'play':
    case 'set': if (e.side) {
      const card = e.cardId ? def(e.cardId) : undefined;
      const cost = e.amount ?? (card ? cardCost(card, e.side === 'ai' ? opponentLevel : 0) : 0);
      removeHandCard();
      next[e.side].mana = Math.max(0, next[e.side].mana - cost);
      if (e.t === 'set') {
        if (e.side === 'ai') next.ai.trapCount += 1;
        else if (iid !== undefined && e.cardId) next.player.traps.push({ iid, cardId: e.cardId, level: v.player.hand.find(card => card.iid === iid)?.level ?? 0, setTurn: next.turn });
      }
    } break;
    case 'sell': if (e.side) { next[e.side].board = next[e.side].board.filter(m => !e.iids?.includes(m.iid)); next[e.side].mana += e.amount ?? 0; } break;
    case 'trap': if (e.side === 'ai') next.ai.trapCount = Math.max(0, next.ai.trapCount - 1); else if (e.side === 'player' && e.cardId) { const i = next.player.traps.findIndex(t => t.cardId === e.cardId); if (i >= 0) next.player.traps.splice(i, 1); } break;
    case 'position': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.position) { m.position = e.position; m.slotId = e.slotId ?? m.slotId; } } break;
    case 'summon': if (e.side && e.cardId && e.iids?.[0] !== undefined && !find(e.iids[0])) {
      next[e.side].board.push(fresh(e.iids[0], e.cardId, e.side === 'ai' && !def(e.cardId)?.token ? opponentLevel : 0, 1));
    } break;
    case 'transform': if (e.side && e.cardId && e.iids?.length === 2) {
      const board = next[e.side].board, index = board.findIndex(m => m.iid === e.iids![0]);
      const replacement = fresh(e.iids[1], e.cardId, 0, 1);
      replacement.slotId = e.slotId ?? (index >= 0 ? board[index]!.slotId : undefined);
      if (index >= 0) board[index] = replacement; else board.push(replacement);
    } break;
    case 'buff': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.attack !== undefined && e.health !== undefined) { m.attack = Math.max(0, m.attack + e.attack); m.health += e.health; m.maxHealth += e.health; } } break;
    case 'swap': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.attack !== undefined && e.health !== undefined) { m.attack = e.attack; m.health = e.health; m.maxHealth = Math.max(e.health, 1); } } break;
    case 'silence': for (const iid of e.iids ?? []) { const m = find(iid); if (m) { m.keywords = []; m.silenced = true; m.shield = false; m.stealth = false; } } break;
    case 'grant': {
      const key = e.keyword;
      if (!key) break;
      for (const iid of e.iids ?? []) {
        const m = find(iid);
        if (!m) continue;
        if (e.removed) m.keywords = m.keywords.filter(item => item !== key);
        else if (!m.keywords.includes(key)) m.keywords = [...m.keywords, key];
        if (key === 'shield') m.shield = true;
        if (key === 'stealth') m.stealth = true;
      }
      break;
    }
    case 'discard': removeHandCard(); break;
    case 'damage':
      if (e.hero) next[e.hero].hp = Math.max(0, next[e.hero].hp - (e.amount ?? 0));
      else for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.health = Math.max(0, m.health - (e.amount ?? 0)); }
      if (e.poisonStacks !== undefined) updatePoison(e.poisonStacks);
      break;
    case 'poison': if (e.poisonStacks !== undefined) updatePoison(e.poisonStacks); break;
    case 'heal': if (e.hero) next[e.hero].hp = Math.min(next[e.hero].maxHp, next[e.hero].hp + (e.amount ?? 0)); else for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.health = Math.min(m.maxHealth, m.health + (e.amount ?? 0)); } break;
    case 'death': next.ai.board = next.ai.board.filter(m => !e.iids?.includes(m.iid)); next.player.board = next.player.board.filter(m => !e.iids?.includes(m.iid)); break;
    case 'freeze': for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.frozen = true; } break;
    case 'shield': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.shield !== undefined) m.shield = e.shield; } break;
    case 'info': if (e.shapeMarkRounds !== undefined) for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.shapeMarkRounds = e.shapeMarkRounds; } break;
    case 'attack': if (e.iids?.[0] !== undefined) { const m = find(e.iids[0]); if (m) m.stealth = e.stealth ?? false; } break;
    default: break;
  }
  return next;
}
