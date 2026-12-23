import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { SicboAudio } from './sicboAudio';
import {
  LADDER_ROWS, addStakes, compact, diceTotal, formatEmber, payoutFor, placedStakes, revealLevel, sameStrikes, sicboFrame, signedEmber, since, spotName, total,
  verdict, verifyRound, winOdds, type SicboSnapshot,
} from './sicboLogic';
import { BetBoard, BoltIcon, DiceCover, DicePlate, DieGlyph, SicboMineList, SicboRoad, SicboStats, SpotCell, StrikeStrip, type CoverState } from './SicboParts';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { Dice, SicboRound, SicboSpot, SicboStakes, SicboState } from './sicboTypes';
import './cards.css';
import './derby.css';
import './sicbo.css';

const sicboKey = ['friends', 'cards', 'sicbo'] as const;
const historyKey = [...sicboKey, 'history'] as const;
const CHIP_KEY = 'lw.sicbo.chip';
const LAST_CALL_MS = 250;
/** The dice on the plate before any round has been played. */
const RESTING: Dice = [1, 2, 3];

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

async function timed<T extends SicboState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** Keep whichever copy of the round shows more: a poll sent before a mark must not cover the lightning or the dice again. */
function keepNewer(current: SicboSnapshot | undefined, next: SicboSnapshot): SicboSnapshot {
  if (!current || current.round.id !== next.round.id || revealLevel(next.round) >= revealLevel(current.round)) return next;
  return { ...next, round: current.round };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

export function SicboPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: sicboKey,
    queryFn: async ({ signal }) => keepNewer(queryClient.getQueryData<SicboSnapshot>(sicboKey), await timed(() => cardsApi.sicboState(signal))),
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.sicboHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [pending, setPending] = useState<{ roundId: string; stakes: SicboStakes } | null>(null);
  const [sideTab, setSideTab] = useState<'round' | 'mine'>('round');
  /** The round whose bowl this player has lifted off themselves (before it opens by itself). */
  const [openedRound, setOpenedRound] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<SicboAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: SicboStakes } | null>(null);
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

  useEffect(() => {
    const timer = window.setInterval(() => setClientNow(Date.now()), 100);
    return () => window.clearInterval(timer);
  }, []);

  // ---- sound --------------------------------------------------------------------------------------------------
  useEffect(() => {
    const audio = new SicboAudio();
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

  // ---- marks: the lightning, the dice, the result ----------------------------------------------------------------
  const watchRoundId = round && !round.fairness.serverSeed ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const { round: fresh } = await cardsApi.sicboWatch(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        await queryClient.cancelQueries({ queryKey: sicboKey, exact: true });
        queryClient.setQueryData<SicboSnapshot>(sicboKey, current => current && current.round.id === fresh.id && revealLevel(fresh) > revealLevel(current.round)
          ? { ...current, round: fresh }
          : current);
        // Settled slips and the balance come with the state.
        if (fresh.fairness.serverSeed) void refetchState();
        else retry = window.setTimeout(() => void watch(), Date.now() - sentAt < 500 ? 800 : 0);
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

  const timing = data?.config.timing;
  const frame = round ? sicboFrame(round, clockOffset, clientNow) : null;
  const roundId = round?.id ?? null;
  // The result is out for this player once their bowl is off: lifted by hand under the bowl, or opened by itself.
  const liftedByHand = Boolean(frame && roundId && openedRound === roundId && frame.stage === 'covered');
  const resultShown = Boolean(frame?.resultShown || liftedByHand);
  useEffect(() => {
    if (!roundId || !resultShown) return;
    // A moment after the result, so the server's clock has passed it too.
    const timer = window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: historyKey }), 400);
    return () => window.clearTimeout(timer);
  }, [roundId, resultShown, queryClient]);

  const myBets = useMemo(() => data?.bets.filter(bet => bet.status !== 'cancelled') ?? [], [data?.bets]);
  const myStake = myBets.reduce((sum, bet) => sum + bet.amount, 0);
  const strikes = round?.strikes ?? null;
  const serverPaid = myBets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
  // What the dice pay this player, by the rules: shown the moment the bowl comes off, even before the settled slips arrive.
  const myPaid = useMemo(() => (round?.dice ? payoutFor(placedStakes(myBets), round.dice, strikes ?? []) : 0), [round?.dice, myBets, strikes]);
  const myNet = myPaid - myStake;
  // Bolts fall one after another through the lightning stage; a spot shows its new odds once its bolt has landed.
  const strikeGap = strikes?.length && timing ? Math.min(550, (timing.lightning - 700) / strikes.length) : 0;
  const strikesShown = !frame || !strikes || !round ? 0
    : frame.stage === 'lightning' ? Math.min(strikes.length, Math.floor(Math.max(0, since(frame, round.revealAt) - 150) / strikeGap) + 1)
    : frame.stage === 'betting' || frame.stage === 'locked' ? 0 : strikes.length;

  // Sound cues, each once per round.
  const stage = frame?.stage ?? null;
  const tickSecond = frame && frame.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : 0;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    if (cue.roundId !== roundId) Object.assign(cue, { roundId, stage: null, tick: 0, bolts: strikesShown, result: resultShown });
    if (soundReady) {
      if (stage === 'betting' && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'locked' && cue.stage === 'betting') audio.lock();
      if (strikesShown > Number(cue.bolts ?? 0)) audio.thunder();
      if (stage === 'rolling' && cue.stage === 'lightning' && timing) { audio.lid(); window.setTimeout(() => audio.rattle((timing.shake - 500) / 1000), 300); }
      if (stage === 'covered' && cue.stage === 'rolling') audio.lid();
      if (resultShown && !cue.result) {
        audio.lift();
        audio.reveal(Boolean(round?.dice && round.dice[0] === round.dice[1] && round.dice[1] === round.dice[2]));
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 350);
      }
    }
    Object.assign(cue, { stage, tick: tickSecond, bolts: strikesShown, result: resultShown });
  }, [roundId, stage, tickSecond, strikesShown, resultShown, soundReady, timing, round?.dice, myStake, myNet]);

  // ---- the table's hands: chips dragged onto spots, stacks moved between spots, the last step taken back ----------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(spot: SicboSpot, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<SicboState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: sicboKey, exact: true });
    queryClient.setQueryData<SicboSnapshot>(sicboKey, cached => keepNewer(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (spot, value) => stakeRef.current(spot as SicboSpot, value),
    withdraw: betId => applyState(() => cardsApi.sicboWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.sicboMove(operationId, roundId ?? '', change)),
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
          const current = queryClient.getQueryData<SicboSnapshot>(sicboKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Vòng đã đổi, cược chưa được gửi.'); break; }
          try {
            const next = await timed(() => cardsApi.sicboBet(operation(current.revision), batch.roundId, compact(batch.stakes)));
            queryClient.setQueryData<SicboSnapshot>(sicboKey, cached => keepNewer(cached, next));
            recordBet(next.bet.id);
            audioRef.current?.placed();
            break;
          } catch (error) {
            if (!retried && error instanceof ApiRequestError && error.code === 'CONFLICT') { retried = true; await refetchState(); continue; }
            toast.error(error instanceof ApiRequestError ? error.message : 'Không đặt được cược.');
            void refetchState();
            break;
          }
        }
        setPending(previous => {
          if (!previous || previous.roundId !== batch.roundId) return previous;
          const left: SicboStakes = {};
          for (const [spot, value] of Object.entries(previous.stakes)) {
            const rest = (value ?? 0) - (batch.stakes[spot] ?? 0);
            if (rest > 0) left[spot] = rest;
          }
          return total(left) > 0 ? { roundId: previous.roundId, stakes: left } : null;
        });
      }
    } finally {
      sendingRef.current = false;
    }
  }, [queryClient, refetchState, toast, recordBet]);

  if (query.isError && !data) {
    return <Page title="Sicbo Ember" back="/friends/cards/casino" bell={false} className="derby-page sicbo-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Sicbo Ember. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame || !timing) {
    return <Page title="Sicbo Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page sicbo-page"><Skeleton height={360} count={2} /></Page>;
  }

  const config = data.config;
  const chip = config.chips.includes(chipChoice) ? chipChoice : config.chips[Math.min(1, config.chips.length - 1)] ?? config.minBet;
  const placed = placedStakes(data.bets);
  // On the spots: a stack being moved shows on its new spot at once (betTable.tsx).
  const shownPlaced = table.view(placed);
  const queued = pending && pending.roundId === round.id ? pending.stakes : {};
  const mine = addStakes(placed, queued);
  const betting = frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS;
  // The server pays when the dice are known; the balance shows it only once the bowl is off (and the rules' sum until the
  // settled slips arrive).
  const shownEmber = data.ember - total(queued) + (resultShown ? myPaid - serverPaid : -serverPaid);
  const spendable = data.ember - total(queued);
  const dice = round.dice;
  const road = (history.data?.rounds ?? []).filter(row => row.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(row => row.roundId !== round.id || resultShown);
  const shownStrikes = strikes?.slice(0, strikesShown) ?? [];
  const strikeOf = (spot: SicboSpot) => shownStrikes.find(strike => strike.spot === spot) ?? null;

  function canAdd(add: SicboStakes): string | null {
    if (!betting) return 'Đã khóa cược';
    if (total(add) > spendable) return 'Không đủ Ember';
    return null;
  }
  function stake(add: SicboStakes) {
    if (!round || canAdd(add)) return;
    audioRef.current?.unlock();
    audioRef.current?.chip();
    const baseStakes = queueRef.current && queueRef.current.roundId === round.id ? queueRef.current.stakes : {};
    queueRef.current = { roundId: round.id, stakes: addStakes(baseStakes, add) };
    setPending(previous => ({ roundId: round.id, stakes: addStakes(previous && previous.roundId === round.id ? previous.stakes : {}, add) }));
    void flush();
  }
  stakeRef.current = (spot, value) => stake({ [spot]: value });
  function chooseChip(value: number) {
    setChipChoice(value);
    try { localStorage.setItem(CHIP_KEY, String(value)); } catch { /* ignore */ }
    audioRef.current?.chip();
  }
  const one = (spot: SicboSpot): SicboStakes => ({ [spot]: chip });
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có cược vòng trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có cược để gấp đôi';
  const chipBlock = !betting ? 'Đã khóa cược' : chip > spendable ? 'Không đủ Ember' : null;

  // The plate: last round's dice while betting; the bowl comes down for the shaking, then waits to be lifted.
  const coverState: CoverState = frame.stage === 'rolling' ? 'shaking'
    : frame.stage === 'covered' ? (liftedByHand ? 'open' : 'closed')
    : frame.stage === 'result' || frame.stage === 'next' ? 'open' : 'up';
  const showsThisRound = Boolean(dice && (frame.stage === 'covered' || resultShown));
  const plateDice = showsThisRound && dice ? dice : road[0]?.dice ?? RESTING;
  const throwKey = showsThisRound ? round.id : road[0]?.id ?? 'resting';
  const secondsToOpen = frame.stage === 'covered' && !liftedByHand ? Math.max(1, Math.ceil(frame.msToOpen / 1000)) : null;
  const shownStage = liftedByHand ? 'result' : frame.stage;
  const winning = resultShown && dice ? new Set(Object.keys(mine).filter(spot => (mine[spot] ?? 0) > 0 && winOdds(spot, dice, strikes ?? []) > 0)) : new Set<string>();

  const stageLabel = frame.stage === 'locked' ? 'Hết giờ cược'
    : frame.stage === 'lightning' ? 'Sét đánh!'
    : frame.stage === 'rolling' ? 'Đang lắc…'
    : secondsToOpen !== null ? `Tự mở sau ${secondsToOpen} giây`
    : frame.stage === 'next' ? 'Vòng mới sắp mở…' : '';
  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng cược.` : 'Chọn chip rồi bấm vào ô trên bàn. Đặt được nhiều ô cùng lúc.'
    : secondsToOpen !== null ? `Kéo bát ra để tự xem xúc xắc. Bát tự mở sau ${secondsToOpen} giây.`
    : resultShown && dice ? `Ra ${dice.join(' - ')}, tổng ${diceTotal(dice)} ${verdict(dice)}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : stageLabel || '…';

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Sicbo Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page sicbo-page" actions={headerActions}>
    <div className="dby sb">
      <div className="dby__main">
        <section className="sb-stage" data-stage={shownStage} aria-label="Đĩa xúc xắc">
          <span className="dby-pitch__timer" aria-hidden="true"><span style={{ transform: `scaleX(${liftedByHand ? 0 : frame.left})` }}
            data-hurry={(frame.stage === 'betting' && frame.msToLock <= 3_000) || (secondsToOpen !== null && frame.msToOpen <= 3_000) || undefined} /></span>
          {frame.stage === 'lightning' && <span key={strikesShown} className="sb-flash" aria-hidden="true" />}
          <div className="sb-stage__status" aria-live="polite">
              {frame.stage === 'betting' && <div className="sb-count">
                <strong data-hurry={frame.msToLock <= 3_000 || undefined}>{(frame.msToLock / 1000).toFixed(1)}</strong>
                <span>{data.crowd.players > 0 ? `${data.crowd.players} người cược` : 'giây đặt cược'}</span>
              </div>}
              {stageLabel && frame.stage !== 'betting' && <span className="sb-status">{stageLabel}</span>}
              {dice && resultShown && <div className="sb-total" data-verdict={verdict(dice) === 'Tài' ? 'big' : verdict(dice) === 'Xỉu' ? 'small' : 'triple'}>
                <strong>{diceTotal(dice)}</strong><span>{verdict(dice)}</span>
                {resultShown && myStake > 0 && <em data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</em>}
              </div>}
          </div>
          <DicePlate dice={plateDice} throwKey={throwKey} shaking={coverState === 'shaking'} cover={<DiceCover state={coverState} secondsLeft={secondsToOpen}
            onOpen={() => { audioRef.current?.unlock(); setOpenedRound(round.id); }} onGrab={() => audioRef.current?.slide()} onNudge={() => audioRef.current?.lid(true)} />} />
          <StrikeStrip strikes={strikes ?? []} shown={strikesShown} />
        </section>

        <section className="dby-table sb-table" aria-label="Bàn cược">
          <BetBoard cell={spot => <SpotCell key={spot} spot={spot} placed={shownPlaced[spot] ?? 0} pending={queued[spot] ?? 0} chip={chip} disabled={Boolean(chipBlock)}
            note={frame.stage === 'betting' ? chipBlock : null} strike={strikeOf(spot)} strikeOrder={strikes?.findIndex(item => item.spot === spot) ?? -1}
            outcome={resultShown && dice ? (winOdds(spot, dice, strikes ?? []) > 0 ? 'win' : 'lose') : null} onBet={() => { if (table.clickAllowed(spot)) stake(one(spot)); }}
            dropOver={table.drag?.over === spot} onStackDown={betting && placed[spot] ? table.beginStack(spot, placed[spot]!) : undefined} />} />
          <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} onChipDown={betting ? table.beginChip : undefined} />
            <div className="dby-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={!table.canUndo} onClick={() => void table.undo()} title="Rút lại lần đặt hoặc lần chuyển chip gần nhất"><UndoIcon />Hoàn tác</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock)} title={repeatBlock ?? undefined} onClick={() => repeat && stake(repeat)}><Icon name="refresh" size={16} />Đặt lại</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(doubleBlock)} title={doubleBlock ?? undefined} onClick={() => stake(placed)}>×2 Gấp đôi</button>
            </div>
          </div>
          <p className="dby-hint" role="status">{hint}</p>
          {winning.size > 0 && <p className="sb-wins">Ô thắng của bạn: {[...winning].map(spotName).join(', ')}</p>}
        </section>
      </div>

      <aside className="dby-side" aria-label="Lịch sử">
        <section className="dby-panel" aria-labelledby="sb-road-title">
          <header className="dby-panel__head"><h2 id="sb-road-title">Kết quả gần đây</h2><span>{road.length} vòng</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <><SicboRoad rows={road} onPick={setFairId} /><SicboStats rows={road} /></>}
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
                <div><dt>Bạn đã đặt</dt><dd>{total(mine) ? formatEmber(total(mine)) : '—'}</dd></div>
              </dl>
              {resultShown && <><h3 className="dby-round__title">Thắng vòng này</h3><Winners winners={data.crowd.winners} /></>}
              <button type="button" className="dby-link" onClick={() => setFairId(round.id)}>Hash vòng {round.id.slice(-6)} · kiểm chứng</button>
            </div>
            : <SicboMineList rows={mineRows} loading={history.isLoading} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Sicbo Ember" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt cược</strong><span>Trong {Math.round(config.bettingMs / 1000)} giây, chọn chip rồi bấm vào các ô. Đặt được nhiều ô cùng lúc, không giới hạn mức cược.</span></li>
        <li><strong>Sét đánh</strong><span>Hết giờ cược, sét đánh xuống 2 đến 5 ô ngẫu nhiên và nâng tỉ lệ trả của ô đó trong vòng này. Xỉu, Tài, Lẻ, Chẵn không bị sét.</span></li>
        <li><strong>Lắc và mở bát</strong><span>Bát úp xuống đĩa, xúc xắc được lắc bên dưới. Lắc xong, bạn tự kéo bát ra (bằng ngón tay hoặc chuột) để xem; sau {Math.round(config.peekMs / 1000)} giây bát tự mở. Xỉu là tổng 4–10, Tài là 11–17; ra bộ ba (bão) thì Xỉu, Tài, Lẻ, Chẵn đều thua.</span></li>
        <li><strong>Các ô khác</strong><span>Tổng: đúng tổng ba viên. Số đơn: trả 1, 2 hoặc 3 ăn 1 theo số viên ra số đó. Đôi: ít nhất hai viên giống số. Bộ ba: cả ba viên. Cặp: có cả hai số.</span></li>
      </ol>
      <table className="sb-ladder">
        <thead><tr><th>Ô</th><th>Gốc</th><th>Khi trúng sét</th></tr></thead>
        <tbody>{LADDER_ROWS.map(row => <tr key={row.name}><td>{row.name}</td><td>{row.base}:1</td><td>{row.ladder}</td></tr>)}</tbody>
      </table>
      <p className="dby-dialog__note">Không có trần trả. Mọi kết quả rút ngẫu nhiên trên máy chủ từ seed của vòng; hash của seed công bố trước khi mở cược, seed mở khi có kết quả.</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <SicboFairness roundId={fairId} onClose={() => setFairId(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

/** A finished round's seed, hash, dice and lightning, recomputed in the browser. */
function SicboFairness({ roundId, onClose }: { roundId: string | null; onClose: () => void }) {
  const [round, setRound] = useState<SicboRound | null>(null);
  const [check, setCheck] = useState<null | { commitOk: boolean; diceOk: boolean; strikesOk: boolean } | 'unsupported'>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.sicboRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed || !loaded.dice || !loaded.strikes) return;
      const result = await verifyRound(loaded);
      if (cancelled) return;
      if (!result) { setCheck('unsupported'); return; }
      setCheck({ commitOk: result.commitOk, diceOk: result.dice.join() === loaded.dice.join(), strikesOk: sameStrikes(result.strikes, loaded.strikes) });
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng vòng #${roundId.slice(-6)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {round.dice && <div className="sb-fair__result">
        <span className="sb-fair__dice">{round.dice.map((value, index) => <DieGlyph key={index} value={value} size={34} />)}</span>
        <strong>Tổng {diceTotal(round.dice)} · {verdict(round.dice)}</strong>
      </div>}
      {round.strikes && <ul className="sb-fair__strikes">{round.strikes.map(strike => <li key={strike.spot}><BoltIcon size={13} />{spotName(strike.spot)} <b>{strike.odds3 ? `${strike.odds}/${strike.odds3}` : strike.odds}:1</b></li>)}</ul>}
      <dl className="dby-facts">
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước vòng)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi có kết quả)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi vòng có kết quả.</span>}</dd></div>
      </dl>
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && check !== 'unsupported' && <ul className="sb-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.diceOk, 'Tính lại ra đúng ba viên xúc xắc')}
        {line(check.strikesOk, 'Tính lại ra đúng các ô trúng sét')}
      </ul>}
      <p className="dby-dialog__note">Mỗi lần rút là HMAC-SHA256 với khóa là server seed và thông điệp “mã vòng:nhãn:lần”, lấy 32 bit đầu. Xúc xắc dùng nhãn “die” (ba lần), sét dùng “bolts” (số ô), “bolt-spot” (ô nào) và “bolt-level” (mức nâng).</p>
    </>}
  </Dialog>;
}
