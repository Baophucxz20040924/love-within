import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { TycoonAudio } from './tycoonAudio';
import {
  BONUS_ROLLS, SEGMENT_NAME, SPOTS, SPOT_TONE, addStakes, boardAt, cashOf, compact, formatEmber, isBonus, isNumber, lastStop, multiplierOf, placedStakes, revealLevel,
  signedEmber, since, times, total, tycoonFrame, verifyRound, type TycoonCheck, type TycoonSnapshot,
} from './tycoonLogic';
import { TycoonBoardScene } from './TycoonBoard';
import { ChanceCardView, DiceIcon, TycoonMineList, TycoonRoad, TycoonSpotCell, TycoonSpots, TycoonStats, TycoonStrip, tycoonSegments } from './TycoonParts';
import { ShowWheel } from './ShowWheel';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { BoardSquare, TycoonRound, TycoonSegment, TycoonSpot, TycoonStakes, TycoonState } from './tycoonTypes';
import './cards.css';
import './derby.css';
import './crazy.css';
import './sicbo.css';
import './gameshow.css';
import './tycoon.css';

const tycoonKey = ['friends', 'cards', 'tycoon'] as const;
const historyKey = [...tycoonKey, 'history'] as const;
const CHIP_KEY = 'lw.tycoon.chip';
const LAST_CALL_MS = 250;

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

async function timed<T extends TycoonState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** Keep whichever copy of the round shows more: a poll sent before a mark must not cover a stop, a card or the board. */
function keepNewer(current: TycoonSnapshot | undefined, next: TycoonSnapshot): TycoonSnapshot {
  if (!current || current.round.id !== next.round.id || revealLevel(next.round) >= revealLevel(current.round)) return next;
  return { ...next, round: current.round };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

export function TycoonPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: tycoonKey,
    queryFn: async ({ signal }) => keepNewer(queryClient.getQueryData<TycoonSnapshot>(tycoonKey), await timed(() => cardsApi.tycoonState(signal))),
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.tycoonHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [pending, setPending] = useState<{ roundId: string; stakes: TycoonStakes } | null>(null);
  const [sideTab, setSideTab] = useState<'round' | 'mine'>('round');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<TycoonAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: TycoonStakes } | null>(null);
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
    const audio = new TycoonAudio();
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
  const tick = useCallback(() => audioRef.current?.click(), []);

  function toggleMute() {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.setMuted(next);
    if (!next) { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); }
    setMuted(next);
  }

  // ---- marks: the spins, the cards, the board game, the result ---------------------------------------------------
  const watchRoundId = round && !round.fairness.serverSeed ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const { round: fresh } = await cardsApi.tycoonWatch(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        await queryClient.cancelQueries({ queryKey: tycoonKey, exact: true });
        queryClient.setQueryData<TycoonSnapshot>(tycoonKey, current => current && current.round.id === fresh.id && revealLevel(fresh) > revealLevel(current.round)
          ? { ...current, round: fresh }
          : current);
        // Settled slips and the balance come with the state.
        void refetchState();
        if (!fresh.fairness.serverSeed) retry = window.setTimeout(() => void watch(), Date.now() - sentAt < 500 ? 800 : 0);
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
  const layout = data?.config.layout;
  const frame = round ? tycoonFrame(round, clockOffset, clientNow) : null;
  const resultShown = Boolean(frame?.resultShown);
  const roundId = round?.id ?? null;
  useEffect(() => {
    if (!roundId || !resultShown) return;
    // A moment after the result, so the server's clock has passed it too.
    const timer = window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: historyKey }), 400);
    return () => window.clearTimeout(timer);
  }, [roundId, resultShown, queryClient]);

  const myBets = useMemo(() => data?.bets.filter(bet => bet.status !== 'cancelled') ?? [], [data?.bets]);
  const myStake = myBets.reduce((sum, bet) => sum + bet.amount, 0);
  const myPaid = myBets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
  const myNet = myPaid - myStake;
  const board = round?.board ?? null;
  const bonusT = frame && round?.bonusAt ? since(frame, round.bonusAt) : -1;
  const moment = board && timing && layout && bonusT >= 0 ? boardAt(board, timing, layout.rolls[board.kind].base, bonusT) : null;

  // Sound cues, each once per round.
  const stage = frame?.stage ?? null;
  const tickSecond = frame && frame.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : 0;
  const cardsShown = round?.cards.length ?? 0;
  const boardKey = moment ? `${moment.phase}:${moment.roll}` : null;
  const hopKey = moment && moment.phase === 'walk' ? `${moment.roll}:${moment.square}` : null;
  const built = moment && moment.phase === 'build' ? Math.floor(moment.progress * 12) : 0;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    if (cue.roundId !== roundId) Object.assign(cue, { roundId, stage: null, tick: 0, cards: cardsShown, board: boardKey, hop: hopKey, built, result: resultShown });
    if (soundReady) {
      if (stage === 'betting' && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'locked' && cue.stage === 'betting') audio.lock();
      const flying = (stage === 'stopped' && round?.spins[0]?.outcome === 'chance') || (stage === 'restopped' && round?.spins[1]?.outcome === 'chance');
      if (flying && cue.stage !== stage) audio.whoosh();
      if (cardsShown > Number(cue.cards ?? 0)) audio.turn(round?.cards[cardsShown - 1]?.kind === 'multiplier');
      if (stage === 'intro' && cue.stage !== 'intro') audio.bonusIntro();
      if (moment && boardKey !== cue.board) {
        const roll = moment.roll >= 0 ? board?.rolls[moment.roll] : null;
        if (moment.phase === 'dice') audio.rattle();
        if (moment.phase === 'walk' && roll) { audio.land(roll.dice[0] === roll.dice[1]); if (roll.passedGo) window.setTimeout(() => audioRef.current?.go(), roll.steps * (timing?.step ?? 230)); }
        if (moment.phase === 'land' && roll) { if (roll.steps === 0) audio.land(false); if (roll.prize > 0) audio.coins(); }
        if (moment.phase === 'jail') audio.jail();
      }
      if (hopKey && hopKey !== cue.hop) audio.hop();
      if (built > Number(cue.built ?? 0)) audio.pop();
      if (resultShown && !cue.result) {
        audio.reveal(Boolean(round && (isBonus(lastStop(round) ?? '') || round.cards.length)));
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 350);
      }
    }
    Object.assign(cue, { stage, tick: tickSecond, cards: cardsShown, board: boardKey, hop: hopKey, built, result: resultShown });
  }, [roundId, stage, tickSecond, cardsShown, boardKey, hopKey, built, moment, board, timing, round, resultShown, soundReady, myStake, myNet]);

  // ---- the table's hands: chips dragged onto spots, stacks moved between spots, the last step taken back ----------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(spot: TycoonSpot, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<TycoonState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: tycoonKey, exact: true });
    queryClient.setQueryData<TycoonSnapshot>(tycoonKey, cached => keepNewer(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (spot, value) => stakeRef.current(spot as TycoonSpot, value),
    withdraw: betId => applyState(() => cardsApi.tycoonWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.tycoonMove(operationId, roundId ?? '', change)),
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
          const current = queryClient.getQueryData<TycoonSnapshot>(tycoonKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Vòng đã đổi, cược chưa được gửi.'); break; }
          try {
            const next = await timed(() => cardsApi.tycoonBet(operation(current.revision), batch.roundId, compact(batch.stakes)));
            queryClient.setQueryData<TycoonSnapshot>(tycoonKey, cached => keepNewer(cached, next));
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
          const left: TycoonStakes = {};
          for (const spot of SPOTS) {
            const rest = (previous.stakes[spot] ?? 0) - (batch.stakes[spot] ?? 0);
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
    return <Page title="Tỷ Phú Ember" back="/friends/cards/casino" bell={false} className="derby-page tycoon-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Tỷ Phú Ember. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame || !timing || !layout) {
    return <Page title="Tỷ Phú Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page tycoon-page"><Skeleton height={360} count={2} /></Page>;
  }

  const config = data.config;
  const chip = config.chips.includes(chipChoice) ? chipChoice : config.chips[Math.min(1, config.chips.length - 1)] ?? config.minBet;
  const placed = placedStakes(data.bets);
  // On the spots: a stack being moved shows on its new spot at once (betTable.tsx).
  const shownPlaced = table.view(placed);
  const queued = pending && pending.roundId === round.id ? pending.stakes : {};
  const mine = addStakes(placed, queued);
  const betting = frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS;
  // The server pays at the result; the balance shows it from then.
  const shownEmber = data.ember - total(queued) - (resultShown ? 0 : myPaid);
  const spendable = data.ember - total(queued);
  const first = round.spins[0] ?? null;
  const second = round.spins[1] ?? null;
  const respun = Boolean(second && frame.now >= Date.parse(round.respinAt ?? ''));
  const finalStopped = second ? Boolean(round.restopAt && frame.now >= Date.parse(round.restopAt)) : Boolean(first && round.stopAt && frame.now >= Date.parse(round.stopAt));
  const firstStopped = Boolean(first && round.stopAt && frame.now >= Date.parse(round.stopAt));
  const outcome: TycoonSegment | null = finalStopped ? lastStop(round) : null;
  const multiplier = multiplierOf(round);
  const cash = cashOf(round);
  const winnerSegment = finalStopped ? (second ?? first)?.segment ?? null : firstStopped && !respun ? first?.segment ?? null : null;
  const boardOn = Boolean(board && bonusT >= 0 && frame.stage === 'bonus') || Boolean(board && resultShown && outcome && isBonus(outcome));
  const playing = Boolean(outcome && isBonus(outcome) && (placed[outcome as TycoonSpot] ?? 0) > 0);
  const cardStage = frame.stage === 'card' || frame.stage === 'card2' || (frame.stage === 'stopped' && first?.outcome === 'chance') || (frame.stage === 'restopped' && second?.outcome === 'chance')
    || (resultShown && cash !== null);
  const shownCard = frame.stage === 'card' ? round.cards[0] ?? null : frame.stage === 'card2' || (resultShown && cash !== null) ? round.cards[round.cards.length - 1] ?? null : null;

  function canAdd(add: TycoonStakes): string | null {
    if (!betting) return 'Đã khóa cược';
    if (total(add) > spendable) return 'Không đủ Ember';
    return null;
  }
  function stake(add: TycoonStakes) {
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
  const one = (spot: TycoonSpot): TycoonStakes => ({ [spot]: chip });
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có cược vòng trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có cược để gấp đôi';
  const chipBlock = !betting ? 'Đã khóa cược' : chip > spendable ? 'Không đủ Ember' : null;

  const banner = frame.stage === 'locked' ? 'ĐÃ KHÓA CƯỢC'
    : frame.stage === 'respin' ? `HỆ SỐ ${times(multiplier)} · QUAY LẠI!`
    : frame.stage === 'next' ? 'VÒNG MỚI SẮP MỞ' : null;
  const resultLine = (() => {
    if (!resultShown || !outcome) return '';
    if (cash !== null) return `Cơ Hội: tiền thưởng ${times(cash * multiplier)} tổng cược`;
    if (isBonus(outcome) && board) return `${SEGMENT_NAME[outcome]}: bàn cờ ${times(board.total * multiplier)}`;
    return `Ra ${SEGMENT_NAME[outcome]}${multiplier > 1 ? ` với hệ số ${times(multiplier)}` : ''}`;
  })();
  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng cược.` : 'Chọn chip rồi bấm vào ô số hoặc ô bàn cờ.'
    : resultShown ? `${resultLine}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : frame.stage === 'spin' || frame.stage === 'respin' ? 'Bánh xe đang quay…'
    : frame.stage === 'card' || frame.stage === 'card2' ? 'Lật lá Cơ Hội…'
    : frame.stage === 'bonus' ? 'Đang chơi bàn cờ…'
    : banner ?? '…';
  const road = (history.data?.rounds ?? []).filter(row => row.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(row => row.roundId !== round.id || resultShown);
  const wheelSpins = [
    ...(first ? [{ startAt: Date.parse(round.spinAt), duration: timing.spin, position: first.segment + first.offset }] : []),
    ...(second && round.respinAt ? [{ startAt: Date.parse(round.respinAt), duration: timing.spin, position: second.segment + second.offset }] : []),
  ];
  const seconds = Math.ceil(frame.msToLock / 1000);
  const ring = 2 * Math.PI * 26;
  const numberWin = outcome && isNumber(outcome) && cash === null && finalStopped;

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Tỷ Phú Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page tycoon-page" actions={headerActions}>
    <div className="dby gs ty">
      <div className="dby__main">
        <section className="gs-stage ty-stage" data-stage={frame.stage} aria-label="Bánh xe Tỷ Phú Ember">
          <div className="ty-stage__lights" aria-hidden="true"><i /><i /><i /></div>
          <div className="gs-hud">
            <span className="gs-badge"><DiceIcon size={12} />Tỷ Phú Ember</span>
            <TycoonStrip rows={road} />
          </div>
          <div className={`gs-arena${boardOn ? ' is-bonus' : ''}`}>
            <div className="gs-arena__wheel">
              <ShowWheel theme="gold" segments={tycoonSegments(layout.wheel)} spins={wheelSpins} clockOffset={clockOffset} restKey={round.id} onTick={tick} winner={winnerSegment}
                label={outcome ? `Bánh xe dừng ở ${SEGMENT_NAME[outcome]}` : 'Bánh xe Tỷ Phú Ember'}>
                {frame.stage === 'betting'
                  ? <div className="gs-hubtime"><strong data-hurry={frame.msToLock <= 3_000 || undefined}>{seconds}</strong><span>giây</span></div>
                  : multiplier > 1 && !resultShown ? <div className="gs-hubtime ty-hubmult"><strong>{times(multiplier)}</strong><span>hệ số</span></div>
                  : <div className="gs-hubtime ty-hublogo"><strong>TỶ PHÚ</strong><span>EMBER</span></div>}
              </ShowWheel>
              {multiplier > 1 && (frame.stage === 'respin' || frame.stage === 'restopped' || frame.stage === 'intro' || frame.stage === 'card2') && <span className="ty-multtag">Cơ Hội {times(multiplier)}</span>}
            </div>
            {boardOn && board && <div className="gs-arena__bonus">
              <TycoonBoardScene board={board} layout={layout.board as BoardSquare[]} timing={timing} base={layout.rolls[board.kind].base} jail={layout.jail} goToJail={layout.goToJail}
                multiplier={multiplier} playing={playing} t={Math.max(0, bonusT)} />
            </div>}
            {cardStage && !boardOn && <div className="ty-cardwrap" key={`${frame.stage === 'card2' || frame.stage === 'restopped' ? 2 : 1}`}>
              <ChanceCardView card={shownCard} flipped={Boolean(shownCard)} stake={total(placed)} />
              {shownCard?.kind === 'cash' && multiplier > 1 && <span className="ty-cardwrap__note">× hệ số {times(multiplier)} = {times(shownCard.value * multiplier)} tổng cược</span>}
            </div>}
            {numberWin && !cardStage && <div className="gs-result" style={{ '--tone': SPOT_TONE[outcome] } as CSSProperties}>
              <span className="ty-face ty-face--big" style={{ '--fill': SPOT_TONE[outcome] } as CSSProperties}>{outcome}</span>
              <strong>{SEGMENT_NAME[outcome]}{multiplier > 1 ? ` · ${times(multiplier)}` : ''}</strong>
              <span>Trả {formatEmber(layout.numberPays[outcome as keyof typeof layout.numberPays] * multiplier)} ăn 1</span>
            </div>}
            {frame.stage === 'intro' && outcome && isBonus(outcome) && <div className="gs-intro" style={{ '--tone': SPOT_TONE[outcome] } as CSSProperties}>
              <DiceIcon size={34} />
              <strong>{BONUS_ROLLS[outcome]} LƯỢT!</strong>
              <span>Bàn cờ tỷ phú{multiplier > 1 ? ` · hệ số ${times(multiplier)}` : ''}</span>
              <small>{playing ? 'Bạn được chơi!' : 'Bạn xem cùng mọi người'}</small>
            </div>}
          </div>
          {frame.stage === 'betting' && <div className="gs-timer" data-hurry={frame.msToLock <= 3_000 || undefined} aria-live="off">
            <svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="26" className="gs-timer__track" /><circle cx="30" cy="30" r="26" className="gs-timer__ring" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - frame.left) }} /></svg>
            <span><b>{seconds}</b><small>ĐẶT CƯỢC</small></span>
          </div>}
          {banner && <div className="gs-banner" key={banner}>{banner}</div>}
          {resultShown && myStake > 0 && myNet > 0 && <div className="gs-win" key={`win-${round.id}`}><small>BẠN THẮNG</small><strong>{signedEmber(myNet)}</strong><span>Ember</span></div>}
        </section>

        <section className="dby-table gs-table ty-table" aria-label="Bàn cược">
          <TycoonSpots cell={spot => <TycoonSpotCell key={spot} spot={spot} placed={shownPlaced[spot] ?? 0} pending={queued[spot] ?? 0} chip={chip} disabled={Boolean(chipBlock)}
            note={frame.stage === 'betting' ? chipBlock : null} multiplier={multiplier > 1 && !resultShown && cash === null ? multiplier : 1}
            outcome={cash !== null || outcome === 'chance' ? null : resultShown || (finalStopped && outcome) ? (spot === outcome ? 'win' : 'lose') : null}
            onBet={() => { if (table.clickAllowed(spot)) stake(one(spot)); }}
            dropOver={table.drag?.over === spot} onStackDown={betting && placed[spot] ? table.beginStack(spot, placed[spot]!) : undefined} />} />
          <div className="gs-totals">
            <span>Số dư <b>{formatEmber(shownEmber)}</b></span>
            <span>Tổng cược <b>{formatEmber(total(mine))}</b></span>
          </div>
          <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} onChipDown={betting ? table.beginChip : undefined} />
            <div className="dby-actions gs-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={!table.canUndo} onClick={() => void table.undo()} title="Rút lại lần đặt hoặc lần chuyển chip gần nhất"><UndoIcon />Hoàn tác</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock)} title={repeatBlock ?? undefined} onClick={() => repeat && stake(repeat)}><Icon name="refresh" size={16} />Đặt lại</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(doubleBlock)} title={doubleBlock ?? undefined} onClick={() => stake(placed)}>×2 Gấp đôi</button>
            </div>
          </div>
          <p className="dby-hint" role="status">{hint}</p>
        </section>
      </div>

      <aside className="dby-side" aria-label="Lịch sử">
        <section className="dby-panel" aria-labelledby="ty-road-title">
          <header className="dby-panel__head"><h2 id="ty-road-title">Kết quả gần đây</h2><span>{road.length} vòng</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <TycoonRoad rows={road} onPick={setFairId} />}
          <TycoonStats rows={road} wheel={layout.wheel} />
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
            : <TycoonMineList rows={mineRows} loading={history.isLoading} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Tỷ Phú Ember" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt cược</strong><span>Trong {Math.round(config.bettingMs / 1000)} giây, chọn chip rồi bấm vào ô. Số N trả N ăn 1 (1, 2, 5, 10). 2 Lượt và 4 Lượt mở bàn cờ. Không cược được ô Cơ Hội. Không giới hạn mức cược.</span></li>
        <li><strong>Bánh xe 54 ô</strong><span>22 ô số 1, 15 ô số 2, 7 ô số 5, 4 ô số 10, 2 ô Cơ Hội, 3 ô 2 Lượt và 1 ô 4 Lượt.</span></li>
        <li><strong>Cơ Hội</strong><span>Lật một lá: Tiền thưởng {layout.cashValues.map(times).join(', ')} tổng cược của bạn (đây là toàn bộ tiền nhận về), hoặc Hệ số {layout.multiplierValues.map(times).join(', ')}: cược giữ nguyên, bánh xe quay lại một lần và hệ số nhân vào kết quả. Quay lại gặp Cơ Hội nữa thì nhận tiền thưởng nhân hệ số.</span></li>
        <li><strong>Bàn cờ</strong><span>Quân lửa đi từ Xuất Phát theo tổng hai xúc xắc, gom thưởng ở ô dừng. Nhà và khách sạn dựng sẵn làm thưởng cao hơn. Ra đôi được thêm lượt (tối đa {layout.rolls.roll2.max} và {layout.rolls.roll4.max} lượt). Mỗi lần qua Xuất Phát, mọi thưởng nhân đôi. Dừng ở Vào Tù thì vào Tạm Giam, chỉ ra đôi mới ra. Ô Cơ Hội và Khí Vận rút {layout.cardSquareValues.map(times).join(', ')}. Ai cược ô đó cũng nhận cùng tổng.</span></li>
      </ol>
      <p className="dby-dialog__note">Không có trần trả. Mọi kết quả rút ngẫu nhiên trên máy chủ từ seed của vòng; hash của seed công bố trước khi mở cược, seed mở khi có kết quả.</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <TycoonFairness roundId={fairId} wheel={layout.wheel} board={layout.board as BoardSquare[]} onClose={() => setFairId(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

/** A finished round's seed, hash, stops, cards and board, recomputed in the browser. */
function TycoonFairness({ roundId, wheel, board, onClose }: { roundId: string | null; wheel: readonly TycoonSegment[]; board: readonly BoardSquare[]; onClose: () => void }) {
  const [round, setRound] = useState<TycoonRound | null>(null);
  const [check, setCheck] = useState<null | { commitOk: boolean; stopsOk: boolean; cardsOk: boolean; boardOk: boolean | null } | 'unsupported'>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.tycoonRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed || !loaded.spins.length) return;
      const result: TycoonCheck | null = await verifyRound(loaded, wheel, board);
      if (cancelled) return;
      if (!result) { setCheck('unsupported'); return; }
      setCheck({
        commitOk: result.commitOk,
        stopsOk: JSON.stringify(result.segments) === JSON.stringify(loaded.spins.map(spin => spin.segment)),
        cardsOk: JSON.stringify(result.cards) === JSON.stringify(loaded.cards),
        boardOk: loaded.board ? JSON.stringify(result.houses) === JSON.stringify(loaded.board.houses) && JSON.stringify(result.dice) === JSON.stringify(loaded.board.rolls.flatMap(roll => roll.dice)) : null,
      });
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId, wheel, board]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng vòng #${roundId.slice(-6)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {round.spins.map((spin, index) => <p key={index} className="gs-fair__result" style={{ '--tone': SPOT_TONE[spin.outcome] } as CSSProperties}>
        {index === 0 ? 'Dừng' : 'Quay lại dừng'} ở ô {spin.segment + 1}/{wheel.length}: <strong>{SEGMENT_NAME[spin.outcome]}</strong>
      </p>)}
      {round.cards.length > 0 && <ul className="gs-fair__list">{round.cards.map((card, index) => <li key={index}>Lá Cơ Hội {index + 1}: {card.kind === 'cash' ? 'tiền thưởng' : 'hệ số'} <b>{times(card.value)}</b></li>)}</ul>}
      {round.board && <p className="dby-muted">Bàn cờ: {round.board.rolls.map(roll => `${roll.dice[0]}+${roll.dice[1]}`).join(' · ')} → {times(round.board.total)}</p>}
      <dl className="dby-facts">
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước vòng)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi có kết quả)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi vòng có kết quả.</span>}</dd></div>
      </dl>
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && check !== 'unsupported' && <ul className="sb-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.stopsOk, 'Tính lại ra đúng ô bánh xe dừng')}
        {line(check.cardsOk, 'Tính lại ra đúng lá Cơ Hội')}
        {check.boardOk !== null && line(check.boardOk, 'Tính lại ra đúng nhà và xúc xắc trên bàn cờ')}
      </ul>}
      <p className="dby-dialog__note">Mỗi lần rút là HMAC-SHA256 với khóa là server seed và thông điệp “mã vòng:nhãn:lần”, lấy 32 bit đầu. Ô dừng dùng nhãn “segment” và “respin”, lá bài dùng “chance-card” và “chance-cash”; bàn cờ dùng “board-houses”, “board-parking”, “board-die” và “board-card”.</p>
    </>}
  </Dialog>;
}
