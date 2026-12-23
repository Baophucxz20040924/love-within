import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { StockAudio } from './stockAudio';
import {
  DISPLAY_LAG_MS, SIDES, SIDE_LABEL, TIER_LABEL, addStakes, changePct, compact, formatEmber, formatPct, formatPrice, payoutFor, placedStakes, priceAt,
  revealLevel, sidePayout, signedEmber, stockFrame, toneOf, total, verifySession, type StockSnapshot,
} from './stockLogic';
import { PriceChart, SideSpot, SparkIcon, StockMineList, StockRoad, StockStats, TierBadge } from './StockParts';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { StockRound, StockSide, StockStakes, StockState } from './stockTypes';
import './cards.css';
import './derby.css';
import './sicbo.css';
import './stock.css';

const stockKey = ['friends', 'cards', 'stock'] as const;
const historyKey = [...stockKey, 'history'] as const;
const CHIP_KEY = 'lw.stock.chip';
const CANDLE_KEY = 'lw.stock.candles';
const LAST_CALL_MS = 250;

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

async function timed<T extends StockState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** Keep whichever copy of the round shows more: a poll sent earlier must not take points off the chart. */
function keepNewer(current: StockSnapshot | undefined, next: StockSnapshot): StockSnapshot {
  if (!current || current.round.id !== next.round.id || revealLevel(next.round) >= revealLevel(current.round)) return next;
  return { ...next, round: current.round };
}

function readStored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function StockPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: stockKey,
    queryFn: async ({ signal }) => keepNewer(queryClient.getQueryData<StockSnapshot>(stockKey), await timed(() => cardsApi.stockState(signal))),
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.stockHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(() => Number(readStored(CHIP_KEY)) || 0);
  const [candles, setCandles] = useState(() => readStored(CANDLE_KEY) === '1');
  const [pending, setPending] = useState<{ roundId: string; stakes: StockStakes } | null>(null);
  const [sideTab, setSideTab] = useState<'round' | 'mine'>('round');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<StockAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: StockStakes } | null>(null);
  const sendingRef = useRef(false);
  const cues = useRef<Record<string, string | number | boolean | null>>({});

  const data = query.data;
  const round = data?.round;
  const sample = data?.clockOffset;
  const clockOffset = useMemo(() => {
    if (sample === undefined) return offsetRef.current ?? 0;
    const previous = offsetRef.current;
    const next = previous === null || Math.abs(sample - previous) > 750 ? sample : previous + (sample - previous) * 0.25;
    offsetRef.current = next;
    return next;
  }, [sample]);

  // The chart moves every animation frame while the session runs, otherwise ten times a second.
  const trading = Boolean(round && round.points.length > 0 && round.close === null);
  useEffect(() => {
    if (trading) {
      let frame = 0;
      const step = () => { setClientNow(Date.now()); frame = window.requestAnimationFrame(step); };
      frame = window.requestAnimationFrame(step);
      return () => window.cancelAnimationFrame(frame);
    }
    const timer = window.setInterval(() => setClientNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, [trading]);

  // ---- sound --------------------------------------------------------------------------------------------------
  useEffect(() => {
    const audio = new StockAudio();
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

  // ---- the session, point by point ---------------------------------------------------------------------------------
  const watchRoundId = round && !round.fairness.serverSeed ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const { round: fresh } = await cardsApi.stockWatch(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        await queryClient.cancelQueries({ queryKey: stockKey, exact: true });
        queryClient.setQueryData<StockSnapshot>(stockKey, current => current && current.round.id === fresh.id && revealLevel(fresh) > revealLevel(current.round)
          ? { ...current, round: fresh }
          : current);
        // Settled slips and the balance come with the state.
        if (fresh.fairness.serverSeed) void refetchState();
        else retry = window.setTimeout(() => void watch(), Date.now() - sentAt < 150 ? 400 : 0);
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

  const endsAt = round?.endsAt;
  useEffect(() => {
    if (!endsAt) return;
    const delay = Date.parse(endsAt) - clockOffset - Date.now() + 80;
    if (delay < 0 || delay > 180_000) return;
    const timer = window.setTimeout(() => void refetchState(), delay);
    return () => window.clearTimeout(timer);
  }, [endsAt, clockOffset, refetchState]);

  const frame = round ? stockFrame(round, clockOffset, clientNow) : null;
  const roundId = round?.id ?? null;
  const resultShown = Boolean(frame?.resultShown);
  useEffect(() => {
    if (!roundId || !resultShown) return;
    const timer = window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: historyKey }), 400);
    return () => window.clearTimeout(timer);
  }, [roundId, resultShown, queryClient]);

  const myBets = useMemo(() => data?.bets.filter(bet => bet.status !== 'cancelled') ?? [], [data?.bets]);
  const myStake = myBets.reduce((sum, bet) => sum + bet.amount, 0);
  const placedNow = useMemo(() => placedStakes(myBets), [myBets]);
  const open = round?.open ?? 100_000;
  const close = round?.close ?? null;
  const serverPaid = myBets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
  // What the close pays this player by the formula: shown when the chart reaches it, before the settled slips arrive.
  const myPaid = close !== null ? myBets.reduce((sum, bet) => sum + payoutFor(bet.stakes, close, open), 0) : 0;
  const myNet = myPaid - myStake;
  const headPrice = round && frame && round.points.length ? (frame.stage === 'result' || frame.stage === 'next') && close !== null ? close : priceAt(round.points, frame.at) : open;
  const newsShown = round?.news && frame && frame.stage !== 'bell' && round.news.step <= frame.at ? round.news : null;

  // Sound cues, each once per round.
  const stage = frame?.stage ?? null;
  const tickSecond = frame?.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : frame?.stage === 'trading' ? Math.ceil(frame.msToClose / 1000) : 0;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    if (cue.roundId !== roundId) Object.assign(cue, { roundId, stage: null, tick: 0, news: Boolean(newsShown), result: resultShown });
    if (soundReady) {
      if ((stage === 'betting' || stage === 'trading') && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'bell' && cue.stage === 'betting') audio.lock();
      if (stage === 'trading' && cue.stage === 'bell') audio.bell();
      if (newsShown && !cue.news) audio.news(newsShown.pct > 0);
      if (resultShown && !cue.result) {
        audio.bell(true);
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 500);
      }
    }
    Object.assign(cue, { stage, tick: tickSecond, news: Boolean(newsShown), result: resultShown });
  }, [roundId, stage, tickSecond, newsShown, resultShown, soundReady, myStake, myNet]);

  // ---- the table's hands: chips dragged onto a side, a stack moved to the other side, the last step taken back ------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(side: StockSide, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<StockState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: stockKey, exact: true });
    queryClient.setQueryData<StockSnapshot>(stockKey, cached => keepNewer(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (side, value) => stakeRef.current(side as StockSide, value),
    withdraw: betId => applyState(() => cardsApi.stockWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.stockMove(operationId, roundId ?? '', change)),
    onError: error => { toast.error(error instanceof ApiRequestError ? error.message : 'Không thực hiện được, hãy thử lại.'); void refetchState(); },
    onSound: kind => (kind === 'drop' ? audioRef.current?.placed() : audioRef.current?.chip()),
  });
  const recordBet = table.recordBet;

  // ---- slips -----------------------------------------------------------------------------------------------------
  const flush = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    try {
      while (queueRef.current) {
        const batch = queueRef.current;
        queueRef.current = null;
        let retried = false;
        for (;;) {
          const current = queryClient.getQueryData<StockSnapshot>(stockKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Phiên đã đổi, lệnh chưa được gửi.'); break; }
          try {
            const next = await timed(() => cardsApi.stockBet(operation(current.revision), batch.roundId, compact(batch.stakes)));
            queryClient.setQueryData<StockSnapshot>(stockKey, cached => keepNewer(cached, next));
            recordBet(next.bet.id);
            audioRef.current?.placed();
            break;
          } catch (error) {
            if (!retried && error instanceof ApiRequestError && error.code === 'CONFLICT') { retried = true; await refetchState(); continue; }
            toast.error(error instanceof ApiRequestError ? error.message : 'Không đặt được lệnh.');
            void refetchState();
            break;
          }
        }
        setPending(previous => {
          if (!previous || previous.roundId !== batch.roundId) return previous;
          const left: StockStakes = {};
          for (const side of SIDES) {
            const rest = (previous.stakes[side] ?? 0) - (batch.stakes[side] ?? 0);
            if (rest > 0) left[side] = rest;
          }
          return total(left) > 0 ? { roundId: previous.roundId, stakes: left } : null;
        });
      }
    } finally {
      sendingRef.current = false;
    }
  }, [queryClient, refetchState, toast, recordBet]);

  if (query.isError && !data) {
    return <Page title="Sàn Ember" back="/friends/cards/casino" bell={false} className="derby-page stock-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Sàn Ember. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame) {
    return <Page title="Sàn Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page stock-page"><Skeleton height={360} count={2} /></Page>;
  }

  const config = data.config;
  const chip = config.chips.includes(chipChoice) ? chipChoice : config.chips[Math.min(1, config.chips.length - 1)] ?? config.minBet;
  const placed = placedNow;
  // On the spots: a stack being moved shows on its new spot at once (betTable.tsx).
  const shownPlaced = table.view(placed);
  const queued = pending && pending.roundId === round.id ? pending.stakes : {};
  const mine = addStakes(placed, queued);
  const betting = frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS;
  // The server pays at the close; the balance shows it once the chart has got there.
  const shownEmber = data.ember - total(queued) + (resultShown ? myPaid - serverPaid : -serverPaid);
  const spendable = data.ember - total(queued);
  const sessions = (history.data?.rounds ?? []).filter(row => row.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(row => row.roundId !== round.id || resultShown);
  const live = frame.stage === 'trading' || frame.stage === 'result' || frame.stage === 'next';
  const pct = changePct(headPrice, open);
  const tone = toneOf(headPrice, open);

  function canAdd(add: StockStakes): string | null {
    if (!betting) return 'Đã khóa lệnh';
    if (total(add) > spendable) return 'Không đủ Ember';
    return null;
  }
  function stake(add: StockStakes) {
    if (!round || canAdd(add)) return;
    audioRef.current?.unlock();
    audioRef.current?.chip();
    const baseStakes = queueRef.current && queueRef.current.roundId === round.id ? queueRef.current.stakes : {};
    queueRef.current = { roundId: round.id, stakes: addStakes(baseStakes, add) };
    setPending(previous => ({ roundId: round.id, stakes: addStakes(previous && previous.roundId === round.id ? previous.stakes : {}, add) }));
    void flush();
  }
  stakeRef.current = (side, value) => stake({ [side]: value });
  function chooseChip(value: number) {
    setChipChoice(value);
    try { localStorage.setItem(CHIP_KEY, String(value)); } catch { /* ignore */ }
    audioRef.current?.chip();
  }
  function toggleCandles() {
    setCandles(previous => {
      try { localStorage.setItem(CANDLE_KEY, previous ? '0' : '1'); } catch { /* ignore */ }
      return !previous;
    });
  }
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có lệnh phiên trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có lệnh để gấp đôi';
  const chipBlock = !betting ? 'Đã khóa lệnh' : chip > spendable ? 'Không đủ Ember' : null;

  const outcomeOf = (side: StockSide) => {
    if (!resultShown || close === null || !(mine[side] ?? 0)) return null;
    const paid = sidePayout(side, mine[side] ?? 0, close, open);
    return paid > (mine[side] ?? 0) ? 'win' as const : paid < (mine[side] ?? 0) ? 'lose' as const : 'even' as const;
  };
  const valueOf = (side: StockSide) => (live && (placed[side] ?? 0) > 0 ? sidePayout(side, placed[side] ?? 0, resultShown && close !== null ? close : headPrice, open) : null);
  const myValue = live && myStake > 0 ? payoutFor(placed, resultShown && close !== null ? close : headPrice, open) : null;

  const stageLabel = frame.stage === 'bell' ? 'Chuông mở phiên…'
    : frame.stage === 'trading' ? `Đóng cửa sau ${Math.max(1, Math.ceil(frame.msToClose / 1000))} giây`
    : frame.stage === 'result' ? 'Đóng cửa'
    : frame.stage === 'next' ? 'Phiên mới sắp mở…' : '';
  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng lệnh.` : 'Chọn chip rồi bấm Lên hoặc Xuống. Lãi lỗ theo đúng % giá thay đổi.'
    : frame.stage === 'bell' ? 'Hết giờ đặt lệnh. Phiên giao dịch sắp mở.'
    : frame.stage === 'trading' ? myValue !== null ? `Lệnh của bạn lúc này đáng ${formatEmber(myValue)} Ember (${signedEmber(myValue - myStake)}).` : 'Phiên đang chạy, xem giá tới phút cuối.'
    : resultShown && close !== null ? `Đóng cửa ${formatPrice(close)}, ${formatPct(changePct(close, open))}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : '…';
  const lastSession = sessions[0] ?? null;

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Sàn Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page stock-page" actions={headerActions}>
    <div className="dby sk">
      <div className="dby__main">
        <section className="sk-stage" data-stage={frame.stage} data-tone={live ? tone : undefined} aria-label="Biểu đồ giá">
          <span className="dby-pitch__timer" aria-hidden="true"><span style={{ transform: `scaleX(${frame.stage === 'betting' || frame.stage === 'trading' ? frame.left : 0})` }}
            data-hurry={(frame.stage === 'betting' && frame.msToLock <= 3_000) || (frame.stage === 'trading' && frame.msToClose <= 3_000) || undefined} /></span>
          <header className="sk-stage__head">
            <div className="sk-ticker">
              <span className="sk-ticker__name"><i aria-hidden="true" />EMBR</span>
              <strong className="sk-ticker__price" data-tone={live ? tone : undefined}>{formatPrice(live ? headPrice : open)}</strong>
              <span className="sk-ticker__pct" data-tone={live ? tone : undefined}>{live ? formatPct(pct) : 'Giá mở 1.000,00'}</span>
            </div>
            <div className="sk-stage__status" aria-live="polite">
              {frame.stage === 'betting' && <div className="sb-count">
                <strong data-hurry={frame.msToLock <= 3_000 || undefined}>{(frame.msToLock / 1000).toFixed(1)}</strong>
                <span>{data.crowd.players > 0 ? `${data.crowd.players} người đặt lệnh` : 'giây đặt lệnh'}</span>
              </div>}
              {stageLabel && <span className="sb-status">{stageLabel}</span>}
              {round.tier && live && <TierBadge tier={round.tier} />}
            </div>
          </header>
          <PriceChart points={live ? round.points : []} at={frame.at} steps={round.steps} open={open} news={round.news} candles={candles}
            ghost={live ? null : lastSession?.spark.length ? expandSpark(lastSession.spark, round.steps) : null} closed={resultShown} />
          {!live && <p className="sk-stage__idle">{frame.stage === 'bell' ? 'Reng! Phiên giao dịch sắp mở.' : lastSession ? `Phiên trước đóng cửa ${formatPct(changePct(lastSession.close, lastSession.open))}` : 'Phiên đầu tiên sắp mở.'}</p>}
          {newsShown && frame.stage === 'trading' && <p key={newsShown.step} className="sk-news" data-tone={newsShown.pct > 0 ? 'up' : 'down'} role="status">
            <SparkIcon size={14} />Tin nóng: giá {newsShown.pct > 0 ? 'vọt' : 'sụt'} {Math.abs(newsShown.pct)}%!
          </p>}
          {resultShown && close !== null && <div className="sk-close" data-tone={toneOf(close, open)}>
            <span>Đóng cửa</span><strong>{formatPct(changePct(close, open))}</strong>
            {myStake > 0 && <em data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</em>}
          </div>}
          <button type="button" className="sk-view" aria-pressed={candles} onClick={toggleCandles} title="Đổi giữa đường giá và nến">
            {candles ? 'Đường' : 'Nến'}
          </button>
        </section>

        <section className="dby-table sk-table" aria-label="Đặt lệnh">
          <div className="sk-spots">
            {SIDES.map(side => <SideSpot key={side} side={side} placed={shownPlaced[side] ?? 0} pending={queued[side] ?? 0} chip={chip} disabled={Boolean(chipBlock)}
              note={frame.stage === 'betting' ? chipBlock : null} value={valueOf(side)} outcome={outcomeOf(side)}
              onBet={() => { if (table.clickAllowed(side)) stake({ [side]: chip }); }}
              dropOver={table.drag?.over === side} onStackDown={betting && placed[side] ? table.beginStack(side, placed[side]!) : undefined} />)}
          </div>
          <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} onChipDown={betting ? table.beginChip : undefined} />
            <div className="dby-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={!table.canUndo} onClick={() => void table.undo()} title="Rút lại lệnh hoặc lần chuyển chip gần nhất"><UndoIcon />Hoàn tác</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock)} title={repeatBlock ?? undefined} onClick={() => repeat && stake(repeat)}><Icon name="refresh" size={16} />Đặt lại</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(doubleBlock)} title={doubleBlock ?? undefined} onClick={() => stake(placed)}>×2 Gấp đôi</button>
            </div>
          </div>
          <p className="dby-hint" role="status">{hint}</p>
        </section>
      </div>

      <aside className="dby-side" aria-label="Lịch sử">
        <section className="dby-panel" aria-labelledby="sk-road-title">
          <header className="dby-panel__head"><h2 id="sk-road-title">Các phiên gần đây</h2><span>{sessions.length} phiên</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <><StockRoad rows={sessions} onPick={setFairId} /><StockStats rows={sessions} /></>}
        </section>
        <section className="dby-panel">
          <div className="dby-tabs" role="group" aria-label="Phiên này và của tôi">
            <button type="button" aria-pressed={sideTab === 'round'} onClick={() => setSideTab('round')}>Phiên này</button>
            <button type="button" aria-pressed={sideTab === 'mine'} onClick={() => setSideTab('mine')}>Của tôi</button>
          </div>
          {sideTab === 'round'
            ? <div className="dby-round">
              <dl className="dby-round__facts">
                <div><dt>Người đặt lệnh</dt><dd>{data.crowd.players}</dd></div>
                <div><dt>Bạn đã đặt</dt><dd>{total(mine) ? formatEmber(total(mine)) : '—'}</dd></div>
              </dl>
              {resultShown && <><h3 className="dby-round__title">Lãi nhiều nhất phiên này</h3><Winners winners={data.crowd.winners} /></>}
              <button type="button" className="dby-link" onClick={() => setFairId(round.id)}>Hash phiên {round.id.slice(-6)} · kiểm chứng</button>
            </div>
            : <StockMineList rows={mineRows} loading={history.isLoading} open={open} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Sàn Ember" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt lệnh</strong><span>Trong {Math.round(config.bettingMs / 1000)} giây, chọn chip rồi bấm {SIDE_LABEL.up} nếu nghĩ giá sẽ tăng, {SIDE_LABEL.down} nếu nghĩ giá sẽ giảm. Đặt được cả hai bên, không giới hạn mức đặt.</span></li>
        <li><strong>Phiên giao dịch</strong><span>Chuông reo, mã EMBR mở cửa ở giá 1.000,00 và chạy {Math.round(config.sessionMs / 1000)} giây. Mọi người xem cùng một đường giá. Thỉnh thoảng có tin nóng làm giá nhảy mạnh.</span></li>
        <li><strong>Đóng cửa</strong><span>Lệnh {SIDE_LABEL.up} nhận tiền đặt nhân với giá đóng cửa chia giá mở; lệnh {SIDE_LABEL.down} thì ngược lại. Ví dụ giá +18%: {SIDE_LABEL.up} 1.000 nhận 1.180, {SIDE_LABEL.down} 1.000 nhận 820. Mỗi lệnh nhận từ 0 tới 2 lần tiền đặt, làm tròn xuống.</span></li>
        <li><strong>Thị trường</strong><span>Mỗi phiên có một trạng thái: {TIER_LABEL.calm} (giá đổi vài %), {TIER_LABEL.lively} hoặc {TIER_LABEL.storm} (có thể đổi vài chục %). Giá không nghiêng về phía nào.</span></li>
      </ol>
      <p className="dby-dialog__note">Mọi đường giá rút ngẫu nhiên trên máy chủ từ seed của phiên; hash của seed công bố trước khi mở lệnh, seed mở khi đóng cửa. Trong phiên, máy chủ chỉ gửi giá tới thời điểm hiện tại (biểu đồ chạy trễ chưa tới một giây để mượt).</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <StockFairness roundId={fairId} onClose={() => setFairId(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

/** Last session's small chart (every tenth point) stretched back over the axis, to show faded before the open. */
function expandSpark(spark: readonly number[], steps: number): number[] {
  const every = steps / (spark.length - 1);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const low = Math.min(spark.length - 1, Math.floor(index / every));
    const high = Math.min(spark.length - 1, low + 1);
    return spark[low]! + (spark[high]! - spark[low]!) * (index / every - low);
  });
}

/** A finished session's seed, hash, mood, news and whole path, recomputed in the browser. */
function StockFairness({ roundId, onClose }: { roundId: string | null; onClose: () => void }) {
  const [round, setRound] = useState<StockRound | null>(null);
  const [check, setCheck] = useState<null | 'working' | { commitOk: boolean; pathOk: boolean; tierOk: boolean } | 'unsupported'>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.stockRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed || loaded.close === null) return;
      setCheck('working');
      const result = await verifySession(loaded);
      if (cancelled) return;
      if (!result) { setCheck('unsupported'); return; }
      setCheck({
        commitOk: result.commitOk,
        pathOk: result.path.length === loaded.points.length && result.path.every((price, index) => price === loaded.points[index]),
        tierOk: result.tier === loaded.tier && JSON.stringify(result.news) === JSON.stringify(loaded.news),
      });
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng phiên #${roundId.slice(-6)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {round.close !== null && <div className="sk-fair__result" data-tone={toneOf(round.close, round.open)}>
        <PriceChart points={round.points} at={round.steps} steps={round.steps} open={round.open} news={round.news} candles={false} closed />
        <strong>Đóng cửa {formatPrice(round.close)} · {formatPct(changePct(round.close, round.open))}{round.tier ? ` · ${TIER_LABEL[round.tier]}` : ''}</strong>
      </div>}
      <dl className="dby-facts">
        <div><dt>Mã phiên</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước phiên)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi đóng cửa)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi phiên đóng cửa.</span>}</dd></div>
      </dl>
      {check === 'working' && <p className="dby-verify">Đang tính lại {round.steps} điểm giá…</p>}
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && typeof check === 'object' && <ul className="sb-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.tierOk, 'Tính lại ra đúng trạng thái thị trường và tin nóng')}
        {line(check.pathOk, `Tính lại ra đúng cả ${round.steps + 1} điểm giá`)}
      </ul>}
      <p className="dby-dialog__note">Mỗi lần rút là HMAC-SHA256 với khóa là server seed và thông điệp “mã phiên:nhãn:lần”, lấy 32 bit đầu. “vol” chọn trạng thái (40/40/20), “news”, “news-at”, “news-sign”, “news-size” cho tin nóng; mỗi điểm lấy bốn lần “step” u₁…u₄ và nhân giá với 1 + σ·(u₁+u₂+u₃+u₄ − 2)·√3, làm tròn tới 0,01.</p>
      <p className="dby-dialog__note">Biểu đồ chạy trễ {(DISPLAY_LAG_MS / 1000).toLocaleString('vi-VN')} giây so với máy chủ để luôn có sẵn điểm giá kế tiếp.</p>
    </>}
  </Dialog>;
}
