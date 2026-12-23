import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { DerbyAudio } from './derbyAudio';
import {
  SIDES, SIDE_LABEL, TEAMS, WINNER_LABEL, ZERO_STAKES, addStakes, derbyFrame, formatEmber, placedStakes, signedEmber, total,
  type DerbyFrame, type DerbySnapshot,
} from './derbyLogic';
import { BetSpot, ChipRail, Dialog, FairnessDialog, MyRounds, PlayingCard, ResultRoad, SoundIcon, Winners, type SpotOutcome } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { DerbyRound, DerbySide, DerbyStakes, DerbyState } from './derbyTypes';
// The dark Ember Duel shell lives in cards.css; import it so a direct visit or refresh matches the hub.
import './cards.css';
import './derby.css';

const derbyKey = ['friends', 'cards', 'derby'] as const;
const historyKey = [...derbyKey, 'history'] as const;
const CHIP_KEY = 'lw.derby.chip';
/** A chip this close to the lock would likely arrive late; the spots close a moment early instead. */
const LAST_CALL_MS = 250;

type SideTab = 'round' | 'mine';

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

/** Attach the server/browser clock difference, measured around the request like a tiny NTP exchange. */
async function timed<T extends DerbyState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** A snapshot taken before the reveal must not turn revealed cards face down again. */
function keepReveal(current: DerbySnapshot | undefined, next: DerbySnapshot): DerbySnapshot {
  if (!current || current.round.id !== next.round.id || !current.round.result || next.round.result) return next;
  return { ...next, round: current.round };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

export function DerbyPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: derbyKey,
    queryFn: async ({ signal }) => keepReveal(queryClient.getQueryData<DerbySnapshot>(derbyKey), await timed(() => cardsApi.derbyState(signal))),
    // Phases run on the clock and the reveal comes through its own watch; polls bring the crowd and the balance.
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.derbyHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [pending, setPending] = useState<{ roundId: string; stakes: DerbyStakes } | null>(null);
  const [sideTab, setSideTab] = useState<SideTab>('round');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairRound, setFairRound] = useState<DerbyRound | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<DerbyAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: DerbyStakes } | null>(null);
  const sendingRef = useRef(false);
  /** When this page first had each round's cards, so the flips play from the reveal (or at once for a late visit). */
  const seenRef = useRef<{ roundId: string; at: number } | null>(null);
  const cues = useRef<{ roundId: string | null; stage: DerbyFrame['stage'] | null; home: boolean; away: boolean; result: boolean; tick: number }>({ roundId: null, stage: null, home: false, away: false, result: false, tick: 0 });

  const data = query.data;
  const round = data?.round;
  if (round?.result && seenRef.current?.roundId !== round.id) seenRef.current = { roundId: round.id, at: Date.now() };

  // Smooth the measured clock offset so the countdown does not twitch on every poll.
  const sample = data?.clockOffset;
  const clockOffset = useMemo(() => {
    if (sample === undefined) return offsetRef.current ?? 0;
    const previous = offsetRef.current;
    const next = previous === null || Math.abs(sample - previous) > 750 ? sample : previous + (sample - previous) * 0.25;
    offsetRef.current = next;
    return next;
  }, [sample]);

  useEffect(() => {
    const timer = window.setInterval(() => setClientNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);

  // ---- sound --------------------------------------------------------------------------------------------------
  useEffect(() => {
    const audio = new DerbyAudio();
    audioRef.current = audio;
    setMuted(audio.muted);
    const unlock = () => { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); };
    const onVisibility = () => { if (document.hidden) audio.pause(); else audio.recover(); };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', onVisibility);
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  function toggleMute() {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.setMuted(next);
    if (!next) { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); }
    setMuted(next);
  }

  // ---- the reveal and the next round ----------------------------------------------------------------------------
  // The cards do not wait for a poll: a reveal watch is held open on the round and answers the moment they are out.
  const watchRoundId = round && !round.result ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const answer = await cardsApi.derbyReveal(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        if (!answer.revealed || !answer.round) {
          retry = window.setTimeout(() => void watch(), Date.now() - sentAt < 1_000 ? 1_000 : 0);
          return;
        }
        const revealed = answer.round;
        // A poll sent before the reveal would still have the cards face down; drop it.
        await queryClient.cancelQueries({ queryKey: derbyKey, exact: true });
        queryClient.setQueryData<DerbySnapshot>(derbyKey, current => current && current.round.id === revealed.id && !current.round.result
          ? { ...current, round: revealed }
          : current);
        // Settled slips and the balance (held on screen until the result shows).
        void refetchState();
      } catch {
        if (!controller.signal.aborted) retry = window.setTimeout(() => void watch(), 1_500);
      }
    };
    void watch();
    return () => {
      controller.abort();
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [watchRoundId, queryClient, refetchState]);

  // The next round opens when the current one ends: ask right then instead of at the next poll.
  const endsAt = round?.endsAt;
  useEffect(() => {
    if (!endsAt) return;
    const delay = Date.parse(endsAt) - clockOffset - Date.now() + 80;
    if (delay < 0 || delay > 120_000) return;
    const timer = window.setTimeout(() => void refetchState(), delay);
    return () => window.clearTimeout(timer);
  }, [endsAt, clockOffset, refetchState]);

  const seenAt = round && seenRef.current?.roundId === round.id ? seenRef.current.at : null;
  const frame = round ? derbyFrame(round, clockOffset, seenAt, clientNow) : null;
  const resultShown = Boolean(frame?.resultShown);

  // The road and "Của tôi" learn of a round once its result is on screen, never before the cards turn.
  const roundId = round?.id ?? null;
  useEffect(() => {
    if (roundId && resultShown) void queryClient.invalidateQueries({ queryKey: historyKey });
  }, [roundId, resultShown, queryClient]);

  // Sound cues, once each per round.
  const stage = frame?.stage ?? null;
  const homeShown = Boolean(frame?.homeShown);
  const awayShown = Boolean(frame?.awayShown);
  const tickSecond = frame && frame.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : 0;
  const myBets = useMemo(() => data?.bets.filter(bet => bet.status !== 'cancelled') ?? [], [data?.bets]);
  const myStake = myBets.reduce((sum, bet) => sum + bet.amount, 0);
  const myPaid = myBets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
  const myNet = myPaid - myStake;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    const fresh = cue.roundId !== roundId;
    if (fresh) Object.assign(cue, { roundId, stage: null, home: homeShown, away: awayShown, result: resultShown, tick: 0 });
    if (soundReady) {
      if (stage === 'betting' && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'locked' && cue.stage === 'betting') audio.whistle();
      if (homeShown && !cue.home) audio.flip();
      if (awayShown && !cue.away) audio.flip();
      if (resultShown && !cue.result && round?.result) {
        audio.roar(round.result.winner === 'draw');
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 350);
      }
    }
    Object.assign(cue, { stage, home: homeShown, away: awayShown, result: resultShown, tick: tickSecond });
  }, [roundId, stage, homeShown, awayShown, resultShown, tickSecond, soundReady, round?.result, myStake, myNet]);

  // ---- the table's hands: chips dragged onto spots, stacks moved between spots, the last step taken back ----------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(spot: DerbySide, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<DerbyState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: derbyKey, exact: true });
    queryClient.setQueryData<DerbySnapshot>(derbyKey, cached => keepReveal(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (spot, value) => stakeRef.current(spot as DerbySide, value),
    withdraw: betId => applyState(() => cardsApi.derbyWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.derbyMove(operationId, roundId ?? '', change)),
    onError: error => { toast.error(error instanceof ApiRequestError ? error.message : 'Không thực hiện được, hãy thử lại.'); void refetchState(); },
    onSound: kind => (kind === 'drop' ? audioRef.current?.placed() : audioRef.current?.chip()),
  });
  const recordBet = table.recordBet;

  // ---- slips ---------------------------------------------------------------------------------------------------
  const flush = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    try {
      while (queueRef.current) {
        const batch = queueRef.current;
        queueRef.current = null;
        let retried = false;
        for (;;) {
          const current = queryClient.getQueryData<DerbySnapshot>(derbyKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Vòng đã đổi, cược chưa được gửi.'); break; }
          const stakes = Object.fromEntries(SIDES.filter(side => batch.stakes[side] > 0).map(side => [side, batch.stakes[side]])) as Partial<DerbyStakes>;
          try {
            const next = await timed(() => cardsApi.derbyBet(operation(current.revision), batch.roundId, stakes));
            queryClient.setQueryData<DerbySnapshot>(derbyKey, cached => keepReveal(cached, next));
            recordBet(next.bet.id);
            audioRef.current?.placed();
            break;
          } catch (error) {
            // Something else moved the Ember revision (another tab, a payout): read it again and send once more.
            if (!retried && error instanceof ApiRequestError && error.code === 'CONFLICT') {
              retried = true;
              await refetchState();
              continue;
            }
            toast.error(error instanceof ApiRequestError ? error.message : 'Không đặt được cược.');
            void refetchState();
            break;
          }
        }
        setPending(previous => {
          if (!previous || previous.roundId !== batch.roundId) return previous;
          const left = addStakes(previous.stakes, { home: -batch.stakes.home, draw: -batch.stakes.draw, away: -batch.stakes.away });
          return total(left) > 0 ? { roundId: previous.roundId, stakes: left } : null;
        });
      }
    } finally {
      sendingRef.current = false;
    }
  }, [queryClient, refetchState, toast, recordBet]);

  if (query.isError && !data) {
    return <Page title="Derby Lửa" back="/friends/cards/casino" bell={false} className="derby-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Derby Lửa. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame) {
    return <Page title="Derby Lửa" back="/friends/cards/casino" bell={false} width="wide" className="derby-page"><Skeleton height={320} count={2} /></Page>;
  }

  const config = data.config;
  const chip = config.chips.includes(chipChoice) ? chipChoice : config.chips[Math.min(1, config.chips.length - 1)] ?? config.minBet;
  const placed = placedStakes(data.bets);
  // On the spots: a stack being moved shows on its new spot at once (betTable.tsx).
  const shownPlaced = table.view(placed);
  const queued = pending && pending.roundId === round.id ? pending.stakes : ZERO_STAKES;
  const mine = addStakes(placed, queued);
  const betting = frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS;
  // Paid for this round but not yet on screen: the balance waits for the result like the cards do.
  const unseenPayout = round.result && !resultShown ? myPaid : 0;
  const shownEmber = data.ember - total(queued) - unseenPayout;
  const spendable = data.ember - total(queued);
  const roomLeft = config.maxRoundStake - total(mine);

  function canAdd(add: DerbyStakes): string | null {
    if (!betting) return 'Đã khóa cược';
    if ((mine.home > 0 && add.away > 0) || (mine.away > 0 && add.home > 0)) return add.home > 0 ? 'Bạn đã chọn Khách' : 'Bạn đã chọn Nhà';
    if (total(add) > spendable) return 'Không đủ Ember';
    if (total(add) > roomLeft) return `Tối đa ${formatEmber(config.maxRoundStake)}/vòng`;
    return null;
  }

  function stake(add: DerbyStakes) {
    if (!round || canAdd(add)) return;
    audioRef.current?.unlock();
    audioRef.current?.chip();
    const base = queueRef.current && queueRef.current.roundId === round.id ? queueRef.current.stakes : ZERO_STAKES;
    queueRef.current = { roundId: round.id, stakes: addStakes(base, add) };
    setPending(previous => ({ roundId: round.id, stakes: addStakes(previous && previous.roundId === round.id ? previous.stakes : ZERO_STAKES, add) }));
    void flush();
  }
  stakeRef.current = (side, value) => stake({ ...ZERO_STAKES, [side]: value });

  function chooseChip(value: number) {
    setChipChoice(value);
    try { localStorage.setItem(CHIP_KEY, String(value)); } catch { /* ignore */ }
    audioRef.current?.chip();
  }

  const one = (side: DerbySide): DerbyStakes => ({ ...ZERO_STAKES, [side]: chip });
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có cược vòng trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có cược để gấp đôi';
  const result = round.result;

  function spotOutcome(side: DerbySide): SpotOutcome {
    if (!result || !resultShown) return null;
    if (side === result.winner) return 'win';
    if (result.winner === 'draw' && mine[side] > 0) return 'half';
    return 'lose';
  }

  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng cược.` : `Chọn chip rồi bấm vào Nhà, Hòa hoặc Khách.`
    : frame.stage === 'locked' ? 'Hết giờ đặt cược. Chuẩn bị lật bài…'
    : frame.stage === 'next' ? 'Vòng mới sắp mở…'
    : resultShown && result ? `${WINNER_LABEL[result.winner]}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : 'Đang lật bài…';
  const done = (history.data?.rounds ?? []).filter(item => item.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(item => item.roundId !== round.id || resultShown);

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Derby Lửa" back="/friends/cards/casino" bell={false} width="wide" className="derby-page" actions={headerActions}>
    <div className="dby">
      <div className="dby__main">
        <section className="dby-pitch" data-stage={frame.stage} data-winner={resultShown && result ? result.winner : undefined} aria-label="Sân Derby Lửa">
          <span className="dby-pitch__timer" aria-hidden="true"><span style={{ transform: `scaleX(${frame.left})` }} data-hurry={frame.stage === 'betting' && frame.msToLock <= 3_000 || undefined} /></span>
          {(['home', 'away'] as const).map(side => <div key={side} className={`dby-pitch__side dby-pitch__side--${side}`}>
            <span className="dby-pitch__team"><i className="dby-pitch__crest" style={{ '--dby-icon': `url("${TEAMS[side].icon}")` } as CSSProperties} aria-hidden="true" />{TEAMS[side].label}<span className="dby-pitch__teamname">· {TEAMS[side].team}</span></span>
            <PlayingCard side={side} rank={result ? result[side] : null} faceUp={side === 'home' ? frame.homeShown : frame.awayShown}
              outcome={resultShown && result ? (result.winner === 'draw' ? 'draw' : result.winner === side ? 'win' : 'lose') : null} />
          </div>)}
          <div className="dby-pitch__center" aria-live="polite">
            {frame.stage === 'betting' && <>
              <span className="dby-pitch__caption">Đặt cược</span>
              <strong className="dby-pitch__count" data-hurry={frame.msToLock <= 3_000 || undefined}>{(frame.msToLock / 1000).toFixed(1)}</strong>
              <span className="dby-pitch__sub">{data.crowd.players > 0 ? `${data.crowd.players} người đang cược` : 'giây'}</span>
            </>}
            {frame.stage === 'locked' && <><Icon name="lock" size={26} /><span className="dby-pitch__caption">Hết giờ đặt cược</span></>}
            {frame.stage === 'dealing' && <span className="dby-pitch__caption">Lật bài</span>}
            {frame.stage === 'next' && <span className="dby-pitch__caption">Vòng mới sắp mở…</span>}
            {frame.stage === 'result' && result && <div className="dby-result" data-winner={result.winner}>
              <strong>{WINNER_LABEL[result.winner]}</strong>
              {myStake > 0 && <span data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</span>}
            </div>}
          </div>
          {frame.stage === 'result' && result && myNet > 0 && <div className="dby-sparks" aria-hidden="true">{Array.from({ length: 14 }, (_, index) => <i key={index} style={{ '--i': index } as CSSProperties} />)}</div>}
        </section>

        <section className="dby-table" aria-label="Đặt cược">
          <div className="dby-spots">
            {SIDES.map(side => {
              const block = canAdd(one(side));
              return <BetSpot key={side} side={side} ratio={side === 'draw' ? `1 ăn ${config.returns.draw - 1}` : `1 ăn ${config.returns.side - 1}`}
                placed={shownPlaced[side]} pending={queued[side]} chip={chip} disabled={Boolean(block)} note={frame.stage === 'betting' ? block : null}
                outcome={spotOutcome(side)} onBet={() => { if (table.clickAllowed(side)) stake(one(side)); }}
                dropOver={table.drag?.over === side} onStackDown={betting && placed[side] ? table.beginStack(side, placed[side]) : undefined} />;
            })}
          </div>
          <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} onChipDown={betting ? table.beginChip : undefined} />
            <div className="dby-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={!table.canUndo} onClick={() => void table.undo()} title="Rút lại lần đặt hoặc lần chuyển chip gần nhất"><UndoIcon />Hoàn tác</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock)} title={repeatBlock ?? undefined} onClick={() => repeat && stake(repeat)}>
                <Icon name="refresh" size={16} />Đặt lại
              </button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(doubleBlock)} title={doubleBlock ?? undefined} onClick={() => stake(placed)}>×2 Gấp đôi</button>
            </div>
          </div>
          <p className="dby-hint" role="status">{hint}</p>
        </section>
      </div>

      <aside className="dby-side" aria-label="Bảng cầu và lịch sử">
        <section className="dby-panel" aria-labelledby="dby-road-title">
          <header className="dby-panel__head"><h2 id="dby-road-title">Bảng cầu</h2><span>{done.length} vòng gần nhất</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <ResultRoad rounds={done} onPick={setFairRound} />}
        </section>
        <section className="dby-panel">
          <div className="dby-tabs" role="group" aria-label="Vòng này và của tôi">
            <button type="button" aria-pressed={sideTab === 'round'} onClick={() => setSideTab('round')}>Vòng này</button>
            <button type="button" aria-pressed={sideTab === 'mine'} onClick={() => setSideTab('mine')}>Của tôi</button>
          </div>
          {sideTab === 'round'
            ? <div className="dby-round">
              <dl className="dby-round__facts">
                <div><dt>Người cược</dt><dd>{data.crowd.players}</dd></div>
                {SIDES.map(side => <div key={side}><dt>Bạn · {SIDE_LABEL[side]}</dt><dd>{mine[side] ? formatEmber(mine[side]) : '—'}</dd></div>)}
              </dl>
              {resultShown && <><h3 className="dby-round__title">Thắng vòng này</h3><Winners winners={data.crowd.winners} /></>}
              <button type="button" className="dby-link" onClick={() => setFairRound(round)}>Hash vòng {round.id.slice(-6)} · kiểm chứng</button>
            </div>
            : <MyRounds rows={mineRows} loading={history.isLoading} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Derby Lửa" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt cược</strong><span>Chọn chip rồi bấm vào Nhà, Hòa hoặc Khách trong {Math.round(config.bettingMs / 1000)} giây mở cược. Bấm nhiều lần để tăng cược. Mỗi vòng chỉ chọn một trong hai bên Nhà hoặc Khách, Hòa thì đặt kèm được.</span></li>
        <li><strong>Lật bài</strong><span>Mỗi bên nhận một lá. Lá cao hơn thắng, 2 thấp nhất và A cao nhất, không tính chất. Hai lá bằng điểm là Hòa.</span></li>
        <li><strong>Trả thưởng</strong><span>Nhà, Khách trả 1 ăn 1. Hòa trả 1 ăn 11. Khi ra Hòa, cược Nhà hoặc Khách được hoàn một nửa.</span></li>
      </ol>
      <p className="dby-dialog__note">Lá bài rút ngẫu nhiên trên máy chủ. Hash của seed được công bố trước mỗi vòng, seed được mở khi lật bài để bạn tự kiểm chứng (bấm vào một hạt ở Bảng cầu).</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <FairnessDialog round={fairRound} onClose={() => setFairRound(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

