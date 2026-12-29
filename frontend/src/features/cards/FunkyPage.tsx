import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { FunkyAudio } from './funkyAudio';
import {
  BONUS_NAME, BONUS_SPOTS, COLOR_NAME, LETTERS, SPOT_COLOR, SPOTS, addStakes, compact, formatEmber, funkyFrame, isBonus, isLetter, isSteered, ladderProgress, landedLight,
  placedStakes, revealLevel, signedEmber, since, spotLight, spotName, times, total, verifyRound, type FunkySnapshot,
} from './funkyLogic';
import { BarScene, DiscoScene, LadderScene, danceAt } from './FunkyBonus';
import { FunkyBoard, FunkyIcon, FunkyMineList, FunkyRoad, FunkySpotCell, LightStrip, funkySegments } from './FunkyParts';
import { SpinningWheel } from './CrazyParts';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { FunkyBonus, FunkyRound, FunkySpot, FunkyStakes, FunkyState } from './funkyTypes';
import './cards.css';
import './derby.css';
import './crazy.css';
import './sicbo.css';
import './funky.css';

const funkyKey = ['friends', 'cards', 'funky'] as const;
const historyKey = [...funkyKey, 'history'] as const;
const CHIP_KEY = 'lw.funky.chip';
const LAST_CALL_MS = 250;

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

async function timed<T extends FunkyState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** Keep whichever copy of the round shows more: a poll sent before a mark must not cover the lights, the spin or the result. */
function keepNewer(current: FunkySnapshot | undefined, next: FunkySnapshot): FunkySnapshot {
  if (!current || current.round.id !== next.round.id || revealLevel(next.round) >= revealLevel(current.round)) return next;
  return { ...next, round: current.round };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

export function FunkyPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: funkyKey,
    queryFn: async ({ signal }) => keepNewer(queryClient.getQueryData<FunkySnapshot>(funkyKey), await timed(() => cardsApi.funkyState(signal))),
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.funkyHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [pending, setPending] = useState<{ roundId: string; stakes: FunkyStakes } | null>(null);
  const [localPick, setLocalPick] = useState<{ roundId: string; glass?: number; ladder?: number } | null>(null);
  const [sideTab, setSideTab] = useState<'round' | 'mine'>('round');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<FunkyAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: FunkyStakes } | null>(null);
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
    const audio = new FunkyAudio();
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

  // ---- marks: the lights, the spin, the dance, the end of picking, the result -------------------------------------
  const watchRoundId = round && !round.fairness.serverSeed ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const { round: fresh } = await cardsApi.funkyWatch(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        await queryClient.cancelQueries({ queryKey: funkyKey, exact: true });
        queryClient.setQueryData<FunkySnapshot>(funkyKey, current => current && current.round.id === fresh.id && revealLevel(fresh) > revealLevel(current.round)
          ? { ...current, round: fresh }
          : current);
        // Picks made for the player, settled slips and the balance come with the state.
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
  const frame = round ? funkyFrame(round, clockOffset, clientNow) : null;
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
  const outcome = round?.spin?.outcome ?? null;
  const lights = round?.lights ?? null;
  // The lights drop one after another through the lights stage.
  const lightGap = lights?.length && timing ? Math.min(650, (timing.lights - 600) / lights.length) : 0;
  const lightsShown = !frame || !lights || !round ? 0
    : frame.stage === 'lights' ? Math.min(lights.length, Math.floor(Math.max(0, since(frame, round.revealAt) - 200) / lightGap) + 1)
    : frame.stage === 'betting' || frame.stage === 'locked' ? 0 : lights.length;
  const bonusT = frame && round?.bonusAt ? since(frame, round.bonusAt) : -1;
  const pickT = frame && round?.pickEndsAt ? since(frame, round.pickEndsAt) : -1;
  const pickOpen = Boolean(frame && round?.pickEndsAt && pickT < 0 && bonusT >= 0);

  // Sound cues, each once per round.
  const stage = frame?.stage ?? null;
  const tickSecond = frame && frame.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : 0;
  const pouring = outcome === 'bar' && pickT >= 0;
  const glassesShown = outcome === 'bar' && pickT >= 1_600 ? Math.min(3, Math.floor((pickT - 1_600) / 400) + 1) : 0;
  const ballsOut = outcome === 'ladder' && timing && round?.bonus?.ladder && pickT >= 0 ? ladderProgress(pickT, timing, round.bonus.ladder.balls.length) : 0;
  const lastBall = ballsOut > 0 ? round?.bonus?.ladder?.balls[ballsOut - 1] ?? null : null;
  const dance = (outcome === 'disco' || outcome === 'vip') && timing && round?.bonus?.disco && bonusT >= 0 ? danceAt(round.bonus.disco, timing, bonusT) : null;
  const stepsDone = dance?.finished ?? 0;
  const lastSquare = dance && stepsDone > 0 ? round?.bonus?.disco?.steps[stepsDone - 1]?.to ?? null : null;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    if (cue.roundId !== roundId) Object.assign(cue, { roundId, stage: null, tick: 0, lights: lightsShown, pour: pouring, glasses: glassesShown, balls: ballsOut, steps: stepsDone, result: resultShown });
    if (soundReady) {
      if (stage === 'betting' && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'locked' && cue.stage === 'betting') audio.lock();
      if (lightsShown > Number(cue.lights ?? 0)) audio.light((lights?.[lightsShown - 1]?.multiplier ?? 0) >= 10);
      if (stage === 'intro' && cue.stage !== 'intro') audio.bonusIntro();
      if (pouring && !cue.pour) audio.pour();
      if (glassesShown > Number(cue.glasses ?? 0)) audio.clink();
      if (ballsOut > Number(cue.balls ?? 0)) audio.ball(lastBall === 'black');
      if (stepsDone > Number(cue.steps ?? 0) && lastSquare !== null && round?.bonus?.disco) audio.step(round.bonus.disco.squares[lastSquare] === 'double');
      if (resultShown && !cue.result) {
        audio.reveal(Boolean(outcome && isBonus(outcome)));
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 350);
      }
    }
    Object.assign(cue, { stage, tick: tickSecond, lights: lightsShown, pour: pouring, glasses: glassesShown, balls: ballsOut, steps: stepsDone, result: resultShown });
  }, [roundId, stage, tickSecond, lightsShown, lights, pouring, glassesShown, ballsOut, lastBall, stepsDone, lastSquare, round?.bonus?.disco, resultShown, soundReady, outcome, myStake, myNet]);

  // ---- the table's hands: chips dragged onto spots, stacks moved between spots, the last step taken back ----------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(spot: FunkySpot, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<FunkyState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: funkyKey, exact: true });
    queryClient.setQueryData<FunkySnapshot>(funkyKey, cached => keepNewer(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (spot, value) => stakeRef.current(spot as FunkySpot, value),
    withdraw: betId => applyState(() => cardsApi.funkyWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.funkyMove(operationId, roundId ?? '', change)),
    onError: error => { toast.error(error instanceof ApiRequestError ? error.message : 'Không thực hiện được, hãy thử lại.'); void refetchState(); },
    onSound: kind => (kind === 'drop' ? audioRef.current?.placed() : audioRef.current?.chip()),
  });
  const recordBet = table.recordBet;

  // ---- slips and picks -----------------------------------------------------------------------------------------
  const flush = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    try {
      while (queueRef.current) {
        const batch = queueRef.current;
        queueRef.current = null;
        let retried = false;
        for (;;) {
          const current = queryClient.getQueryData<FunkySnapshot>(funkyKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Vòng đã đổi, cược chưa được gửi.'); break; }
          try {
            const next = await timed(() => cardsApi.funkyBet(operation(current.revision), batch.roundId, compact(batch.stakes)));
            queryClient.setQueryData<FunkySnapshot>(funkyKey, cached => keepNewer(cached, next));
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
          const left: FunkyStakes = {};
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

  async function pick(kind: 'glass' | 'ladder', value: number) {
    if (!round) return;
    audioRef.current?.chip();
    setLocalPick(previous => ({ ...(previous?.roundId === round.id ? previous : {}), roundId: round.id, [kind]: value }));
    try {
      const { picks } = await cardsApi.funkyPick(round.id, kind, value);
      queryClient.setQueryData<FunkySnapshot>(funkyKey, current => (current && current.round.id === round.id ? { ...current, picks } : current));
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Không chọn được.');
      setLocalPick(null);
    }
  }

  if (query.isError && !data) {
    return <Page title="Funky Ember" back="/friends/cards/casino" bell={false} className="derby-page funky-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Funky Ember. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame || !timing) {
    return <Page title="Funky Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page funky-page"><Skeleton height={360} count={2} /></Page>;
  }

  const config = data.config;
  const layout = config.layout;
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
  const shownLights = lights?.slice(0, lightsShown) ?? [];
  const lightFor = (spot: FunkySpot) => spotLight(spot, shownLights, layout.wheel);
  const stopped = Boolean(round.spin && round.stopAt && frame.now >= Date.parse(round.stopAt));
  const bonusOn = Boolean(outcome && isBonus(outcome) && round.bonusAt && bonusT >= 0);
  const light = landedLight(round);
  const picks = {
    glass: localPick?.roundId === round.id && localPick.glass !== undefined ? localPick.glass : data.picks.glass,
    ladder: localPick?.roundId === round.id && localPick.ladder !== undefined ? localPick.ladder : data.picks.ladder,
  };
  const msLeft = pickOpen && round.pickEndsAt ? Date.parse(round.pickEndsAt) - frame.now : null;
  const canPick = Boolean(outcome && (placed[outcome] ?? 0) > 0 && msLeft !== null && msLeft > 200);

  function canAdd(add: FunkyStakes): string | null {
    if (!betting) return 'Đã khóa cược';
    if (total(add) > spendable) return 'Không đủ Ember';
    return null;
  }
  function stake(add: FunkyStakes) {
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
  const one = (spot: FunkySpot): FunkyStakes => ({ [spot]: chip });
  const every = (spots: readonly FunkySpot[]): FunkyStakes => Object.fromEntries(spots.map(spot => [spot, chip]));
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có cược vòng trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có cược để gấp đôi';
  const lettersBlock = canAdd(every(LETTERS));
  const bonusesBlock = canAdd(every(BONUS_SPOTS));
  const chipBlock = !betting ? 'Đã khóa cược' : chip > spendable ? 'Không đủ Ember' : null;

  const stageLabel = frame.stage === 'locked' ? 'Hết giờ đặt cược'
    : frame.stage === 'lights' ? 'Đèn sân khấu…'
    : frame.stage === 'spin' ? 'Bánh xe đang quay…'
    : frame.stage === 'next' ? 'Vòng mới sắp mở…' : '';
  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng cược.` : 'Chọn chip rồi bấm vào ô số 1, ô chữ hoặc ô trò thưởng.'
    : resultShown && outcome ? `Ra ${spotName(outcome)}${light > 1 ? ` có đèn ${times(light)}` : ''}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : canPick ? `Chọn ${outcome === 'bar' ? 'ly' : 'thang'} trong ${Math.ceil((msLeft ?? 0) / 1000)} giây.`
    : stageLabel || (outcome ? `Ra ${spotName(outcome)}` : '…');
  const road = (history.data?.rounds ?? []).filter(row => row.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(row => row.roundId !== round.id || resultShown);
  const wheelSpins = round.spin ? [{ startAt: Date.parse(round.spinAt), duration: timing.spin, position: round.spin.segment + round.spin.offset }] : [];
  const playing = Boolean(outcome && (placed[outcome] ?? 0) > 0);

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Funky Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page funky-page" actions={headerActions}>
    <div className="dby fk">
      <div className="dby__main">
        <section className="fk-stage" data-stage={frame.stage} aria-label="Bánh xe Funky Ember">
          <span className="dby-pitch__timer" aria-hidden="true"><span style={{ transform: `scaleX(${frame.left})` }} data-hurry={frame.stage === 'betting' && frame.msToLock <= 3_000 || undefined} /></span>
          <span className="fk-stage__ball" aria-hidden="true" />
          <LightStrip lights={lights ?? []} shown={lightsShown} wheel={layout.wheel} />
          <div className="fk-arena">
            <div className={`fk-arena__wheel${bonusOn ? ' is-hidden' : ''}`}>
              <SpinningWheel segments={funkySegments(layout.wheel, shownLights)} spins={wheelSpins} clockOffset={clockOffset} restKey={round.id} onTick={tick}
                label={stopped && outcome ? `Bánh xe dừng ở ${spotName(outcome)}` : 'Bánh xe Funky Ember'}>
                <div className="cz-hubtext fk-hubtext" aria-live="polite">
                  {frame.stage === 'betting' && <><strong data-hurry={frame.msToLock <= 3_000 || undefined}>{(frame.msToLock / 1000).toFixed(1)}</strong><span>{data.crowd.players > 0 ? `${data.crowd.players} người cược` : 'giây'}</span></>}
                </div>
              </SpinningWheel>
              {stageLabel && frame.stage !== 'betting' && <span className="fk-arena__status">{stageLabel}</span>}
              {stopped && outcome && !isBonus(outcome) && <div className="fk-result" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
                <strong>{outcome === '1' ? 'Ô 1' : `Chữ ${outcome}`}{light > 1 ? ` · ${times(light)}` : ''}</strong>
                <span>Trả 1 ăn {formatEmber((isLetter(outcome) ? layout.letterPays : 1) * light)}</span>
                {resultShown && myStake > 0 && <em data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</em>}
              </div>}
              {frame.stage === 'intro' && outcome && isBonus(outcome) && <div className="fk-intro" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
                <FunkyIcon spot={outcome} size={44} />
                <span>Trò thưởng{light > 1 ? ` · đèn ${times(light)}` : ''}</span>
                <strong>{BONUS_NAME[outcome]}</strong>
                <small>{playing ? 'Bạn được chơi!' : 'Bạn xem cùng mọi người'}</small>
              </div>}
            </div>
            {bonusOn && outcome && isBonus(outcome) && <div className="fk-arena__bonus">
              <header className="fk-bonus__head" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
                <FunkyIcon spot={outcome as FunkyBonus} size={20} /><strong>{BONUS_NAME[outcome]}</strong>
                {light > 1 && <span className="fk-bonus__light">Đèn {times(light)}</span>}
                {!playing && <span className="fk-bonus__watch">Đang xem</span>}
              </header>
              {outcome === 'bar' && <BarScene bar={round.bonus?.bar ?? null} myGlass={playing ? picks.glass : null} playing={playing} canPick={canPick} msLeft={msLeft} light={light} t={pickT}
                onPick={glass => void pick('glass', glass)} />}
              {outcome === 'ladder' && <LadderScene ladder={round.bonus?.ladder ?? null} rungs={layout.rungs} blacksToEnd={layout.blacksToEnd} myLadder={playing ? picks.ladder : null}
                playing={playing} canPick={canPick} msLeft={msLeft} light={light} timing={timing} t={pickT} onPick={ladder => void pick('ladder', ladder)} />}
              {(outcome === 'disco' || outcome === 'vip') && <DiscoScene disco={round.bonus?.disco ?? null} vip={outcome === 'vip'} arrows={layout.arrows} light={light} playing={playing} timing={timing} t={bonusT} />}
              {resultShown && myStake > 0 && <p className="fk-bonus__net" data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</p>}
            </div>}
          </div>
        </section>

        <section className="dby-table fk-table" aria-label="Bàn cược">
          <FunkyBoard cell={spot => <FunkySpotCell key={spot} spot={spot} placed={shownPlaced[spot] ?? 0} pending={queued[spot] ?? 0} chip={chip} disabled={Boolean(chipBlock)}
            note={frame.stage === 'betting' ? chipBlock : null} light={lightFor(spot)} outcome={stopped && outcome ? (spot === outcome ? 'win' : 'lose') : null}
            onBet={() => { if (table.clickAllowed(spot)) stake(one(spot)); }}
            dropOver={table.drag?.over === spot} onStackDown={betting && placed[spot] ? table.beginStack(spot, placed[spot]!) : undefined} />} />
          <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} onChipDown={betting ? table.beginChip : undefined} />
            <div className="dby-actions fk-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(lettersBlock)} title={lettersBlock ?? `Mỗi chữ ${formatEmber(chip)} Ember`} onClick={() => stake(every(LETTERS))}>Cả 12 chữ</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(bonusesBlock)} title={bonusesBlock ?? `Mỗi trò ${formatEmber(chip)} Ember`} onClick={() => stake(every(BONUS_SPOTS))}>Cả 4 thưởng</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={!table.canUndo} onClick={() => void table.undo()} title="Rút lại lần đặt hoặc lần chuyển chip gần nhất"><UndoIcon />Hoàn tác</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock)} title={repeatBlock ?? undefined} onClick={() => repeat && stake(repeat)}><Icon name="refresh" size={16} />Đặt lại</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(doubleBlock)} title={doubleBlock ?? undefined} onClick={() => stake(placed)}>×2 Gấp đôi</button>
            </div>
          </div>
          <p className="dby-hint" role="status">{hint}</p>
        </section>
      </div>

      <aside className="dby-side" aria-label="Lịch sử">
        <section className="dby-panel" aria-labelledby="fk-road-title">
          <header className="dby-panel__head"><h2 id="fk-road-title">Kết quả gần đây</h2><span>{road.length} vòng</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <FunkyRoad rows={road} onPick={setFairId} />}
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
            : <FunkyMineList rows={mineRows} loading={history.isLoading} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Funky Ember" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt cược</strong><span>Trong {Math.round(config.bettingMs / 1000)} giây, chọn chip rồi bấm vào ô. Ô 1 trả 1 ăn 1, mỗi chữ (F U N K · B E A T · G L O W) trả 25 ăn 1. Không giới hạn mức cược.</span></li>
        <li><strong>Đèn sân khấu</strong><span>Hết giờ cược, 1 đến 4 ô trên bánh xe được rọi đèn với hệ số {layout.lightMultipliers[0]}× tới {layout.lightMultipliers[layout.lightMultipliers.length - 1]}×. Bánh xe dừng đúng ô có đèn thì tiền trả nhân thêm hệ số đó, kể cả ô trò thưởng.</span></li>
        <li><strong>Quầy Lửa</strong><span>Ba ly Xanh, Vàng, Tím, mỗi ly 2× tới 20×, đôi khi một ly được nhân thêm ×2 hoặc ×3. Bạn chọn một ly trong {Math.round(config.pickMs / 1000)} giây; không chọn thì máy chọn giúp.</span></li>
        <li><strong>Leo Thang</strong><span>Chọn một trong ba thang màu. Bi rút từ túi 90 viên: bi màu đẩy thang đó lên 1 hoặc 2 bậc (5× tới 1000×), đủ {layout.blacksToEnd} bi đen là hết. Bạn nhận hệ số bậc thang mình chọn.</span></li>
        <li><strong>Vũ Trường và VIP</strong><span>Vũ công lửa đứng giữa sàn (37 ô, bản VIP 63 ô hệ số cao hơn). Bánh xe mũi tên chọn hướng, mỗi ô mới bước vào cộng hệ số, ô ×2 nhân đôi tổng; bước ra khỏi sàn là hết (tối đa {layout.maxSteps} bước). Ai cược ô này cũng nhận cùng tổng.</span></li>
      </ol>
      <p className="dby-dialog__note">Không có trần trả. Kết quả rút ngẫu nhiên trên máy chủ từ seed của vòng; hash của seed công bố trước khi mở cược, seed mở khi có kết quả. Nếu người vận hành đổi ô dừng của một vòng, phần kiểm chứng của vòng đó sẽ ghi rõ.</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <FunkyFairness roundId={fairId} wheelSize={layout.wheel.length} wheel={layout.wheel} onClose={() => setFairId(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

/** A finished round's seed, hash, stop and stage lights, recomputed in the browser. */
function FunkyFairness({ roundId, wheelSize, wheel, onClose }: { roundId: string | null; wheelSize: number; wheel: readonly FunkySpot[]; onClose: () => void }) {
  const [round, setRound] = useState<FunkyRound | null>(null);
  const [check, setCheck] = useState<null | { commitOk: boolean; stopOk: boolean; lightsOk: boolean } | 'unsupported'>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.funkyRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed || !loaded.spin || !loaded.lights || isSteered(loaded)) return;
      const result = await verifyRound(loaded, wheelSize);
      if (cancelled) return;
      if (!result) { setCheck('unsupported'); return; }
      setCheck({ commitOk: result.commitOk, stopOk: result.segment === loaded.spin.segment, lightsOk: JSON.stringify(result.lights) === JSON.stringify(loaded.lights) });
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId, wheelSize]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng vòng #${roundId.slice(-6)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {round.spin && <p className="fk-fair__result" style={{ '--tone': SPOT_COLOR[round.spin.outcome] } as CSSProperties}>
        Dừng ở ô {round.spin.segment + 1}/{wheelSize}: <strong>{spotName(round.spin.outcome)}</strong>{landedLight(round) > 1 ? ` · đèn ${times(landedLight(round))}` : ''}
      </p>}
      {round.lights && <ul className="fk-fair__lights">{round.lights.map(light => <li key={light.segment}>Ô {light.segment + 1} ({spotName(wheel[light.segment]!)}) <b>{times(light.multiplier)}</b></li>)}</ul>}
      {round.bonus?.bar && <p className="dby-muted">Ba ly: {round.bonus.bar.values.map((value, index) => `${COLOR_NAME[index]} ${times(value)}`).join(' · ')}</p>}
      {round.bonus?.ladder && <p className="dby-muted">Ba thang: {round.bonus.ladder.results.map((value, index) => `${COLOR_NAME[index]} ${times(value)}`).join(' · ')} · {round.bonus.ladder.balls.length} bi</p>}
      {round.bonus?.disco && <p className="dby-muted">Sàn nhảy: {round.bonus.disco.steps.length} bước, tổng {times(round.bonus.disco.total)}</p>}
      <dl className="dby-facts">
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước vòng)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi có kết quả)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi vòng có kết quả.</span>}</dd></div>
      </dl>
      {isSteered(round) && <p className="dby-verify">Người vận hành đã đổi ô dừng của vòng này sau khi khóa cược, nên không tính lại được từ seed.</p>}
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && check !== 'unsupported' && <ul className="sb-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.stopOk, 'Tính lại ra đúng ô bánh xe dừng')}
        {line(check.lightsOk, 'Tính lại ra đúng các đèn sân khấu')}
      </ul>}
      {!isSteered(round) && <p className="dby-dialog__note">Mỗi lần rút là HMAC-SHA256 với khóa là server seed và thông điệp “mã vòng:nhãn:lần”, lấy 32 bit đầu. Ô dừng dùng nhãn “segment”, đèn dùng “lights”, “light-segment” và “light-mult”; trò thưởng dùng “bar-…”, “ladder-ball”, “disco-…” hoặc “vip-…”.</p>}
    </>}
  </Dialog>;
}
