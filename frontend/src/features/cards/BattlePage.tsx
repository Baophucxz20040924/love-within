import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { CardArt } from './CardArt';
import { CardFace } from './CardFace';
import { DIFFICULTY_ICON, EMBER, KEYWORD_BADGE, KEYWORD_LABEL, cardCost, scaledStats } from './presentation';
import type { Action, CardDef, Catalog, Keyword, LogEvent, MatchReward, MatchView, Minion, Position } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';
import './formation.css';

type Selection = { kind: 'hand'; index: number } | { kind: 'minion'; iid: number } | null;
interface Narration { events: LogEvent[]; index: number; final: MatchView; reward: MatchReward | null }
interface AttackMotion { attackerIid: number; targetIid?: number; hero?: 'player' | 'ai' }
interface CombatFlash { iids: number[]; hero?: 'player' | 'ai'; amount?: number; kind: string }
type Speed = 'slow' | 'normal' | 'fast';
const SPEED_MS: Record<Speed, number> = { slow: 1700, normal: 1150, fast: 650 };
const SPEED_LABEL: Record<Speed, string> = { slow: 'Chậm', normal: 'Vừa', fast: 'Nhanh' };
/** Events that deserve a longer beat than a plain state change. */
const WEIGHT: Record<string, number> = { trap: 1.9, play: 1.4, attack: 1.3, death: 1.2, transform: 1.4, end: 1.5, cancel: 1.3, turn: 0.7, draw: 0.6, mana: 0.6, set: 1.1, position: 0.9 };
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const readSpeed = (): Speed => { const v = localStorage.getItem('lw.cards.speed'); return v === 'slow' || v === 'fast' ? v : 'normal'; };

/** /friends/cards/battle: the board. Server-authoritative; this screen only renders views and narrates the AI's turn. */
export function BattlePage() {
  const state = useCardState();
  const { catalog, byId, isLoading, refetch } = useCatalog();
  const location = useLocation();
  const initialEvents = (location.state as { events?: LogEvent[] } | null)?.events ?? null;
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Trận đấu" back="/friends/cards" bell={false} className="cards-page cards-page--battle"><Skeleton height={200} count={2} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Trận đấu" back="/friends/cards" bell={false} className="cards-page cards-page--battle"><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  const match = state.data.match;
  if (!match) return <Navigate to="/friends/cards" replace />;
  return <Battle key={match.id} initial={match} catalog={catalog} byId={byId} initialEvents={initialEvents} />;
}

function Battle({ initial, catalog, byId, initialEvents }: { initial: MatchView; catalog: Catalog; byId: Map<string, CardDef>; initialEvents: LogEvent[] | null }) {
  const navigate = useNavigate();
  const { run, refresh } = useCardOps();
  const [view, setView] = useState<MatchView>(initial);
  const [narration, setNarration] = useState<Narration | null>(null);
  const [selection, setSelection] = useState<Selection>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<LogEvent[]>(() => initialEvents ?? []);
  const [flash, setFlash] = useState<CombatFlash | null>(null);
  const [attackMotion, setAttackMotion] = useState<AttackMotion | null>(null);
  const [spotlight, setSpotlight] = useState<{ cardId: string; title: string; kind: 'play' | 'trap' | 'set' } | null>(null);
  const [result, setResult] = useState<MatchReward | null>(() => (initial.status !== 'active' ? { ember: 0, firstWinBonus: 0, reducedRate: false, outcome: initial.status } : null));
  const [showEnd, setShowEnd] = useState(initial.status !== 'active');
  const [confirmConcede, setConfirmConcede] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inspect, setInspect] = useState<Minion | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [speed, setSpeed] = useState<Speed>(readSpeed);
  const [summonSlot, setSummonSlot] = useState<string | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;
  const logEnd = useRef<HTMLLIElement>(null);
  useEffect(() => { localStorage.setItem('lw.cards.speed', speed); }, [speed]);
  // Server state can move underneath us (another tab). Adopt it when we are idle.
  useEffect(() => { if (!narration && !busy && initial.id === viewRef.current.id) setView(initial); }, [initial, narration, busy]);
  useEffect(() => { if (!flash || narration) return; const t = setTimeout(() => setFlash(null), 900); return () => clearTimeout(t); }, [flash, narration]);
  useEffect(() => { if (!attackMotion) return; const t = setTimeout(() => setAttackMotion(null), 700); return () => clearTimeout(t); }, [attackMotion]);
  useEffect(() => { if (!spotlight || narration) return; const t = setTimeout(() => setSpotlight(null), 1400); return () => clearTimeout(t); }, [spotlight, narration]);
  // A match can end without a local action (idle expiry, another device): always surface the result screen.
  useEffect(() => { if (view.status !== 'active' && !narration && !showEnd) { setResult(r => r ?? { ember: 0, firstWinBonus: 0, reducedRate: false, outcome: view.status }); setShowEnd(true); } }, [view.status, narration, showEnd]);
  useEffect(() => { if (logOpen) logEnd.current?.scrollIntoView({ block: 'end' }); }, [history, logOpen]);

  const def = useCallback((id: string) => byId.get(id), [byId]);
  const aiLevel = catalog.difficulties[view.difficulty].aiLevel;
  const myTurn = view.status === 'active' && view.whoseTurn === 'player' && !narration;
  const locked = busy || Boolean(narration) || !myTurn;

  // ---- narration of the AI turn: one event per step, applied to the local view where it is cheap to do so.
  useEffect(() => {
    if (!narration) return;
    if (narration.index >= narration.events.length) {
      setNarration(null); setFlash(null); setSpotlight(null); setView(narration.final);
      if (narration.final.status !== 'active') { setResult(narration.reward); setShowEnd(true); }
      return;
    }
    const event = narration.events[narration.index]!;
    if (!(event.side === 'ai' && (event.t === 'play' || event.t === 'set'))) setHistory(h => [...h, event]);
    setFlash(event.iids?.length || event.hero ? { iids: event.iids ?? [], hero: event.hero, amount: event.amount, kind: event.t } : null);
    if (event.t === 'attack' && event.iids?.[0] !== undefined) setAttackMotion({ attackerIid: event.iids[0], targetIid: event.iids[1], hero: event.hero });
    else if (event.t === 'trap' && event.cardId && event.side === 'player') setSpotlight({ cardId: event.cardId, title: 'Bẫy kích hoạt', kind: 'trap' });
    else if (event.t === 'turn' || event.t === 'end') setSpotlight(null);
    setView(v => applyEvent(v, event, def, aiLevel));
    const timer = setTimeout(() => setNarration(n => (n ? { ...n, index: n.index + 1 } : n)), Math.round(SPEED_MS[speed] * (WEIGHT[event.t] ?? 1)));
    return () => clearTimeout(timer);
  }, [narration, def, aiLevel, speed]);
  function skipNarration() {
    if (!narration) return;
    setHistory(h => [...h, ...narration.events.slice(narration.index).filter(event => !(event.side === 'ai' && (event.t === 'play' || event.t === 'set')))]);
    setNarration(null); setFlash(null); setSpotlight(null); setAttackMotion(null); setView(narration.final);
    if (narration.final.status !== 'active') { setResult(narration.reward); setShowEnd(true); }
  }

  async function send(action: Action) {
    if (locked) return;
    setBusy(true); setError(null); setSelection(null); setInspect(null);
    try {
      const r = await run(op => cardsApi.action(op, action), { matchId: view.id, quiet: true });
      if (!r || !r.player.match) return;
      const events = r.result.events, final = r.player.match;
      const aiStart = events.findIndex(e => e.t === 'turn' && e.side === 'ai');
      const mine = aiStart === -1 ? events : events.slice(0, aiStart);
      setHistory(h => [...h, ...mine.filter(event => !(event.side === 'ai' && (event.t === 'play' || event.t === 'set')))]);
      const hit = [...mine].reverse().find(e => (e.t === 'damage' || e.t === 'heal' || e.t === 'fatigue') && (e.iids?.length || e.hero));
      if (hit) setFlash({ iids: hit.iids ?? [], hero: hit.hero, amount: hit.amount, kind: hit.t });
      const attackEvent = [...mine].reverse().find(e => e.t === 'attack');
      if (attackEvent?.iids?.[0] !== undefined) setAttackMotion({ attackerIid: attackEvent.iids[0], targetIid: attackEvent.iids[1], hero: attackEvent.hero });
      const trap = mine.find(e => e.t === 'trap' && e.side === 'player');
      if (trap?.cardId) setSpotlight({ cardId: trap.cardId, title: 'Bẫy kích hoạt', kind: 'trap' });
      if (aiStart === -1 || reducedMotion()) {
        if (aiStart !== -1) setHistory(h => [...h, ...events.slice(aiStart)]);
        setView(final);
        if (final.status !== 'active') { setResult(r.result.reward); setShowEnd(true); }
      } else {
        // Only `endTurn` is followed by AI events: the current board is exactly what the AI saw, so narrate on top of it.
        setView(v => ({ ...v, whoseTurn: 'ai', legal: { playable: [], targets: {}, attackers: {}, positions: [], slots: [], moves: [], swaps: [] } }));
        setNarration({ events: events.slice(aiStart), index: 0, final, reward: r.result.reward });
      }
    } catch (e) {
      if (e instanceof ApiRequestError) {
        if (e.code === 'CARD_ILLEGAL_ACTION') setError(e.message);
        else if (e.code === 'CARD_MATCH_OVER' || e.code === 'CARD_STATE_CHANGED') { await refresh(); }
        else setError(e.message);
      } else setError('Không gửi được. Kiểm tra mạng rồi thử lại.');
    } finally { setBusy(false); }
  }

  // ---- selection and targeting
  const legal = view.legal;
  const selectedHand = selection?.kind === 'hand' ? view.player.hand[selection.index] : undefined;
  const selectedDef = selectedHand ? def(selectedHand.cardId) : undefined;
  const selectedMinion = selection?.kind === 'minion' ? view.player.board.find(m => m.iid === selection.iid) : undefined;
  const targets: string[] | null = useMemo(() => {
    if (!myTurn || !selection) return null;
    if (selection.kind === 'hand') return legal.targets[selection.index] ?? null;
    return legal.attackers[selection.iid] ?? null;
  }, [myTurn, selection, legal]);
  const targetable = (id: string) => Boolean(targets?.includes(id));
  const enemyVisible = view.ai.board.filter(m => !m.stealth).length;
  function tapTarget(id: string) {
    if (!selection || !targets?.includes(id)) return;
    if (selection.kind === 'hand') void send({ type: 'play', handIndex: selection.index, targetId: id, ...(summonSlot ? { slotId: summonSlot } : {}) });
    else void send({ type: 'attack', attackerIid: selection.iid, targetId: id });
  }
  function tapEnemyMinion(m: Minion) {
    if (selection && targetable(`m:${m.iid}`)) { tapTarget(`m:${m.iid}`); return; }
    if (selection) return;
    setError(null);
    setInspect(i => (i?.iid === m.iid ? null : m));
  }
  function tapHand(index: number) {
    if (locked) return;
    setError(null); setInspect(null); setSummonSlot(null);
    setSelection(s => (s?.kind === 'hand' && s.index === index ? null : { kind: 'hand', index }));
  }
  function tapOwnMinion(m: Minion) {
    if (locked) return;
    if (selection?.kind === 'hand' && targetable(`m:${m.iid}`)) { tapTarget(`m:${m.iid}`); return; }
    setError(null); setInspect(null);
    // Own minions always open the action panel (attack / change position / details), even when they cannot attack yet.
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
    if (d.type === 'minion' && view.player.board.length >= catalog.rules.boardMax) return 'Sân đã đầy.';
    if (d.type === 'trap' && view.player.traps.length >= catalog.rules.trapMax) return `Chỉ úp tối đa ${catalog.rules.trapMax} bẫy.`;
    return 'Không có mục tiêu hợp lệ cho lá này.';
  };
  const whyNoAttack = (m: Minion): string => {
    if (m.position === 'defense') return 'Đang ở thế thủ: không tấn công được. Đổi sang thế công nếu còn lượt đổi.';
    if (m.frozen) return 'Đang bị đóng băng.';
    if (m.attack <= 0) return 'Không có công để tấn công.';
    if (m.attacksLeft <= 0) return m.summonedTurn === view.turn ? 'Vừa vào sân, lượt sau mới đánh được.' : 'Đã tấn công trong lượt này.';
    return 'Không có mục tiêu hợp lệ.';
  };

  async function playAgain() {
    setBusy(true);
    try { const r = await run(op => cardsApi.startMatch(op, view.difficulty)); if (r) navigate('/friends/cards/battle', { replace: true, state: { events: r.result.events } }); }
    catch { /* toasted */ } finally { setBusy(false); }
  }

  const last = history[history.length - 1];
  const statusLine = narration ? 'AI đang đi…' : busy ? 'Đang gửi…' : view.status !== 'active' ? 'Trận đã kết thúc' : myTurn ? 'Lượt của bạn' : 'Lượt của AI';
  const spotlightDef = spotlight?.cardId ? def(spotlight.cardId) : undefined;
  return (
    <div className={`battle battle--one-screen${narration ? ' is-narrating' : ''}`} aria-busy={busy || Boolean(narration)}>
      <header className="battle__top">
        <Link to="/friends/cards" className="battle__leave" aria-label="Rời trận, có thể quay lại trong 30 phút"><Icon name="chevronLeft" size={22} /> <span>Rời</span></Link>
        <div className="battle__turn" aria-live="polite">
          <strong>{statusLine}</strong>
          <span>Lượt {view.player.turns}/{view.turnsPerSide} · {DIFFICULTY_ICON[view.difficulty]} {catalog.difficulties[view.difficulty].label}</span>
        </div>
        <div className="battle__tools">
          <button type="button" className="btn btn-ghost battle__tool" aria-pressed={logOpen} onClick={() => setLogOpen(o => !o)} aria-label="Nhật ký trận"><Icon name="list" size={18} /></button>
          {view.status === 'active' && (confirmConcede
            ? <span className="battle__concede"><button type="button" className="btn btn-danger" disabled={busy} onClick={() => { setConfirmConcede(false); void send({ type: 'concede' }); }}>Bỏ cuộc thật</button><button type="button" className="btn btn-ghost" onClick={() => setConfirmConcede(false)}>Thôi</button></span>
            : <button type="button" className="btn btn-ghost battle__concede-btn" onClick={() => setConfirmConcede(true)}>Bỏ cuộc</button>)}
        </div>
      </header>

      <HeroBar side="ai" name={view.ai.deckName} hp={view.ai.hp} maxHp={view.ai.maxHp} mana={view.ai.mana} hand={view.ai.handCount} deck={view.ai.deckCount} traps={view.ai.trapCount}
        targetable={targetable('h:ai')} flash={flash?.hero === 'ai' ? flash : null} onClick={() => tapTarget('h:ai')} active={view.whoseTurn === 'ai' && view.status === 'active'}
        hint={selection?.kind === 'minion' && !targetable('h:ai') && enemyVisible > 0 ? 'Còn sinh vật địch: chưa đánh thẳng tướng được' : undefined} />

      <LaneBoard minions={view.ai.board} formation={view.ai.formation} side="ai" def={def} flash={flash} attackMotion={attackMotion} targetable={targetable} onTap={tapEnemyMinion} inspectIid={inspect?.iid} />
      <p className="battle__lane-phase"><strong>{view.player.phase === 'formation' ? 'Đội hình' : 'Main Phase'}</strong>{view.player.phase === 'formation' ? ' · Move/Swap một lần' : ''}</p>
      <BattleLegend />

      <div className="battle__mid" aria-live="polite">
        {flash?.amount ? <CombatFeedback flash={flash} /> : null}
        {spotlight ? (
          <div className={`battle__spot battle__spot--${spotlight.kind}`}>
            {spotlightDef ? <CardFace def={spotlightDef} size="md" level={spotlight.kind === 'play' ? aiLevel : 0} /> : <span className="battle__spot-back" aria-hidden="true">?</span>}
            <div className="battle__spot-text"><strong>{spotlight.title}</strong><span>{spotlightDef ? `${spotlightDef.name} — ${spotlightDef.text}` : 'Lá úp sấp sẽ kích hoạt khi bạn hành động trong lượt tới.'}</span></div>
          </div>
        ) : (
          <p className="battle__ticker">{last ? last.text : 'Trận đấu bắt đầu.'}</p>
        )}
        {error && <p className="battle__error" role="alert">{error}</p>}
        {narration && <div className="battle__narration-bar">
          <span className="text-sm text-muted">Tốc độ:</span>
          {(['slow', 'normal', 'fast'] as Speed[]).map(s => <button key={s} type="button" className={`chip${speed === s ? ' chip--brand' : ''}`} aria-pressed={speed === s} onClick={() => setSpeed(s)}>{SPEED_LABEL[s]}</button>)}
          <button type="button" className="btn btn-ghost btn-sm" onClick={skipNarration}>Bỏ qua</button>
        </div>}
      </div>

      <LaneBoard minions={view.player.board} formation={view.player.formation} side="player" def={def} flash={flash} attackMotion={attackMotion} targetable={targetable} selectedIid={selection?.kind === 'minion' ? selection.iid : undefined} canAttack={iid => Boolean(legal.attackers[iid]) && myTurn} onTap={tapOwnMinion} inspectIid={inspect?.iid} />
      {myTurn && view.player.phase === 'formation' && <div className="battle__formation-tools"><span className="chip chip--brand">{view.player.formationActionUsed ? 'Đội hình đã khóa cho lượt này.' : 'Chọn sinh vật rồi dùng Move hoặc Swap một lần'}</span></div>}

      <HeroBar side="player" name={view.player.deckName} hp={view.player.hp} maxHp={view.player.maxHp} mana={view.player.mana} deck={view.player.deckCount}
        traps={view.player.traps.length} trapNames={view.player.traps.map(t => def(t.cardId)?.name ?? 'Bẫy')}
        targetable={targetable('h:player')} flash={flash?.hero === 'player' ? flash : null} onClick={() => tapTarget('h:player')} active={myTurn} fatigue={view.player.fatigue} />

      <div className="battle__dock">
      <section className="battle__action" aria-label="Hành động">
        {selection?.kind === 'hand' && selectedDef ? (
          <div className="battle__selected">
            <div className="battle__selected-info">
              <strong>{selectedDef.name}{selectedHand && selectedHand.level > 0 ? ` +${selectedHand.level}` : ''}</strong>
              <span>{cardCost(selectedDef, selectedHand?.level ?? 0)} mana · {selectedDef.type === 'minion' ? `${scaledStats(selectedDef, selectedHand?.level ?? 0).attack}/${scaledStats(selectedDef, selectedHand?.level ?? 0).health}` : selectedDef.type === 'trap' ? 'Bẫy úp sấp' : 'Phép'}{selectedDef.keywords?.length ? ` · ${selectedDef.keywords.map(k => KEYWORD_LABEL[k]).join(', ')}` : ''}</span>
              <small>{selectedDef.text}</small>
            </div>
            {playableReason(selection.index) ? <span className="chip chip--warning">{playableReason(selection.index)}</span> : <>
              {selectedDef.type === 'minion' && <SummonSlotPicker formation={view.player.formation} slots={legal.slots} selected={summonSlot} onSelect={setSummonSlot} />}
              {legal.targets[selection.index] ? <span className="chip chip--brand battle__hint">Chạm vào mục tiêu đang sáng</span>
                : <button type="button" className="btn btn-primary" disabled={locked} onClick={playSelected}>{selectedDef.type === 'minion' ? 'Triệu hồi vào ô đã chọn' : selectedDef.type === 'trap' ? 'Úp bẫy' : 'Dùng phép'}</button>}
            </>}
            <button type="button" className="btn btn-ghost" onClick={() => setSelection(null)}>Hủy</button>
          </div>
        ) : selection?.kind === 'minion' && selectedMinion ? (
          <div className="battle__selected">
            <div className="battle__selected-info">
              <strong>{def(selectedMinion.cardId)?.name} · {selectedMinion.attack}/{selectedMinion.health} · {selectedMinion.position === 'attack' ? 'thế công' : 'thế thủ'}</strong>
              <span>{legal.attackers[selectedMinion.iid] ? (targets?.includes('h:ai') ? 'Chạm vào tướng AI đang sáng để đánh thẳng.' : `Chạm vào sinh vật địch đang sáng để tấn công.${view.ai.board.some(m => m.position === 'defense') ? ' Thế thủ: cần công ≥ máu để phá, không thì bạn chịu phần chênh.' : ' Thế công: hai bên cùng đánh, phần dư dồn vào tướng.'}`) : whyNoAttack(selectedMinion)}</span>
              <small>{def(selectedMinion.cardId)?.text}</small>
            </div>
            {myTurn && view.player.phase === 'formation' && !view.player.formationActionUsed && <FormationActions minion={selectedMinion} board={view.player.board} formation={view.player.formation} moves={legal.moves} swaps={legal.swaps} disabled={locked} onMove={slotId => void send({ type: 'move', iid: selectedMinion.iid, slotId })} onSwap={iid => void send({ type: 'swap', firstIid: selectedMinion.iid, secondIid: iid })} />}
            <button type="button" className="btn btn-ghost" onClick={() => setSelection(null)}>Hủy</button>
          </div>
        ) : inspect && def(inspect.cardId) ? (
          <div className="battle__selected battle__selected--inspect">
            <div className="battle__selected-info">
              <strong>{def(inspect.cardId)!.name}{inspect.level > 0 ? ` +${inspect.level}` : ''} · {inspect.attack}/{inspect.health} · {inspect.position === 'attack' ? 'thế công' : 'thế thủ'}</strong>
              <span>{[...inspect.keywords.filter(k => k !== 'shield' && k !== 'stealth').map(k => KEYWORD_LABEL[k]), inspect.shield ? 'Khiên' : '', inspect.stealth ? 'Ẩn thân' : '', inspect.frozen ? 'Đóng băng' : '', inspect.silenced ? 'Im lặng (mất hiệu ứng)' : ''].filter(Boolean).join(', ') || 'Không có từ khóa'}{inspect.position === 'defense' ? ` · Cần ${inspect.health} công để phá` : ''}</span>
              <small>{def(inspect.cardId)!.text}</small>
            </div>
            {!locked && <button type="button" className="btn btn-outline" onClick={() => { setInspect(null); void send({ type: 'endTurn' }); }}>Kết thúc lượt</button>}
            <button type="button" className="btn btn-ghost" onClick={() => setInspect(null)}>Đóng</button>
          </div>
        ) : (
          <button type="button" className="btn btn-primary btn-lg battle__end" disabled={locked} onClick={() => void send({ type: view.player.phase === 'formation' ? 'mainPhase' : 'endTurn' })}>
            {busy || narration ? <span className="spinner" aria-hidden="true" /> : null}{narration ? 'AI đang đi…' : view.player.phase === 'formation' ? 'Vào Main Phase' : 'Kết thúc lượt'}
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
            {history.map((e, i) => <li key={i} className={`battle__log-item battle__log-item--${e.side ?? 'none'} battle__log-item--${e.t}`}>{e.text}</li>)}
            <li ref={logEnd} aria-hidden="true" />
          </ol>
        </aside>
      )}

      {showEnd && result && <EndOverlay result={result} view={view} catalog={catalog} busy={busy} onAgain={playAgain} onHome={() => navigate('/friends/cards')} />}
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

function CombatFeedback({ flash }: { flash: CombatFlash }) {
  const healing = flash.kind === 'heal';
  return <div className={`battle__impact battle__impact--${healing ? 'heal' : 'damage'}`} role="status" aria-live="assertive"><strong>{healing ? `+${flash.amount}` : `−${flash.amount}`}</strong><span>{healing ? 'Hồi máu' : 'Sát thương'}</span></div>;
}

function HeroBar({ side, name, hp, maxHp, mana, hand, deck, traps, trapNames, targetable, flash, onClick, active, fatigue, hint }: {
  side: 'ai' | 'player'; name: string; hp: number; maxHp: number; mana: number; hand?: number; deck: number; traps: number; trapNames?: string[]; targetable: boolean;
  flash: CombatFlash | null; onClick: () => void; active: boolean; fatigue?: number; hint?: string;
}) {
  const label = side === 'ai' ? 'Tướng AI' : 'Tướng của bạn';
  return (
    <div className={`duel-hero duel-hero--${side}${active ? ' is-active' : ''}${targetable ? ' is-targetable' : ''}${flash ? ` is-flash is-flash--${flash.kind}` : ''}`}>
      <button type="button" className="duel-hero__portrait" onClick={onClick} disabled={!targetable} aria-label={`${label}, ${hp} máu${targetable ? ', chạm để chọn làm mục tiêu' : ''}`}>
        <span aria-hidden="true">{side === 'ai' ? '🤖' : '🧑'}</span>
        {flash?.amount ? <span className="duel-hero__float" aria-hidden="true">{flash.kind === 'heal' ? `+${flash.amount}` : `−${flash.amount}`}</span> : null}
      </button>
      <div className="duel-hero__body">
        <div className="duel-hero__name"><strong>{label}</strong><span>{name}</span></div>
        <div className="duel-hero__hp" aria-label={`${hp} trên ${maxHp} máu`}><span className="duel-hero__hp-fill" style={{ width: `${Math.max(0, (hp / maxHp) * 100)}%` }} /><b>{hp}</b></div>
        <div className="duel-hero__meta">
          <span className="duel-hero__mana" aria-label={`${mana} mana đang có`}><b>{mana} mana</b></span>
          {hand !== undefined && <span title="Số lá trên tay">Tay {hand}</span>}
          <span title="Số lá còn trong bộ">Bộ {deck}</span>
          <span className={`duel-hero__traps${traps ? ' has-traps' : ''}`} title={trapNames?.length ? `Bẫy đã úp: ${trapNames.join(', ')}` : 'Bẫy úp sấp'}>
            {Array.from({ length: 2 }, (_, i) => <i key={i} className={i < traps ? 'is-set' : ''} />)} {traps ? `${traps} bẫy` : 'bẫy'}
          </span>
          {fatigue ? <span className="text-warning">kiệt sức {fatigue}</span> : null}
        </div>
        {hint && <div className="duel-hero__hint">{hint}</div>}
      </div>
    </div>
  );
}

function SummonSlotPicker({ formation, slots, selected, onSelect }: { formation: import('./types').FormationSnapshot; slots: string[]; selected: string | null; onSelect: (slotId: string) => void }) {
  const available = formation.slots.filter(slot => slots.includes(slot.id));
  const lanes = (['frontline', 'backline'] as const).map(lane => ({ lane, slot: available.find(item => item.lane === lane) })).filter(item => item.slot);
  return <div className="battle__slot-picker" aria-label="Chọn ô triệu hồi">
    <span className="text-sm text-muted">Chọn hàng, hệ thống tự xếp từ trái qua phải</span>
    <div className="battle__slot-buttons">
      {lanes.map(({ lane, slot }) => <button key={lane} type="button" className={`chip${selected === slot!.id ? ' chip--brand' : ''}`} aria-pressed={selected === slot!.id} onClick={() => onSelect(slot!.id)}>{lane === 'frontline' ? 'Hàng thủ' : 'Hàng công'}</button>)}
      {!lanes.length && <span className="chip chip--warning">Không còn ô trống</span>}
    </div>
  </div>;
}

function FormationActions({ minion, board, formation, moves, swaps, disabled, onMove, onSwap }: { minion: Minion; board: Minion[]; formation: import('./types').FormationSnapshot; moves: { iid: number; slotId: string }[]; swaps: { firstIid: number; secondIid: number }[]; disabled: boolean; onMove: (slotId: string) => void; onSwap: (iid: number) => void }) {
  const moveTargets = moves.filter(move => move.iid === minion.iid);
  const swapTargets = swaps.map(pair => pair.firstIid === minion.iid ? pair.secondIid : pair.secondIid === minion.iid ? pair.firstIid : null).filter((iid): iid is number => iid !== null);
  return <div className="battle__formation-actions" aria-label="Điều chỉnh đội hình">
    {moveTargets.length > 0 && <div className="battle__formation-action-group"><strong>Move</strong><div className="battle__slot-buttons">{moveTargets.map(move => {
      const slot = formation.slots.find(item => item.id === move.slotId);
      return <button key={move.slotId} type="button" className="chip" disabled={disabled} onClick={() => onMove(move.slotId)}>Move → {slot?.lane === 'frontline' ? 'Frontline' : 'Backline'} · {move.slotId}</button>;
    })}</div></div>}
    {swapTargets.length > 0 && <div className="battle__formation-action-group"><strong>Swap</strong><div className="battle__slot-buttons">{swapTargets.map(iid => {
      const other = board.find(item => item.iid === iid);
      return <button key={iid} type="button" className="chip" disabled={disabled} onClick={() => onSwap(iid)}>Swap với {other?.cardId ?? `#${iid}`}</button>;
    })}</div></div>}
  </div>;
}

function LaneBoard({ minions, formation, side, def, flash, attackMotion, targetable, onTap, selectedIid, canAttack, inspectIid }: { minions: Minion[]; formation: import('./types').FormationSnapshot; side: 'ai' | 'player'; def: (id: string) => CardDef | undefined; flash: CombatFlash | null; attackMotion: AttackMotion | null; targetable: (id: string) => boolean; onTap: (m: Minion) => void; selectedIid?: number; canAttack?: (iid: number) => boolean; inspectIid?: number }) {
  const lane = (name: 'frontline' | 'backline') => {
    const slots = formation.slots.filter(slot => slot.lane === name);
    return <div key={name} className={`battle-lane battle-lane--${name} battle-lane--slots-${slots.length}`}>{slots.map(slot => <LaneSlot key={slot.id} slotId={slot.id} minions={minions} def={def} flash={flash} attackMotion={attackMotion} targetable={targetable} onTap={onTap} selectedIid={selectedIid} canAttack={canAttack} inspectIid={inspectIid} />)}</div>;
  };
  const ordered = side === 'player' ? ['frontline', 'backline'] as const : ['backline', 'frontline'] as const;
  return <div className={`battle-lane-wrap battle-lane-wrap--${side}`}><span className="battle-lane__label">{side === 'ai' ? 'Sân đối thủ' : 'Sân của bạn'}</span>{ordered.map(lane)}</div>;
}
function LaneSlot({ slotId, minions, def, flash, attackMotion, targetable, onTap, selectedIid, canAttack, inspectIid }: { slotId: string; minions: Minion[]; def: (id: string) => CardDef | undefined; flash: CombatFlash | null; attackMotion: AttackMotion | null; targetable: (id: string) => boolean; onTap: (m: Minion) => void; selectedIid?: number; canAttack?: (iid: number) => boolean; inspectIid?: number }) {
  const m = minions.find(item => item.slotId === slotId); if (!m) return <span className="formation-slot" aria-label={`Ô trống ${slotId}`}>Ô trống</span>; const d = def(m.cardId); const id = `m:${m.iid}`; const hit = flash?.iids.includes(m.iid) ? flash : null; const motionClass = attackMotion?.attackerIid === m.iid ? ' is-attacking' : attackMotion?.targetIid === m.iid ? ' is-colliding' : ''; const classes = ['minion', `minion--${d?.rarity ?? 'common'}`, `minion--${m.position}`, targetable(id) ? 'is-targetable' : '', selectedIid === m.iid || inspectIid === m.iid ? 'is-selected' : '', canAttack?.(m.iid) ? 'can-attack' : '', m.frozen ? 'is-frozen' : '', m.stealth ? 'is-stealth' : '', hit ? `is-flash is-flash--${hit.kind}` : '', motionClass].filter(Boolean).join(' '); return <button type="button" className={classes} onClick={() => onTap(m)} aria-label={`${d?.name ?? 'Sinh vật'}, ${m.attack} công, ${m.health} máu, ${m.position === 'attack' ? 'thế công' : 'thế thủ'}`}><span className="minion__inner">{d ? <CardArt def={d} size="xs" className="minion__art" /> : null}<span className="minion__name">{d?.name}</span><span className="minion__badges">{m.keywords.map(k => <i key={k}>{KEYWORD_BADGE[k]}</i>)}</span><span className={`minion__pos minion__pos--${m.position}`}>{m.position === 'attack' ? 'Công' : 'Thủ'}</span><span className="minion__stats"><b className="minion__atk">{m.attack}</b><b className="minion__hp">{m.health}</b></span>{hit?.amount ? <span className={`minion__float minion__float--${hit.kind}`} aria-hidden="true">{hit.kind === 'heal' ? `+${hit.amount}` : `−${hit.amount}`}</span> : null}</span></button>;
}


function EndOverlay({ result, view, catalog, busy, onAgain, onHome }: { result: MatchReward; view: MatchView; catalog: Catalog; busy: boolean; onAgain: () => void; onHome: () => void }) {
  const title = { won: 'Bạn thắng!', lost: 'Bạn thua', draw: 'Hòa', conceded: 'Đã bỏ cuộc', expired: 'Trận hết hạn', active: '' }[result.outcome];
  const art = { won: '🏆', lost: '💤', draw: '🤝', conceded: '🏳️', expired: '⏳', active: '' }[result.outcome];
  const total = result.ember + result.firstWinBonus;
  return (
    <div className="cards-overlay" role="dialog" aria-modal="true" aria-labelledby="battle-end-title">
      <div className="cards-overlay__panel battle-end">
        <span className="battle-end__art" aria-hidden="true">{art}</span>
        <h2 id="battle-end-title">{title}</h2>
        <p className="text-sm text-muted">vs {view.ai.deckName} · {catalog.difficulties[view.difficulty].label} · {view.player.turns} lượt</p>
        {total > 0 ? (
          <div className="battle-end__reward">
            <strong>+{total} {EMBER}</strong>
            <span>{result.ember} {EMBER} {result.outcome === 'won' ? 'tiền thắng' : 'tiền an ủi'}{result.firstWinBonus ? ` + ${result.firstWinBonus} ${EMBER} lần đầu thắng độ này` : ''}{result.reducedRate ? ' (mức giảm vì đã đủ trận thưởng đủ hôm nay)' : ''}</span>
          </div>
        ) : (
          <p className="text-sm text-muted">{result.outcome === 'conceded' || result.outcome === 'expired' ? 'Bỏ cuộc hoặc để trận hết hạn không nhận Ember.' : result.reducedRate ? 'Hôm nay bạn đã nhận đủ số trận thua có thưởng.' : ''}</p>
        )}
        {(result.outcome === 'won' || result.outcome === 'lost' || result.outcome === 'draw') && <p className="text-sm text-muted">Tiến độ nhiệm vụ ngày đã được cộng.</p>}
        <div className="btn-row cards-overlay__actions">
          <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={onAgain}>{busy && <span className="spinner" aria-hidden="true" />}Chơi lại</button>
          <button type="button" className="btn btn-outline btn-lg" onClick={onHome}>Về trang game</button>
        </div>
      </div>
    </div>
  );
}

/** Cheap local mirror of the most visible events, so the board moves while the AI's turn is narrated. The final view replaces everything. */
function applyEvent(v: MatchView, e: LogEvent, def: (id: string) => CardDef | undefined, aiLevel: number): MatchView {
  const next: MatchView = { ...v, player: { ...v.player, board: v.player.board.map(m => ({ ...m })), traps: [...v.player.traps] }, ai: { ...v.ai, board: v.ai.board.map(m => ({ ...m })) } };
  const find = (iid: number) => next.ai.board.find(m => m.iid === iid) ?? next.player.board.find(m => m.iid === iid);
  const fresh = (iid: number, cardId: string, level: number, attack: number, health: number, position: Position): Minion => {
    const d = def(cardId);
    return { iid, cardId, level, attack, health, maxHealth: health, keywords: [...(d?.keywords ?? [])], silenced: false, shield: d?.keywords?.includes('shield') ?? false, frozen: false, stealth: d?.keywords?.includes('stealth') ?? false, attacksLeft: 0, summonedTurn: next.turn, position, canSwitch: false };
  };
  switch (e.t) {
    case 'turn': if (e.side) { next.whoseTurn = e.side; next[e.side].mana = e.amount ?? next[e.side].mana; if (e.side === 'ai') next.ai.turns += 1; } break;
    case 'draw': if (e.side === 'ai') { next.ai.handCount += 1; next.ai.deckCount = Math.max(0, next.ai.deckCount - 1); } break;
    case 'burn': if (e.side === 'ai') next.ai.deckCount = Math.max(0, next.ai.deckCount - 1); break;
    case 'fatigue': if (e.hero) next[e.hero].hp -= e.amount ?? 0; break;
    case 'play': if (e.side === 'ai') { next.ai.handCount = Math.max(0, next.ai.handCount - 1); const d = e.cardId ? def(e.cardId) : undefined; if (d) next.ai.mana = Math.max(0, next.ai.mana - cardCost(d, aiLevel)); } break;
    case 'set': if (e.side === 'ai') { next.ai.handCount = Math.max(0, next.ai.handCount - 1); next.ai.trapCount = Math.min(2, next.ai.trapCount + 1); } break;
    case 'trap': if (e.side === 'ai') next.ai.trapCount = Math.max(0, next.ai.trapCount - 1); else if (e.side === 'player' && e.cardId) { const i = next.player.traps.findIndex(t => t.cardId === e.cardId); if (i >= 0) next.player.traps.splice(i, 1); } break;
    case 'position': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.position) m.position = e.position; } break;
    case 'summon': if (e.side && e.cardId && e.iids?.[0] !== undefined && !find(e.iids[0])) {
      const d = def(e.cardId); const level = e.side === 'ai' && !d?.token ? aiLevel : 0; const stats = e.attack !== undefined && e.health !== undefined ? { attack: e.attack, health: e.health } : d ? scaledStats(d, level) : { attack: 0, health: 1 };
      next[e.side].board.push(fresh(e.iids[0], e.cardId, level, stats.attack, stats.health, e.position ?? 'attack'));
    } break;
    case 'transform': if (e.side && e.cardId && e.iids?.length === 2) {
      const board = next[e.side].board, index = board.findIndex(m => m.iid === e.iids![0]);
      const d = def(e.cardId); const stats = e.attack !== undefined && e.health !== undefined ? { attack: e.attack, health: e.health } : d ? scaledStats(d, 0) : { attack: 1, health: 1 };
      const replacement = fresh(e.iids[1], e.cardId, 0, stats.attack, stats.health, e.position ?? 'attack');
      if (index >= 0) board[index] = replacement; else board.push(replacement);
    } break;
    case 'buff': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.attack !== undefined && e.health !== undefined) { m.attack = Math.max(0, m.attack + e.attack); m.health += e.health; m.maxHealth += e.health; } } break;
    case 'swap': for (const iid of e.iids ?? []) { const m = find(iid); if (m && e.attack !== undefined && e.health !== undefined) { m.attack = e.attack; m.health = e.health; m.maxHealth = Math.max(e.health, 1); } } break;
    case 'silence': for (const iid of e.iids ?? []) { const m = find(iid); if (m) { m.keywords = []; m.silenced = true; m.shield = false; m.stealth = false; } } break;
    case 'grant': for (const iid of e.iids ?? []) { const m = find(iid); const kw = /được (.+)\.$/.exec(e.text)?.[1]; const key = kw ? (Object.entries(KEYWORD_LABEL).find(([, label]) => label === kw)?.[0] as Keyword | undefined) : undefined; if (m && key) { if (!m.keywords.includes(key)) m.keywords.push(key); if (key === 'shield') m.shield = true; if (key === 'stealth') m.stealth = true; } } break;
    case 'discard': if (e.side === 'ai') next.ai.handCount = Math.max(0, next.ai.handCount - 1); break;
    case 'damage': if (e.hero) next[e.hero].hp -= e.amount ?? 0; else for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.health -= e.amount ?? 0; } break;
    case 'heal': if (e.hero) next[e.hero].hp = Math.min(next[e.hero].maxHp, next[e.hero].hp + (e.amount ?? 0)); else for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.health = Math.min(m.maxHealth, m.health + (e.amount ?? 0)); } break;
    case 'death': next.ai.board = next.ai.board.filter(m => !e.iids?.includes(m.iid)); next.player.board = next.player.board.filter(m => !e.iids?.includes(m.iid)); break;
    case 'freeze': for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.frozen = true; } break;
    case 'shield': for (const iid of e.iids ?? []) { const m = find(iid); if (m) m.shield = /nhận Khiên/.test(e.text); } break;
    case 'attack': for (const iid of e.iids?.slice(0, 1) ?? []) { const m = find(iid); if (m) m.stealth = false; } break;
    default: break;
  }
  return next;
}
