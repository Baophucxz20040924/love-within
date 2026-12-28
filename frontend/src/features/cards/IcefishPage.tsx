import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { IcefishAudio } from './icefishAudio';
import {
  FISH, HELPERS, SPOTS, SPOT_COLOR, SPOT_NAME, addStakes, compact, fishingAt, formatEmber, icefishFrame, isFish, landedBoost, placedStakes, revealLevel,
  signedEmber, since, spotBoost, times, total, verifyRound, type IcefishCheck, type IcefishSnapshot,
} from './icefishLogic';
import { IcefishLake } from './IcefishLake';
import { FishIcon, IcefishBoard, IcefishDefs, IcefishMineList, IcefishRoad, IcefishSpotCell, IcefishStats, IcefishStrip, SpotIcon, icefishSegments } from './IcefishParts';
import { ShowWheel } from './ShowWheel';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import { DragGhost, UndoIcon, useBetTable } from './betTable';
import type { IcefishRound, IcefishSpot, IcefishStakes, IcefishState } from './icefishTypes';
import './cards.css';
import './derby.css';
import './crazy.css';
import './sicbo.css';
import './gameshow.css';
import './icefish.css';

const icefishKey = ['friends', 'cards', 'icefish'] as const;
const historyKey = [...icefishKey, 'history'] as const;
const CHIP_KEY = 'lw.icefish.chip';
const LAST_CALL_MS = 250;
/** The boosts land one after the other through the boost stage: the leaf, then the fish. */
const LEAF_BOOST_AT = 500;
const FISH_BOOST_AT = 1_500;

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

async function timed<T extends IcefishState>(request: () => Promise<T>): Promise<T & { clockOffset: number }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/** Keep whichever copy of the round shows more: a poll sent before a mark must not cover the boosts, the spin or the result. */
function keepNewer(current: IcefishSnapshot | undefined, next: IcefishSnapshot): IcefishSnapshot {
  if (!current || current.round.id !== next.round.id || revealLevel(next.round) >= revealLevel(current.round)) return next;
  return { ...next, round: current.round };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

export function IcefishPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: icefishKey,
    queryFn: async ({ signal }) => keepNewer(queryClient.getQueryData<IcefishSnapshot>(icefishKey), await timed(() => cardsApi.icefishState(signal))),
    refetchInterval: 2_000,
    staleTime: 0,
  });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.icefishHistory(signal), staleTime: 5_000 });
  const refetchState = query.refetch;

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [pending, setPending] = useState<{ roundId: string; stakes: IcefishStakes } | null>(null);
  const [sideTab, setSideTab] = useState<'round' | 'mine'>('round');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const audioRef = useRef<IcefishAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; stakes: IcefishStakes } | null>(null);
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
    const audio = new IcefishAudio();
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

  // ---- marks: the boosts, the spin, the fishing, the result ----------------------------------------------------------
  const watchRoundId = round && !round.fairness.serverSeed ? round.id : null;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const { round: fresh } = await cardsApi.icefishWatch(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        await queryClient.cancelQueries({ queryKey: icefishKey, exact: true });
        queryClient.setQueryData<IcefishSnapshot>(icefishKey, current => current && current.round.id === fresh.id && revealLevel(fresh) > revealLevel(current.round)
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
  const frame = round ? icefishFrame(round, clockOffset, clientNow) : null;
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
  const boosts = round?.boosts ?? null;
  const boostT = frame && round ? since(frame, round.revealAt) : -1;
  const boostStageOver = Boolean(frame && frame.stage !== 'betting' && frame.stage !== 'locked' && frame.stage !== 'boosts');
  const leafShown = Boolean(boosts && (boostStageOver || boostT >= LEAF_BOOST_AT));
  const fishShown = Boolean(boosts?.fish && (boostStageOver || boostT >= FISH_BOOST_AT));
  const shownBoosts = boosts ? { leaf: boosts.leaf, fish: fishShown ? boosts.fish : null } : null;
  const bonusT = frame && round?.bonusAt ? since(frame, round.bonusAt) : -1;
  const fishing = round?.fishing ?? null;
  const moment = fishing && timing && layout && bonusT >= 0 ? fishingAt(fishing, layout.ladders[fishing.fish], layout.helperCuts, timing, bonusT) : null;

  // Sound cues, each once per round.
  const stage = frame?.stage ?? null;
  const tickSecond = frame && frame.stage === 'betting' ? Math.ceil(frame.msToLock / 1000) : 0;
  const part = moment?.part ?? null;
  const meter = moment?.meter ?? 0;
  const helper = moment?.helper ?? 0;
  const straining = Boolean(moment?.straining);
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !roundId || !stage) return;
    const cue = cues.current;
    if (cue.roundId !== roundId) Object.assign(cue, { roundId, stage: null, tick: 0, leaf: leafShown, fish: fishShown, part, meter, helper, strain: straining, result: resultShown });
    if (soundReady) {
      if (stage === 'betting' && tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (stage === 'locked' && cue.stage === 'betting') audio.lock();
      if (leafShown && !cue.leaf) audio.boost((boosts?.leaf.multiplier ?? 0) >= 7);
      if (fishShown && !cue.fish) audio.boost(true);
      if (stage === 'intro' && cue.stage !== 'intro') audio.bonusIntro();
      if (part === 'lake' && cue.part !== 'lake') window.setTimeout(() => audioRef.current?.plop(), 900);
      if (part === 'bite' && cue.part !== 'bite') window.setTimeout(() => audioRef.current?.bite(), Math.round((timing?.bite ?? 1800) * 0.55));
      if (part === 'reel' && meter !== cue.meter && !straining) audio.reel(Math.min(14, Math.round(Math.log2(Math.max(1, meter)))));
      if (straining && !cue.strain && part === 'reel') audio.strain();
      if (part === 'arrive' && (cue.part !== 'arrive' || cue.helper !== helper)) audio.helper(HELPERS[helper]!.id);
      if ((part === 'catch' || part === 'done') && (cue.part === 'reel' || cue.part === 'arrive')) audio.splash();
      if (resultShown && !cue.result) {
        audio.reveal(Boolean(outcome && isFish(outcome)));
        if (myStake > 0) window.setTimeout(() => (myNet > 0 ? audio.win() : myNet < 0 ? audio.lose() : undefined), 350);
      }
    }
    Object.assign(cue, { stage, tick: tickSecond, leaf: leafShown, fish: fishShown, part, meter, helper, strain: straining, result: resultShown });
  }, [roundId, stage, tickSecond, leafShown, fishShown, boosts, part, meter, helper, straining, timing, resultShown, soundReady, outcome, myStake, myNet]);

  // ---- the table's hands: chips dragged onto spots, stacks moved between spots, the last step taken back ----------
  const bettingOpen = Boolean(frame && frame.stage === 'betting' && frame.msToLock > LAST_CALL_MS);
  const stakeRef = useRef<(spot: IcefishSpot, value: number) => void>(() => undefined);
  const openBetIds = useMemo(() => (data && round ? data.bets.filter(bet => bet.roundId === round.id && bet.status === 'open').map(bet => bet.id) : []), [data, round]);
  const applyState = useCallback(async (request: () => Promise<IcefishState>) => {
    const next = await timed(request);
    // A poll sent before this change must not land after it and put the old stakes back.
    await queryClient.cancelQueries({ queryKey: icefishKey, exact: true });
    queryClient.setQueryData<IcefishSnapshot>(icefishKey, cached => keepNewer(cached, next));
  }, [queryClient]);
  const table = useBetTable({
    roundId,
    open: bettingOpen,
    openBetIds,
    sending: Boolean(pending && pending.roundId === roundId),
    dropChip: (spot, value) => stakeRef.current(spot as IcefishSpot, value),
    withdraw: betId => applyState(() => cardsApi.icefishWithdraw(betId)),
    move: (operationId, change) => applyState(() => cardsApi.icefishMove(operationId, roundId ?? '', change)),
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
          const current = queryClient.getQueryData<IcefishSnapshot>(icefishKey);
          if (!current || current.round.id !== batch.roundId) { toast.error('Vòng đã đổi, cược chưa được gửi.'); break; }
          try {
            const next = await timed(() => cardsApi.icefishBet(operation(current.revision), batch.roundId, compact(batch.stakes)));
            queryClient.setQueryData<IcefishSnapshot>(icefishKey, cached => keepNewer(cached, next));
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
          const left: IcefishStakes = {};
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
    return <Page title="Câu Cá Băng" back="/friends/cards/casino" bell={false} className="derby-page icefish-page">
      <div className="dby-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Câu Cá Băng. Hãy thử lại.'}</p>
        <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame || !timing || !layout) {
    return <Page title="Câu Cá Băng" back="/friends/cards/casino" bell={false} width="wide" className="derby-page icefish-page"><Skeleton height={360} count={2} /></Page>;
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
  const stopped = Boolean(round.spin && round.stopAt && frame.now >= Date.parse(round.stopAt));
  const boost = landedBoost(round);
  const fishOn = Boolean(fishing && outcome && isFish(outcome) && bonusT >= 0);
  const playing = Boolean(outcome && (placed[outcome] ?? 0) > 0);

  function canAdd(add: IcefishStakes): string | null {
    if (!betting) return 'Đã khóa cược';
    if (total(add) > spendable) return 'Không đủ Ember';
    return null;
  }
  function stake(add: IcefishStakes) {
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
  const one = (spot: IcefishSpot): IcefishStakes => ({ [spot]: chip });
  const allFish: IcefishStakes = Object.fromEntries(FISH.map(fish => [fish, chip]));
  const repeat = data.lastStakes && total(mine) === 0 ? data.lastStakes : null;
  const repeatBlock = repeat ? canAdd(repeat) : 'Chưa có cược vòng trước';
  const doubleBlock = total(placed) > 0 ? canAdd(placed) : 'Chưa có cược để gấp đôi';
  const fishBlock = canAdd(allFish);
  const chipBlock = !betting ? 'Đã khóa cược' : chip > spendable ? 'Không đủ Ember' : null;

  const banner = frame.stage === 'locked' ? 'ĐÃ KHÓA CƯỢC'
    : frame.stage === 'boosts' ? 'TĂNG LỰC!'
    : frame.stage === 'next' ? 'VÒNG MỚI SẮP MỞ' : null;
  const hint = frame.stage === 'betting'
    ? total(mine) > 0 ? `Đã đặt ${formatEmber(total(mine))} Ember. Bấm thêm để tăng cược.` : 'Chọn chip rồi bấm vào ô Lá hoặc ô Cá.'
    : resultShown && outcome ? `Ra ${SPOT_NAME[outcome]}${isFish(outcome) && fishing ? ` ${times(fishing.multiplier)}` : boost > 1 ? ` có tăng lực ${times(boost)}` : ''}.${myStake > 0 ? ` ${myNet > 0 ? `Bạn lãi ${formatEmber(myNet)} Ember.` : myNet < 0 ? `Bạn lỗ ${formatEmber(-myNet)} Ember.` : 'Bạn hòa vốn.'}` : ''}`
    : frame.stage === 'spin' ? 'Bánh xe đang quay…'
    : frame.stage === 'fishing' ? 'Đang câu ở Hồ Băng…'
    : banner ?? (outcome ? `Ra ${SPOT_NAME[outcome]}` : '…');
  const road = (history.data?.rounds ?? []).filter(row => row.id !== round.id || resultShown);
  const mineRows = (history.data?.mine ?? []).filter(row => row.roundId !== round.id || resultShown);
  const wheelSpins = round.spin ? [{ startAt: Date.parse(round.spinAt), duration: timing.spin, position: round.spin.segment + round.spin.offset }] : [];
  const seconds = Math.ceil(frame.msToLock / 1000);
  const ring = 2 * Math.PI * 26;

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  return <Page title="Câu Cá Băng" back="/friends/cards/casino" bell={false} width="wide" className="derby-page icefish-page" actions={headerActions}>
    <div className="dby gs if">
      <div className="dby__main">
        <section className="gs-stage if-stage" data-stage={frame.stage} aria-label="Bánh xe Câu Cá Băng">
          <div className="if-stage__sky" aria-hidden="true"><i /><i /><i /></div>
          <div className="gs-hud">
            <span className="gs-badge"><FishIcon fish="red" size={16} />Câu Cá Băng</span>
            <IcefishStrip rows={road} />
          </div>
          <div className={`gs-arena${fishOn ? ' is-bonus' : ''}`}>
            <div className="gs-arena__wheel">
              <ShowWheel theme="ice" segments={icefishSegments(layout.wheel, leafShown ? boosts!.leaf : null, shownBoosts?.fish ?? null)} spins={wheelSpins} clockOffset={clockOffset}
                restKey={round.id} onTick={tick} defs={<IcefishDefs />} winner={stopped && round.spin ? round.spin.segment : null}
                label={stopped && outcome ? `Bánh xe dừng ở ${SPOT_NAME[outcome]}` : 'Bánh xe Câu Cá Băng'}>
                {frame.stage === 'betting'
                  ? <div className="gs-hubtime"><strong data-hurry={frame.msToLock <= 3_000 || undefined}>{seconds}</strong><span>giây</span></div>
                  : stopped && outcome ? <div className="gs-hubtime"><SpotIcon spot={outcome} size={34} /></div>
                  : <div className="gs-hubtime"><FishIcon fish="blue" size={30} /></div>}
              </ShowWheel>
            </div>
            {fishOn && fishing && <div className="gs-arena__bonus">
              <IcefishLake fishing={fishing} ladder={layout.ladders[fishing.fish]} cuts={layout.helperCuts} timing={timing} t={bonusT} playing={playing} />
            </div>}
            {stopped && outcome && !isFish(outcome) && <div className="gs-result" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
              <SpotIcon spot={outcome} size={34} />
              <strong>{SPOT_NAME[outcome]}{boost > 1 ? ` · ${times(boost)}` : ''}</strong>
              <span>Trả {formatEmber(layout.leafPays * boost)} ăn 1</span>
            </div>}
            {frame.stage === 'intro' && outcome && isFish(outcome) && <div className="gs-intro" style={{ '--tone': SPOT_COLOR[outcome] } as CSSProperties}>
              <FishIcon fish={outcome} size={58} />
              <strong>{SPOT_NAME[outcome].toUpperCase()}!</strong>
              <span>{layout.ranges[outcome] ? `${times(layout.ranges[outcome][0] * boost)} – ${times(layout.ranges[outcome][1] * boost)}` : ''}{boost > 1 ? ` · đã nhân ${times(boost)}` : ''}</span>
              <small>{playing ? 'Bạn được câu!' : 'Bạn xem cùng mọi người'}</small>
            </div>}
          </div>
          {frame.stage === 'betting' && <div className="gs-timer" data-hurry={frame.msToLock <= 3_000 || undefined} aria-live="off">
            <svg viewBox="0 0 60 60" aria-hidden="true"><circle cx="30" cy="30" r="26" className="gs-timer__track" /><circle cx="30" cy="30" r="26" className="gs-timer__ring" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - frame.left) }} /></svg>
            <span><b>{seconds}</b><small>ĐẶT CƯỢC</small></span>
          </div>}
          {banner && <div className="gs-banner" key={banner}>{banner}</div>}
          {frame.stage === 'boosts' && boosts && <ol className="gs-boosts" aria-label="Tăng lực vòng này">
            {leafShown && <li style={{ '--tone': SPOT_COLOR[layout.wheel[boosts.leaf.segment]!] } as CSSProperties}><SpotIcon spot={layout.wheel[boosts.leaf.segment]!} size={18} />Một ô {SPOT_NAME[layout.wheel[boosts.leaf.segment]!]}<b>{times(boosts.leaf.multiplier)}</b></li>}
            {fishShown && boosts.fish && <li style={{ '--tone': SPOT_COLOR[boosts.fish.fish] } as CSSProperties}><FishIcon fish={boosts.fish.fish} size={18} />Mọi ô {SPOT_NAME[boosts.fish.fish]}<b>{times(boosts.fish.multiplier)}</b></li>}
          </ol>}
          {resultShown && myStake > 0 && myNet > 0 && <div className="gs-win" key={`win-${round.id}`}><small>BẠN THẮNG</small><strong>{signedEmber(myNet)}</strong><span>Ember</span></div>}
        </section>

        <section className="dby-table gs-table if-table" aria-label="Bàn cược">
          <IcefishBoard cell={spot => <IcefishSpotCell key={spot} spot={spot} placed={shownPlaced[spot] ?? 0} pending={queued[spot] ?? 0} chip={chip} disabled={Boolean(chipBlock)}
            note={frame.stage === 'betting' ? chipBlock : null} boost={spotBoost(spot, shownBoosts, layout.wheel)} range={isFish(spot) ? layout.ranges[spot] : null}
            outcome={stopped && outcome ? (spot === outcome ? 'win' : 'lose') : null}
            onBet={() => { if (table.clickAllowed(spot)) stake(one(spot)); }}
            dropOver={table.drag?.over === spot} onStackDown={betting && placed[spot] ? table.beginStack(spot, placed[spot]!) : undefined} />} />
          <button type="button" className="if-allfish" disabled={Boolean(fishBlock)} title={fishBlock ?? `Mỗi cá ${formatEmber(chip)} Ember`} onClick={() => stake(allFish)}>
            <span>{FISH.map(fish => <FishIcon key={fish} fish={fish} size={18} />)}</span>Cả 3 cá<small>{formatEmber(chip * 3)} Ember</small>
          </button>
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
        <section className="dby-panel" aria-labelledby="if-road-title">
          <header className="dby-panel__head"><h2 id="if-road-title">Kết quả gần đây</h2><span>{road.length} vòng</span></header>
          {history.isLoading ? <p className="dby-muted">Đang tải…</p> : <IcefishRoad rows={road} onPick={setFairId} />}
          <IcefishStats rows={road} wheel={layout.wheel} />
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
            : <IcefishMineList rows={mineRows} loading={history.isLoading} />}
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Câu Cá Băng" onClose={() => setHelpOpen(false)}>
      <ol className="dby-steps">
        <li><strong>Đặt cược</strong><span>Trong {Math.round(config.bettingMs / 1000)} giây, chọn chip rồi bấm vào ô. Lá 1 và Lá 2 trả 1 ăn 1. Ba ô Cá mở trò câu cá; nút "Cả 3 cá" đặt một chip lên mỗi cá. Không giới hạn mức cược.</span></li>
        <li><strong>Bánh xe 53 ô</strong><span>23 ô Lá 1, 23 ô Lá 2, 4 ô Cá Xanh, 2 ô Cá Cam và 1 ô Cá Đỏ.</span></li>
        <li><strong>Tăng lực</strong><span>Hết giờ cược, một ô Lá nhận {layout.leafBoosts.map(times).join(', ')}: dừng đúng ô đó thì Lá trả theo hệ số đó ăn 1. Khoảng một nửa số vòng, mọi ô của một loại cá nhận {times(layout.fishBoosts[0]!)} tới {times(layout.fishBoosts[layout.fishBoosts.length - 1]!)}, nhân vào con cá câu được.</span></li>
        <li><strong>Hồ Băng</strong><span>Bánh xe dừng ở ô Cá thì cả phòng ra hồ băng. Một con cá cắn câu và được kéo lên, hệ số tăng dần và chốt khi cá ra khỏi nước. Cá càng to càng cần người giúp: từ {times(layout.helperCuts[0]!)} đổi cần lớn, từ {times(layout.helperCuts[1]!)} gọi cần cẩu, từ {times(layout.helperCuts[2]!)} trực thăng, từ {times(layout.helperCuts[3]!)} robot, từ {times(layout.helperCuts[4]!)} UFO. Cá Xanh {times(layout.ranges.blue[0])}–{times(layout.ranges.blue[1])}, Cá Cam {times(layout.ranges.orange[0])}–{times(layout.ranges.orange[1])}, Cá Đỏ {times(layout.ranges.red[0])}–{times(layout.ranges.red[1])}. Ai cược loại cá đó cũng nhận cùng hệ số.</span></li>
      </ol>
      <p className="dby-dialog__note">Không có trần trả. Mọi kết quả rút ngẫu nhiên trên máy chủ từ seed của vòng; hash của seed công bố trước khi mở cược, seed mở khi có kết quả.</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <IcefishFairness roundId={fairId} wheel={layout.wheel} onClose={() => setFairId(null)} />
    <DragGhost drag={table.drag} chips={config.chips} />
  </Page>;
}

/** A finished round's seed, hash, stop, boosts and fish, recomputed in the browser. */
function IcefishFairness({ roundId, wheel, onClose }: { roundId: string | null; wheel: readonly IcefishSpot[]; onClose: () => void }) {
  const [round, setRound] = useState<IcefishRound | null>(null);
  const [check, setCheck] = useState<null | { commitOk: boolean; stopOk: boolean; boostsOk: boolean; fishOk: boolean | null } | 'unsupported'>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.icefishRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed || !loaded.spin || !loaded.boosts) return;
      const result: IcefishCheck | null = await verifyRound(loaded, wheel);
      if (cancelled) return;
      if (!result) { setCheck('unsupported'); return; }
      setCheck({
        commitOk: result.commitOk, stopOk: result.segment === loaded.spin.segment,
        boostsOk: JSON.stringify(result.leaf) === JSON.stringify(loaded.boosts.leaf) && JSON.stringify(result.fish) === JSON.stringify(loaded.boosts.fish),
        fishOk: loaded.fishing ? JSON.stringify(result.school) === JSON.stringify(loaded.fishing.school) && result.caught === loaded.fishing.caught : null,
      });
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId, wheel]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng vòng #${roundId.slice(-6)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {round.spin && <p className="gs-fair__result" style={{ '--tone': SPOT_COLOR[round.spin.outcome] } as CSSProperties}>
        Dừng ở ô {round.spin.segment + 1}/{wheel.length}: <strong>{SPOT_NAME[round.spin.outcome]}</strong>{landedBoost(round) > 1 ? ` · tăng lực ${times(landedBoost(round))}` : ''}
      </p>}
      {round.boosts && <ul className="gs-fair__list">
        <li>Tăng lực Lá: ô {round.boosts.leaf.segment + 1} ({SPOT_NAME[wheel[round.boosts.leaf.segment]!]}) <b>{times(round.boosts.leaf.multiplier)}</b></li>
        <li>Tăng lực Cá: {round.boosts.fish ? <>{SPOT_NAME[round.boosts.fish.fish]} <b>{times(round.boosts.fish.multiplier)}</b></> : 'không có'}</li>
      </ul>}
      {round.fishing && <p className="dby-muted">Đàn cá: {round.fishing.school.map((value, index) => (index === round.fishing!.caught ? `[${times(value)}]` : times(value))).join(' · ')} → {times(round.fishing.multiplier)}</p>}
      <dl className="dby-facts">
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước vòng)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi có kết quả)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi vòng có kết quả.</span>}</dd></div>
      </dl>
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && check !== 'unsupported' && <ul className="sb-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.stopOk, 'Tính lại ra đúng ô bánh xe dừng')}
        {line(check.boostsOk, 'Tính lại ra đúng các tăng lực')}
        {check.fishOk !== null && line(check.fishOk, 'Tính lại ra đúng đàn cá và con cắn câu')}
      </ul>}
      <p className="dby-dialog__note">Mỗi lần rút là HMAC-SHA256 với khóa là server seed và thông điệp “mã vòng:nhãn:lần”, lấy 32 bit đầu. Ô dừng dùng nhãn “segment”, tăng lực dùng “leaf-boost-segment”, “leaf-boost”, “fish-boost”, “fish-boost-fish” và “fish-boost-mult”; trò câu dùng “fish-school”, “fish-caught” và “fish-reach”.</p>
    </>}
  </Dialog>;
}
