import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { CrazyAudio } from './crazyAudio';
import {
  NUMBER_SPOTS, BONUS_SPOTS, SPOTS, SPOT_COLOR, SPOT_NAME, ZERO, addStakes, crazyFrame, formatEmber, isBonus, placedStakes, revealLevel, signedEmber, since,
  times, total, verifyRound, type CrazySnapshot,
} from './crazyLogic';
import { BigWheelScene, ChestScene, CoinScene, PachinkoScene, bigSegments } from './CrazyBonus';
import { BonusIcon, CrazyMineList, CrazyRoad, SpinningWheel, SpotButton, TopSlotReels, mainSegments } from './CrazyParts';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { BonusSpot, CrazyRound, CrazySpot, CrazyStakes, CrazyState, Flapper } from './crazyTypes';
import './cards.css';
import './derby.css';
import './crazy.css';

const crazyKey = ['friends', 'cards', 'crazy'] as const;
const historyKey = [...crazyKey, 'history'] as const;
const CHIP_KEY = 'lw.crazy.chip';
const LAST_CALL_MS = 250;

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

async function timed<T extends CrazyState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** Keep whichever copy of the round shows more: a poll sent before a mark must not cover the spin or the result again. */
function keepNewer(current: CrazySnapshot | undefined, next: CrazySnapshot): CrazySnapshot {
  if (!current || current.round.id !== next.round.id || revealLevel(next.round) >= revealLevel(current.round)) return next;
  return { ...next, round: current.round };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

export function CrazyPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: crazyKey,
    queryFn: async ({ signal }) => keepNewer(queryClient.getQueryData<CrazySnapshot>(crazyKey), await timed(() => cardsApi.crazyState(signal))),
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.crazyHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [pending, setPending] = useState<{ roundId: string; stakes: CrazyStakes } | null>(null);
  const [localPick, setLocalPick] = useState<{ roundId: string; chest?: number; flap?: Flapper } | null>(null);
  const [sideTab, setSideTab] = useState<'round' | 'mine'>('round');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<CrazyAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: CrazyStakes } | null>(null);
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
    const audio = new CrazyAudio();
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
  const bounce = useCallback(() => audioRef.current?.bounce(), []);

  function toggleMute() {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.setMuted(next);
    if (!next) { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); }
    setMuted(next);
  }

  // ---- marks: the spin, the end of picking, the result ----------------------------------------------------------
  const watchRoundId = round && !round.fairness.serverSeed ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const { round: fresh } = await cardsApi.crazyWatch(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        await queryClient.cancelQueries({ queryKey: crazyKey, exact: true });
        queryClient.setQueryData<CrazySnapshot>(crazyKey, current => current && current.round.id === fresh.id && revealLevel(fresh) > revealLevel(current.round)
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
  const frame = round && timing ? crazyFrame(round, timing, clockOffset, clientNow) : null;
  const resultShown = Boolean(frame?.resultShown);
  const roundId = round?.id ?? null;
  useEffect(() => {
    if (roundId && resultShown) void queryClient.invalidateQueries({ queryKey: historyKey });
  }, [roundId, resultShown, queryClient]);

  const myBets = useMemo(() => data?.bets.filter(bet => bet.status !== 'cancelled') ?? [], [data?.bets]);
  const myStake = myBets.reduce((sum, bet) => sum + bet.amount, 0);
  const myPaid = myBets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
  const myNet = myPaid - myStake;
  const outcome = round?.spin?.outcome ?? null;
  const top = round?.spin?.top ?? null;
  const slotState: 'idle' | 'running' | 'landed' = !frame || !round?.spin || frame.stage === 'betting' || frame.stage === 'locked'
    ? 'idle' : since(frame, round.revealAt) < (timing?.topSlot ?? 3000) - 500 ? 'running' : 'landed';
  const bonusT = frame && round?.bonusAt ? since(frame, round.bonusAt) : -1;

  // Sound cues, each once per round.
  const stage = frame?.stage ?? null;
  const tickSecond = frame && frame.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : 0;
  const pickOpen = Boolean(frame && round?.pickEndsAt && since(frame, round.pickEndsAt) < 0);
  const tossing = outcome === 'coin' && bonusT >= 2_500;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    if (cue.roundId !== roundId) Object.assign(cue, { roundId, stage: null, slot: slotState, tick: 0, toss: tossing, pick: pickOpen, result: resultShown });
    if (soundReady) {
      if (stage === 'betting' && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'locked' && cue.stage === 'betting') audio.lock();
      if (slotState === 'running' && cue.slot !== 'running') audio.reels();
      if (slotState === 'landed' && cue.slot === 'running') audio.slotLand(Boolean(top?.hit));
      if (stage === 'intro' && cue.stage !== 'intro') audio.bonusIntro();
      if (tossing && !cue.toss) audio.coinToss();
      if (!pickOpen && cue.pick === true && outcome === 'chests') audio.chestOpen();
      if (resultShown && !cue.result) {
        audio.reveal(isBonus(outcome ?? '1'));
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 350);
      }
    }
    Object.assign(cue, { stage, slot: slotState, tick: tickSecond, toss: tossing, pick: pickOpen, result: resultShown });
  }, [roundId, stage, slotState, tickSecond, tossing, pickOpen, resultShown, soundReady, top?.hit, outcome, myStake, myNet]);

  // ---- the table's hands: chips dragged onto spots, stacks moved between spots, the last step taken back ----------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(spot: CrazySpot, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<CrazyState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: crazyKey, exact: true });
    queryClient.setQueryData<CrazySnapshot>(crazyKey, cached => keepNewer(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (spot, value) => stakeRef.current(spot as CrazySpot, value),
    withdraw: betId => applyState(() => cardsApi.crazyWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.crazyMove(operationId, roundId ?? '', change)),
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
          const current = queryClient.getQueryData<CrazySnapshot>(crazyKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Vòng đã đổi, cược chưa được gửi.'); break; }
          const stakes = Object.fromEntries(SPOTS.filter(spot => batch.stakes[spot] > 0).map(spot => [spot, batch.stakes[spot]])) as Partial<CrazyStakes>;
          try {
            const next = await timed(() => cardsApi.crazyBet(operation(current.revision), batch.roundId, stakes));
            queryClient.setQueryData<CrazySnapshot>(crazyKey, cached => keepNewer(cached, next));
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
          const left = { ...previous.stakes };
          for (const spot of SPOTS) left[spot] -= batch.stakes[spot];
          return total(left) > 0 ? { roundId: previous.roundId, stakes: left } : null;
        });
      }
    } finally {
      sendingRef.current = false;
    }
  }, [queryClient, refetchState, toast, recordBet]);

  async function pick(kind: 'chest' | 'flap', value: number) {
    if (!round) return;
    audioRef.current?.chip();
    setLocalPick(previous => ({ ...(previous?.roundId === round.id ? previous : {}), roundId: round.id, [kind]: kind === 'flap' ? (['blue', 'gold', 'purple'] as const)[value] : value }));
    try {
      const { picks } = await cardsApi.crazyPick(round.id, kind, value);
      queryClient.setQueryData<CrazySnapshot>(crazyKey, current => (current && current.round.id === round.id ? { ...current, picks } : current));
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Không chọn được.');
      setLocalPick(null);
    }
  }

  if (query.isError && !data) {
    return <Page title="Crazy Ember" back="/friends/cards/casino" bell={false} className="derby-page crazy-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Crazy Ember. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame || !timing) {
    return <Page title="Crazy Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page crazy-page"><Skeleton height={360} count={2} /></Page>;
  }

  const config = data.config;
  const layout = config.layout;
  const chip = config.chips.includes(chipChoice) ? chipChoice : config.chips[Math.min(1, config.chips.length - 1)] ?? config.minBet;
  const placed = placedStakes(data.bets);
  // On the spots: a stack being moved shows on its new spot at once (betTable.tsx).
  const shownPlaced = table.view(placed);
  const queued = pending && pending.roundId === round.id ? pending.stakes : ZERO;
  const mine = addStakes(placed, queued);
  const betting = frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS;
  const unseenPayout = resultShown ? 0 : myPaid;
  const shownEmber = data.ember - total(queued) - unseenPayout;
  const spendable = data.ember - total(queued);
  const roomLeft = config.maxRoundStake - total(mine);
  const boostFor = (spot: CrazySpot) => (top && top.hit && top.spot === spot && slotState === 'landed' ? top.multiplier : null);
  const stopped = Boolean(round.spin && round.stopAt && frame.now >= Date.parse(round.stopAt));
  const bonusOn = Boolean(outcome && isBonus(outcome) && round.bonusAt && frame.now >= Date.parse(round.bonusAt));
  const picks = {
    chest: localPick?.roundId === round.id && localPick.chest !== undefined ? localPick.chest : data.picks.chest,
    flap: localPick?.roundId === round.id && localPick.flap ? localPick.flap : data.picks.flap,
  };
  const msLeft = round.pickEndsAt && frame.now < Date.parse(round.pickEndsAt) ? Date.parse(round.pickEndsAt) - frame.now : null;
  const canPick = Boolean(outcome && placed[outcome] > 0 && msLeft !== null && msLeft > 200);
  const boost = outcome ? boostFor(outcome) ?? 1 : 1;

  function canAdd(add: CrazyStakes): string | null {
    if (!betting) return 'Đã khóa cược';
    if (total(add) > spendable) return 'Không đủ Ember';
    if (total(add) > roomLeft) return `Tối đa ${formatEmber(config.maxRoundStake)}/vòng`;
    return null;
  }
  function stake(add: CrazyStakes) {
    if (!round || canAdd(add)) return;
    audioRef.current?.unlock();
    audioRef.current?.chip();
    const baseStakes = queueRef.current && queueRef.current.roundId === round.id ? queueRef.current.stakes : ZERO;
    queueRef.current = { roundId: round.id, stakes: addStakes(baseStakes, add) };
    setPending(previous => ({ roundId: round.id, stakes: addStakes(previous && previous.roundId === round.id ? previous.stakes : ZERO, add) }));
    void flush();
  }
  stakeRef.current = (spot, value) => stake({ ...ZERO, [spot]: value });
  function chooseChip(value: number) {
    setChipChoice(value);
    try { localStorage.setItem(CHIP_KEY, String(value)); } catch { /* ignore */ }
    audioRef.current?.chip();
  }
  const one = (spot: CrazySpot): CrazyStakes => ({ ...ZERO, [spot]: chip });
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có cược vòng trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có cược để gấp đôi';

  const stageLabel = frame.stage === 'betting' ? 'Đặt cược'
    : frame.stage === 'locked' ? 'Hết giờ đặt cược'
    : frame.stage === 'slot' ? 'Máy nhân thưởng…'
    : frame.stage === 'spin' ? 'Bánh xe đang quay…'
    : frame.stage === 'next' ? 'Vòng mới sắp mở…' : '';
  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng cược.` : 'Chọn chip rồi bấm vào ô số hoặc ô trò thưởng.'
    : resultShown && outcome ? `Ra ${SPOT_NAME[outcome]}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : stageLabel || (outcome ? `Ra ${SPOT_NAME[outcome]}` : '…');
  const road = (history.data?.rounds ?? []).filter(row => row.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(row => row.roundId !== round.id || resultShown);
  const wheelSpins = round.spin ? [{ startAt: Date.parse(round.revealAt) + timing.topSlot, duration: timing.spin, position: round.spin.segment + round.spin.offset }] : [];

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Crazy Ember" back="/friends/cards/casino" bell={false} width="wide" className="derby-page crazy-page" actions={headerActions}>
    <div className="dby cz">
      <div className="dby__main">
        <section className="cz-stage" data-stage={frame.stage} aria-label="Bánh xe Crazy Ember">
          <span className="dby-pitch__timer" aria-hidden="true"><span style={{ transform: `scaleX(${frame.left})` }} data-hurry={frame.stage === 'betting' && frame.msToLock <= 3_000 || undefined} /></span>
          <TopSlotReels top={top} state={slotState} />
          <div className="cz-arena">
            <div className={`cz-arena__wheel${bonusOn ? ' is-hidden' : ''}`}>
              <SpinningWheel segments={mainSegments(layout.wheel)} spins={wheelSpins} clockOffset={clockOffset} restKey={round.id} onTick={tick} label={stopped && outcome ? `Bánh xe dừng ở ${SPOT_NAME[outcome]}` : 'Bánh xe Crazy Ember'}>
                <div className="cz-hubtext" aria-live="polite">
                  {frame.stage === 'betting' && <><strong data-hurry={frame.msToLock <= 3_000 || undefined}>{(frame.msToLock / 1000).toFixed(1)}</strong><span>{data.crowd.players > 0 ? `${data.crowd.players} người cược` : 'giây'}</span></>}
                </div>
              </SpinningWheel>
              {stageLabel && frame.stage !== 'betting' && <span className="cz-arena__status">{stageLabel}</span>}
              {stopped && outcome && !isBonus(outcome) && <div className="cz-result" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
                <strong>Ô {outcome}{boostFor(outcome) ? ` · ${times(boostFor(outcome)!)}` : ''}</strong>
                <span>Trả 1 ăn {Number(outcome) * (boostFor(outcome) ?? 1)}</span>
                {resultShown && myStake > 0 && <em data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</em>}
              </div>}
              {frame.stage === 'intro' && outcome && isBonus(outcome) && <div className="cz-intro" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
                <BonusIcon spot={outcome} size={44} />
                <span>Trò thưởng</span>
                <strong>{SPOT_NAME[outcome]}</strong>
                <small>{placed[outcome] > 0 ? 'Bạn được chơi!' : 'Bạn xem cùng mọi người'}</small>
              </div>}
            </div>
            {bonusOn && outcome && <div className="cz-arena__bonus">
              <header className="cz-bonus__head" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
                <BonusIcon spot={outcome as BonusSpot} size={20} /><strong>{SPOT_NAME[outcome]}</strong>
                {boost > 1 && <span className="cz-bonus__boost">Máy nhân {times(boost)}</span>}
                {placed[outcome] === 0 && <span className="cz-bonus__watch">Đang xem</span>}
              </header>
              {outcome === 'coin' && round.bonus?.coin && <CoinScene coin={round.bonus.coin} t={bonusT} boost={boost} />}
              {outcome === 'pachinko' && round.bonus?.pachinko && <PachinkoScene script={round.bonus.pachinko} t={bonusT} timing={timing} rows={layout.pachinkoRows} boost={boost} onBounce={bounce} />}
              {outcome === 'chests' && <ChestScene count={layout.chests} grid={round.bonus?.chests?.grid ?? null} myPick={placed.chests > 0 ? picks.chest : null} canPick={canPick} msLeft={msLeft} boost={boost} onPick={index => void pick('chest', index)} />}
              {outcome === 'crazy' && <BigWheelScene segments={bigSegments(layout.bigWheel)} script={round.bonus?.bigWheel ?? null} pickEndsAt={round.pickEndsAt ? Date.parse(round.pickEndsAt) : 0}
                timing={timing} clockOffset={clockOffset} flappers={layout.flappers} myFlap={placed.crazy > 0 ? picks.flap : null} canPick={canPick} msLeft={msLeft} now={frame.now}
                boost={boost} roundId={round.id} onPick={flapper => void pick('flap', layout.flappers.indexOf(flapper))} onTick={tick} />}
              {resultShown && myStake > 0 && <p className="cz-bonus__net" data-tone={myNet > 0 ? 'up' : myNet < 0 ? 'down' : 'flat'}>{signedEmber(myNet)} Ember</p>}
            </div>}
          </div>
        </section>

        <section className="dby-table cz-table" aria-label="Đặt cược">
          <div className="cz-spots">
            {[...NUMBER_SPOTS, ...BONUS_SPOTS].map(spot => {
              const block = canAdd(one(spot));
              return <SpotButton key={spot} spot={spot} placed={shownPlaced[spot]} pending={queued[spot]} chip={chip} disabled={Boolean(block)}
                note={frame.stage === 'betting' ? block : null} boost={boostFor(spot)} outcome={stopped && outcome ? (spot === outcome ? 'win' : 'lose') : null} onBet={() => { if (table.clickAllowed(spot)) stake(one(spot)); }}
                dropOver={table.drag?.over === spot} onStackDown={betting && placed[spot] ? table.beginStack(spot, placed[spot]) : undefined} />;
            })}
          </div>
          <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} onChipDown={betting ? table.beginChip : undefined} />
            <div className="dby-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={!table.canUndo} onClick={() => void table.undo()} title="Rút lại lần đặt hoặc lần chuyển chip gần nhất"><UndoIcon />Hoàn tác</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock)} title={repeatBlock ?? undefined} onClick={() => repeat && stake(repeat)}><Icon name="refresh" size={16} />Đặt lại</button>
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(doubleBlock)} title={doubleBlock ?? undefined} onClick={() => stake(placed)}>×2 Gấp đôi</button>
            </div>
          </div>
          <p className="dby-hint" role="status">{hint}</p>
        </section>
      </div>

      <aside className="dby-side" aria-label="Lịch sử">
        <section className="dby-panel" aria-labelledby="cz-road-title">
          <header className="dby-panel__head"><h2 id="cz-road-title">Kết quả gần đây</h2><span>{road.length} vòng</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <CrazyRoad rows={road} onPick={setFairId} />}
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
            : <CrazyMineList rows={mineRows} loading={history.isLoading} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Crazy Ember" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt cược</strong><span>Trong {Math.round(config.bettingMs / 1000)} giây, chọn chip rồi bấm vào các ô 1, 2, 5, 10 hoặc bốn ô trò thưởng. Đặt được nhiều ô cùng lúc.</span></li>
        <li><strong>Máy nhân thưởng</strong><span>Trước mỗi lượt quay, hai cuộn chọn một ô và một hệ số (2× đến 50×). Khi hai cuộn khớp, ô đó được nhân hệ số trong lượt này.</span></li>
        <li><strong>Bánh xe 54 ô</strong><span>Dừng ở ô số thì trả đúng số đó (1 ăn 5…). Dừng ở ô trò thưởng thì ai cược ô đó được vào chơi, người khác xem cùng.</span></li>
        <li><strong>Bốn trò thưởng</strong><span>Lật Xu Lửa: tung xu hai mặt. Săn Rương: tự chọn một trong 108 rương. Thác Than: viên than rơi qua bảng chốt, ô ×2 nhân đôi cả bảng. Lò Lửa Lớn: chọn một trong ba cờ, ô ×2/×3 nhân rồi quay lại.</span></li>
      </ol>
      <p className="dby-dialog__note">Không có trần trả. Mọi kết quả rút ngẫu nhiên trên máy chủ từ seed của vòng; hash của seed công bố trước khi mở cược, seed mở khi có kết quả.</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <CrazyFairness roundId={fairId} layout={layout} onClose={() => setFairId(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

/** A finished round's seed, hash, stop and multiplier slot, recomputed in the browser. */
function CrazyFairness({ roundId, layout, onClose }: { roundId: string | null; layout: CrazyState['config']['layout']; onClose: () => void }) {
  const [round, setRound] = useState<CrazyRound | null>(null);
  const [check, setCheck] = useState<null | { commitOk: boolean; stopOk: boolean; slotOk: boolean } | 'unsupported'>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.crazyRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed || !loaded.spin) return;
      const result = await verifyRound(loaded, layout.wheel.length, SPOTS, layout.topMultipliers);
      if (cancelled) return;
      if (!result) { setCheck('unsupported'); return; }
      const top = loaded.spin.top;
      setCheck({ commitOk: result.commitOk, stopOk: result.segment === loaded.spin.segment, slotOk: result.top.hit === top.hit && result.top.spot === top.spot && result.top.multiplier === top.multiplier });
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId, layout]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng vòng #${roundId.slice(-6)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {round.spin && <p className="cz-fair__stop">Dừng ở <b style={{ color: SPOT_COLOR[round.spin.outcome] }}>{SPOT_NAME[round.spin.outcome]}</b> (ô số {round.spin.segment + 1}/54) · máy nhân thưởng {SPOT_NAME[round.spin.top.spot]} {times(round.spin.top.multiplier)} {round.spin.top.hit ? '(khớp)' : '(trượt)'}</p>}
      <dl className="dby-facts">
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước vòng)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi có kết quả)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi vòng có kết quả.</span>}</dd></div>
      </dl>
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && check !== 'unsupported' && <ul className="cz-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.stopOk, 'Tính lại ra đúng ô dừng')}
        {line(check.slotOk, 'Tính lại ra đúng máy nhân thưởng')}
      </ul>}
      <p className="dby-dialog__note">Mỗi lần rút là HMAC-SHA256 với khóa là server seed và thông điệp “mã vòng:nhãn:lần”, lấy 32 bit đầu (ô dừng dùng nhãn “segment”, máy nhân thưởng dùng “top-hit”, “top-spot”, “top-mult”). Trò thưởng rút theo cùng cách với nhãn riêng.</p>
    </>}
  </Dialog>;
}
