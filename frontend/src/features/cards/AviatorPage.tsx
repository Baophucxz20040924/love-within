import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { SegmentedControl } from '../../components/SegmentedControl';
import { Page, Skeleton } from '../../components/StatusViews';
import { Switch } from '../../components/Switch';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { AviatorStage } from './AviatorStage';
import {
  estimatePayout, flightFrame, formatEmber, formatMultiplier, isActiveBet, multiplierTone, seedMatchesCommit,
  type AviatorSnapshot, type FlightPhase,
} from './aviatorFlight';
import { shortEmber } from './derbyLogic';
import type { AviatorBet, AviatorCashout, AviatorRound, AviatorState } from './aviatorTypes';
import { AviatorAudio } from './aviatorAudio';
import { chipLabel } from './derbyLogic';
// The dark Ember Duel shell lives in cards.css; import it so a direct visit or refresh matches the hub.
import './cards.css';
import './aviator.css';

const aviatorKey = ['friends', 'cards', 'aviator'] as const;
const historyKey = [...aviatorKey, 'history'] as const;
const quickAmounts = [10, 50, 100, 1_000, 10_000, 100_000, 500_000];
/** Digits of the largest whole number the browser and the server count exactly. */
const AMOUNT_DIGITS = 16;
const MIN_AUTO_CASHOUT = 1.01;

type HistoryRound = AviatorRound & { bets: AviatorBet[] };
type SideTab = 'live' | 'mine' | 'rounds';
const NO_CASHOUTS: AviatorCashout[] = [];
interface QueuedBet { amount: number; autoCashout: number | null; afterRoundId: string }
interface WinFlash { betId: string; multiplier: number; payout: number }

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

/** Attach the server/browser clock difference, measured around the request like a tiny NTP exchange. */
async function timed(request: () => Promise<AviatorState>): Promise<AviatorSnapshot> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, clockOffset: Date.parse(state.round.serverNow) - (sentAt + receivedAt) / 2 };
}

/**
 * A crashed round never flies again: a snapshot the server took before the crash (a poll, a bet or a cash
 * out answered just before it) keeps its bets and balance but not its "running" round.
 */
function keepLanding(current: AviatorSnapshot | undefined, next: AviatorSnapshot): AviatorSnapshot {
  if (!current || current.round.id !== next.round.id || current.round.phase !== 'crashed' || next.round.phase === 'crashed') return next;
  return { ...next, round: current.round };
}

const shortId = (id: string) => `#${id.slice(-6)}`;
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
/** One tap on − or +: 1 below 10, 5 below 100, then 10 from 100, 100 from 1.000, 1.000 from 10.000 and so on. */
const amountStep = (value: number) => value < 10 ? 1 : value < 100 ? 5 : 10 ** (String(Math.floor(value)).length - 2);
const autoStep = (value: number) => value < 10 ? 0.1 : 1;
const reducedMotionQuery = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function AviatorPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  // The server owns the round and the crash point. Snapshots arrive faster while the plane flies
  // (also when the last one still says "waiting" but take-off time has passed); between them the
  // stage extrapolates the public curve. The crash itself comes through the landing watch below.
  const query = useQuery({
    queryKey: aviatorKey,
    queryFn: async ({ signal }) => keepLanding(queryClient.getQueryData<AviatorSnapshot>(aviatorKey), await timed(() => cardsApi.aviatorState(signal))),
    refetchInterval: current => {
      const snapshot = current.state.data;
      if (!snapshot) return 2_000;
      const airborne = snapshot.round.phase === 'running'
        || (snapshot.round.phase === 'waiting' && Date.now() + snapshot.clockOffset >= Date.parse(snapshot.round.startAt));
      return airborne ? 800 : 2_000;
    },
    refetchIntervalInBackground: true,
    staleTime: 0,
  });
  const history = useQuery({
    queryKey: historyKey,
    queryFn: ({ signal }) => cardsApi.aviatorHistory(signal),
    staleTime: 5_000,
    refetchInterval: 30_000,
  });

  const [amount, setAmount] = useState('10');
  const [autoOn, setAutoOn] = useState(false);
  const [autoValue, setAutoValue] = useState('2.00');
  const [busy, setBusy] = useState(false);
  const [queued, setQueued] = useState<QueuedBet | null>(null);
  const [win, setWin] = useState<WinFlash | null>(null);
  const [sideTab, setSideTab] = useState<SideTab>('live');
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairRound, setFairRound] = useState<AviatorRound | null>(null);
  const [stripOpen, setStripOpen] = useState(false);
  const [clientNow, setClientNow] = useState(() => Date.now());
  const [reducedMotion, setReducedMotion] = useState(reducedMotionQuery);
  const placingQueued = useRef(false);
  const seenBets = useRef<Set<string> | null>(null);
  const offsetRef = useRef<number | null>(null);
  const audioRef = useRef<AviatorAudio | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  /** What the sound layer last reacted to, so each beep, take-off, crash and jump plays once. */
  const soundState = useRef<{ roundId: string | null; phase: FlightPhase | null; beeped: number; jumpRound: string | null; jumps: Set<string> | null }>({ roundId: null, phase: null, beeped: 0, jumpRound: null, jumps: null });

  const data = query.data;
  const round = data?.round;

  // Smooth the measured clock offset so the multiplier does not twitch on every poll.
  const sample = data?.clockOffset;
  const clockOffset = useMemo(() => {
    if (sample === undefined) return offsetRef.current ?? 0;
    const previous = offsetRef.current;
    const next = previous === null || Math.abs(sample - previous) > 750 ? sample : previous + (sample - previous) * 0.25;
    offsetRef.current = next;
    return next;
  }, [sample]);

  useEffect(() => {
    const timer = window.setInterval(() => setClientNow(Date.now()), 200);
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotion = () => setReducedMotion(Boolean(media?.matches));
    media?.addEventListener?.('change', onMotion);
    return () => {
      window.clearInterval(timer);
      media?.removeEventListener?.('change', onMotion);
    };
  }, []);

  // Ask the server again right at take-off and when the cooldown ends, instead of waiting for the next poll.
  const boundary = round ? (round.phase === 'waiting' ? round.startAt : round.phase === 'crashed' ? round.phaseEndsAt : null) : null;
  useEffect(() => {
    if (!boundary) return;
    const delay = Date.parse(boundary) - clockOffset - Date.now() + 80;
    if (delay < 0 || delay > 120_000) return;
    const timer = window.setTimeout(() => void query.refetch(), delay);
    return () => window.clearTimeout(timer);
  }, [boundary, clockOffset, query.refetch]);

  // The crash itself does not wait for a poll: a landing watch is held open on the round, and the server
  // answers the moment the plane crashes. Polls in between still bring cash outs and the balance.
  const watchRoundId = round && round.phase !== 'crashed' ? round.id : null;
  const refetchState = query.refetch;
  useEffect(() => {
    if (!watchRoundId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const watch = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const result = await cardsApi.aviatorLanding(watchRoundId, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.landed || !result.round) {
          // Normally the server held the request for 25 s; one that came back at once (a restart) waits a moment.
          retry = window.setTimeout(() => void watch(), Date.now() - sentAt < 1_000 ? 1_000 : 0);
          return;
        }
        const landed = result.round;
        // A poll sent before the crash would still say "running"; drop it so it cannot put the plane back in the air.
        await queryClient.cancelQueries({ queryKey: aviatorKey, exact: true });
        queryClient.setQueryData<AviatorSnapshot>(aviatorKey, current => current && current.round.id === landed.id && current.round.phase !== 'crashed'
          ? { ...current, round: landed }
          : current);
        // Settled bets, the balance and the revealed seed.
        void refetchState();
      } catch {
        // Polling still shows the crash; try again shortly.
        if (!controller.signal.aborted) retry = window.setTimeout(() => void watch(), 1_500);
      }
    };
    void watch();
    return () => {
      controller.abort();
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [watchRoundId, queryClient, refetchState]);

  // Fresh crash points for the strip as soon as a round ends.
  const crashedRoundId = round?.phase === 'crashed' ? round.id : null;
  useEffect(() => {
    if (crashedRoundId) void queryClient.invalidateQueries({ queryKey: historyKey });
  }, [crashedRoundId, queryClient]);

  // Celebrate cash outs that happen while the page is open (manual or automatic), once per bet.
  useEffect(() => {
    if (!data) return;
    if (!seenBets.current) {
      seenBets.current = new Set(data.bets.filter(bet => bet.status === 'cashed_out').map(bet => bet.id));
      return;
    }
    for (const bet of data.bets) {
      if (bet.status !== 'cashed_out' || seenBets.current.has(bet.id)) continue;
      seenBets.current.add(bet.id);
      setWin({ betId: bet.id, multiplier: bet.cashoutMultiplier ?? 1, payout: bet.payout });
    }
  }, [data]);
  useEffect(() => {
    if (!win) return;
    const timer = window.setTimeout(() => setWin(null), 3_200);
    return () => window.clearTimeout(timer);
  }, [win]);

  const frame = round ? flightFrame(round, clockOffset, clientNow) : null;
  const phase: FlightPhase = frame?.phase ?? 'preparing';
  const activeBet = data?.bets.find(isActiveBet) ?? null;
  const settledBet = data && !activeBet ? [...data.bets].reverse().find(bet => bet.status === 'cashed_out' || bet.status === 'lost') ?? null : null;
  const stake = Number(amount);
  const stakeValid = Number.isSafeInteger(stake) && stake >= 1;
  const autoTarget = autoOn ? Number(autoValue) : null;
  const autoValid = autoTarget === null || (Number.isFinite(autoTarget) && autoTarget >= MIN_AUTO_CASHOUT);
  const short = Boolean(data && stakeValid && stake > data.ember);

  // ---- sound ----------------------------------------------------------------------------------------------------
  useEffect(() => {
    const audio = new AviatorAudio();
    audioRef.current = audio;
    setMuted(audio.muted);
    // Browsers only start audio from a gesture: the first tap or key on the page turns sound on.
    const unlock = () => {
      audio.unlock();
      window.setTimeout(() => setSoundReady(audio.unlocked), 60);
    };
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

  // Phase sounds: countdown pips in the last five seconds, the engine while flying, the fly-away on crash.
  const soundPhase = frame?.phase ?? null;
  const soundRoundId = round?.id ?? null;
  const countdownSecond = frame && frame.phase === 'waiting' ? Math.ceil(frame.remainingMs / 1000) : 0;
  const flightMultiplier = frame?.phase === 'running' ? frame.multiplier : 1;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !soundReady || !soundPhase || !soundRoundId) return;
    const state = soundState.current;
    const newRound = state.roundId !== soundRoundId;
    if (newRound) { state.roundId = soundRoundId; state.beeped = 0; }
    const previous = newRound ? null : state.phase;
    state.phase = soundPhase;
    if (soundPhase === 'waiting') {
      audio.stopJet(true);
      if (countdownSecond >= 1 && countdownSecond <= 5 && state.beeped !== countdownSecond) {
        state.beeped = countdownSecond;
        audio.countdown(countdownSecond);
      }
    } else if (soundPhase === 'running') {
      // Also covers opening the page mid-flight: the engine joins in without a take-off from the ground.
      audio.startJet();
      audio.setJet(flightMultiplier);
    } else if (soundPhase === 'crashed') {
      if (previous === 'running') audio.flyAway();
      else audio.stopJet(true);
    } else {
      audio.stopJet(true);
    }
  }, [soundReady, soundPhase, soundRoundId, countdownSecond, flightMultiplier]);

  // A parachutist for every new cash out in the shared round; the ones already there when the page opened stay quiet.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !round) return;
    const state = soundState.current;
    const cashouts = data?.crowd?.cashouts ?? NO_CASHOUTS;
    if (state.jumpRound !== round.id || !state.jumps) {
      const fresh = state.jumpRound !== null && state.jumps !== null;
      state.jumpRound = round.id;
      state.jumps = new Set(fresh ? [] : cashouts.map(cashout => cashout.id));
    }
    for (const cashout of cashouts) {
      if (state.jumps.has(cashout.id)) continue;
      state.jumps.add(cashout.id);
      if (soundReady) audio.parachute(cashout.me);
    }
  }, [data?.crowd?.cashouts, round, soundReady]);

  function toggleMute() {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.setMuted(next);
    if (!next) { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); }
    setMuted(next);
  }

  async function place(betAmount: number, autoCashout: number | null) {
    const current = queryClient.getQueryData<AviatorSnapshot>(aviatorKey);
    if (!current || current.round.phase !== 'waiting') return false;
    setBusy(true);
    try {
      await queryClient.cancelQueries({ queryKey: aviatorKey, exact: true });
      const next = await timed(() => cardsApi.aviatorBet(operation(current.revision), current.round.id, betAmount, autoCashout));
      queryClient.setQueryData<AviatorSnapshot>(aviatorKey, cached => keepLanding(cached, next));
      audioRef.current?.betPlaced();
      return true;
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Không đặt được cược.');
      void query.refetch();
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function cashout(bet: AviatorBet) {
    const current = queryClient.getQueryData<AviatorSnapshot>(aviatorKey);
    if (!current || busy || bet.status !== 'open') return;
    setBusy(true);
    try {
      await queryClient.cancelQueries({ queryKey: aviatorKey, exact: true });
      const next = await timed(() => cardsApi.aviatorCashout(operation(current.revision), bet.id, current.round.id));
      queryClient.setQueryData<AviatorSnapshot>(aviatorKey, cached => keepLanding(cached, next));
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Cash out không thành công.');
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  function validInput(): boolean {
    if (!stakeValid || !autoValid) {
      toast.error(!stakeValid ? 'Nhập số Ember hợp lệ.' : `Mốc auto cash out phải từ ${formatMultiplier(MIN_AUTO_CASHOUT)}.`);
      return false;
    }
    if (short) {
      toast.error('Bạn không đủ Ember cho mức cược này.');
      return false;
    }
    return true;
  }

  function onMainAction() {
    if (!data || !round || busy) return;
    if (queued) { setQueued(null); return; }
    if (activeBet) {
      if (phase === 'running' && activeBet.status === 'open') void cashout(activeBet);
      return;
    }
    if (!validInput()) return;
    if (phase === 'waiting') void place(stake, autoTarget);
    else setQueued({ amount: stake, autoCashout: autoTarget, afterRoundId: round.id });
  }

  // A bet made mid-flight waits for the next round, as in other crash games.
  useEffect(() => {
    if (!queued || !data || placingQueued.current) return;
    const ready = data.round.phase === 'waiting' && data.round.id !== queued.afterRoundId && phase === 'waiting' && (frame?.remainingMs ?? 0) > 400;
    if (!ready || data.bets.some(isActiveBet)) return;
    placingQueued.current = true;
    void place(queued.amount, queued.autoCashout).finally(() => {
      placingQueued.current = false;
      setQueued(null);
    });
  });

  const rounds = history.data?.rounds ?? [];
  const cashouts = data?.crowd?.cashouts ?? NO_CASHOUTS;
  const announce = phase === 'waiting' ? 'Đang mở cược cho vòng mới.' : phase === 'running' ? 'Máy bay đã cất cánh.' : phase === 'crashed' && round ? `Máy bay đã rơi tại ${formatMultiplier(round.crashMultiplier ?? round.currentMultiplier)}.` : 'Đang chuẩn bị vòng mới.';
  const headerActions = <>
    <button type="button" className={`avx-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="avx-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    {data && <span className="avx-balance"><Icon name="coins" size={16} /><strong>{formatEmber(data.ember)}</strong><span>Ember</span></span>}
  </>;

  if (query.isError && !data) {
    return <Page title="Ember Aviator" back="/friends/cards" bell={false} className="aviator-page">
      <div className="avx-error" role="alert">
        <p>Không tải được vòng chơi. Hãy thử lại.</p>
        <button type="button" className="avx-btn avx-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !frame) {
    return <Page title="Ember Aviator" back="/friends/cards" bell={false} width="wide" className="aviator-page"><Skeleton height={300} count={2} /></Page>;
  }

  return <Page title="Ember Aviator" back="/friends/cards" bell={false} width="wide" className="aviator-page" actions={headerActions}>
    <div className="avx">
      <div className="avx__main">
        <section className={`avx-game${stripOpen ? ' is-strip-open' : ''}`} aria-label="Vòng bay chung">
          <div className="avx-strip">
            <div className="avx-strip__list" aria-label="Hệ số các vòng gần đây">
              {rounds.length === 0 && <span className="avx-strip__empty">Chưa có vòng nào kết thúc.</span>}
              {rounds.map(item => {
                const value = item.crashMultiplier ?? item.currentMultiplier;
                return <button type="button" key={item.id} className={`avx-pill avx-pill--${multiplierTone(value)}`} onClick={() => setFairRound(item)} aria-label={`Vòng ${shortId(item.id)} rơi tại ${formatMultiplier(value)}. Xem kiểm chứng`}>{formatMultiplier(value)}</button>;
              })}
            </div>
            <button type="button" className="avx-strip__toggle" aria-expanded={stripOpen} aria-label={stripOpen ? 'Thu gọn lịch sử hệ số' : 'Mở rộng lịch sử hệ số'} onClick={() => setStripOpen(open => !open)}>
              <Icon name="clock" size={16} /><Icon name={stripOpen ? 'x' : 'list'} size={14} />
            </button>
          </div>
          <AviatorStage round={round} clockOffset={clockOffset} phase={phase} reducedMotion={reducedMotion}
            cashouts={cashouts} players={data.crowd?.players ?? 0}
            waitingHint={activeBet ? `Đã đặt ${formatEmber(activeBet.amount)} Ember · chờ cất cánh` : queued ? 'Cược của bạn đang được gửi…' : 'Đặt cược ngay'}>
            {win && <div className="avx-win" role="status">
              <span>Cash out thành công</span>
              <strong>{formatMultiplier(win.multiplier)}</strong>
              <em>+{formatEmber(win.payout)} Ember</em>
            </div>}
            {query.isError && <span className="avx-stage__offline">Đang kết nối lại…</span>}
          </AviatorStage>
          <p className="visually-hidden" aria-live="polite">{announce}</p>
        </section>

        <BetPanel
          phase={phase} round={round} clockOffset={clockOffset} busy={busy} queued={queued}
          activeBet={activeBet} settledBet={settledBet} ember={data.ember}
          amount={amount} onAmount={setAmount} short={short}
          autoOn={autoOn} onAutoOn={setAutoOn} autoValue={autoValue} onAutoValue={setAutoValue} autoValid={autoValid}
          onMain={onMainAction}
        />

        <div className="avx-fair">
          <Icon name="shield" size={16} />
          <span className="avx-fair__text">Minh bạch, có thể kiểm chứng<span className="avx-fair__hash"> · Hash vòng {shortId(round.id)}: <code>{round.fairness.seedCommit.slice(0, 10)}…{round.fairness.seedCommit.slice(-6)}</code></span></span>
          <button type="button" className="avx-link" onClick={() => setFairRound(round)}>Kiểm chứng</button>
        </div>
      </div>

      <aside className="avx-side" aria-label="Cược và lịch sử">
        <SegmentedControl<SideTab>
          mode="tabs" ariaLabel="Danh sách" value={sideTab} onChange={setSideTab}
          options={[
            { value: 'live', label: 'Vòng này', id: 'avx-tab-live', panelId: 'avx-panel-live' },
            { value: 'mine', label: 'Của tôi', id: 'avx-tab-mine', panelId: 'avx-panel-mine' },
            { value: 'rounds', label: 'Lịch sử', id: 'avx-tab-rounds', panelId: 'avx-panel-rounds' },
          ]}
        />
        {sideTab === 'live'
          ? <LiveCrowd id="avx-panel-live" labelledBy="avx-tab-live" phase={phase} players={data.crowd?.players ?? 0} cashouts={cashouts} />
          : sideTab === 'mine'
          ? <MyBets id="avx-panel-mine" labelledBy="avx-tab-mine" rounds={rounds} current={round} currentBets={data.bets} loading={history.isLoading} />
          : <RoundList id="avx-panel-rounds" labelledBy="avx-tab-rounds" rounds={rounds} loading={history.isLoading} onVerify={setFairRound} />}
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Ember Aviator" onClose={() => setHelpOpen(false)}>
      <ol className="avx-steps">
        <li><strong>Đặt cược</strong><span>Chọn số Ember (không giới hạn, chỉ cần đủ số dư) rồi bấm Đặt cược trong lúc đếm ngược. Nếu máy bay đang bay, cược sẽ tự vào vòng kế tiếp.</span></li>
        <li><strong>Theo dõi</strong><span>Khi máy bay cất cánh, hệ số tăng dần từ 1.00x. Mọi người chơi cùng một vòng.</span></li>
        <li><strong>Cash out</strong><span>Bấm Cash out trước khi máy bay rơi để nhận số Ember đã cược nhân hệ số. Bật Auto cash out để hệ thống tự chốt tại mốc bạn chọn.</span></li>
      </ol>
      <p className="avx-dialog__note">Khi ai đó cash out, một người nhảy dù rời máy bay và cắm cờ ghi hệ số ngay tại điểm đó trên đường bay. Bạn bè của bạn trong Dark Within hiện tên, người chơi khác được ẩn danh.</p>
      <p className="avx-dialog__note">Mỗi vòng nhận một cược cho mỗi người chơi. Kết quả do máy chủ quyết định: seed hash được công bố trước vòng, seed được mở sau khi vòng kết thúc để bạn tự kiểm chứng.</p>
      <p className="avx-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p>
    </Dialog>
    <FairnessDialog round={fairRound} onClose={() => setFairRound(null)} />
  </Page>;
}

interface BetPanelProps {
  phase: FlightPhase;
  round: AviatorRound;
  clockOffset: number;
  busy: boolean;
  queued: QueuedBet | null;
  activeBet: AviatorBet | null;
  settledBet: AviatorBet | null;
  ember: number;
  amount: string;
  onAmount: (value: string) => void;
  short: boolean;
  autoOn: boolean;
  onAutoOn: (value: boolean) => void;
  autoValue: string;
  onAutoValue: (value: string) => void;
  autoValid: boolean;
  onMain: () => void;
}

function BetPanel(props: BetPanelProps) {
  const { phase, round, clockOffset, busy, queued, activeBet, settledBet, ember, amount, onAmount, short, autoOn, onAutoOn, autoValue, onAutoValue, autoValid, onMain } = props;
  const amountId = useId();
  const autoId = useId();
  const stake = Number(amount) || 0;
  const locked = Boolean(activeBet || queued);
  const allIn = stake > 0 && stake === ember;
  const shortNow = short && !locked;
  const setStake = (value: number) => onAmount(String(Math.max(1, Math.min(Math.max(1, ember), Math.round(value)))));
  const setAuto = (value: number) => onAutoValue(Math.max(MIN_AUTO_CASHOUT, Math.round(value * 100) / 100).toFixed(2));

  let tone: 'bet' | 'cancel' | 'cashout' | 'placed' = 'bet';
  let title = 'Đặt cược';
  let detail: ReactNode = <ButtonAmount value={stake} />;
  let disabled = busy || (!locked && (short || stake < 1 || !autoValid));
  if (queued) {
    tone = 'cancel';
    title = 'Huỷ';
    detail = 'Chờ vòng sau';
    disabled = busy;
  } else if (activeBet && phase === 'running' && activeBet.status === 'open') {
    tone = 'cashout';
    title = 'Cash out';
    detail = <><LivePayout amount={activeBet.amount} round={round} clockOffset={clockOffset} /> Ember</>;
  } else if (activeBet) {
    tone = 'placed';
    disabled = true;
    if (phase === 'crashed' || phase === 'preparing') {
      title = 'Đang chốt kết quả…';
      detail = <ButtonAmount value={activeBet.amount} />;
    } else {
      title = activeBet.status === 'pending' ? 'Đang xác nhận…' : 'Đã đặt';
      detail = phase === 'running' ? 'Đang cất cánh…' : 'Chờ cất cánh';
    }
  }
  const nextRound = tone === 'bet' && phase !== 'waiting';
  if (busy && !queued) detail = tone === 'cashout' ? 'Đang chốt…' : 'Đang gửi…';

  let status: ReactNode = phase === 'waiting' ? 'Đang mở cược' : phase === 'running' ? 'Đã đóng cược · đặt cho vòng sau' : 'Chờ vòng mới';
  let statusTone = '';
  if (queued) status = `Cược ${formatEmber(queued.amount)} Ember sẽ vào vòng kế tiếp`;
  else if (activeBet) {
    status = <>Cược {formatEmber(activeBet.amount)} Ember{activeBet.autoCashoutMultiplier ? <> · tự chốt tại <b>{formatMultiplier(activeBet.autoCashoutMultiplier)}</b></> : null}</>;
  } else if (settledBet?.status === 'cashed_out') {
    status = <>Đã chốt tại <b>{formatMultiplier(settledBet.cashoutMultiplier ?? 1)}</b> · +{formatEmber(settledBet.payout)} Ember</>;
    statusTone = ' is-win';
  } else if (settledBet?.status === 'lost') {
    status = `Máy bay rơi trước khi cash out · mất ${formatEmber(settledBet.amount)} Ember`;
    statusTone = ' is-loss';
  }

  return <section className="avx-bet" aria-label="Đặt cược">
    <div className="avx-bet__status">
      <span className={`avx-bet__dot avx-bet__dot--${phase}`} aria-hidden="true" />
      <span className={`avx-bet__message${statusTone}`}>{status}</span>
    </div>
    <div className="avx-bet__grid">
      <div className="avx-bet__amount">
        <label htmlFor={amountId} className="avx-bet__label">Số Ember</label>
        <div className={`avx-stepper${shortNow ? ' is-invalid' : ''}`}>
          <button type="button" aria-label="Giảm mức cược" disabled={locked || stake <= 1} onClick={() => setStake(stake - amountStep(Math.max(1, stake - 1)))}>−</button>
          <input id={amountId} inputMode="numeric" autoComplete="off" value={amount} disabled={locked} aria-invalid={shortNow || undefined}
            style={{ '--digits': Math.max(1, amount.length) } as CSSProperties}
            onChange={event => onAmount(event.currentTarget.value.replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, AMOUNT_DIGITS))} />
          <button type="button" aria-label="Tăng mức cược" disabled={locked || stake >= ember} onClick={() => setStake(stake + amountStep(stake))}>+</button>
        </div>
        <div className="avx-chips" role="group" aria-label="Mức cược nhanh">
          {quickAmounts.map(value => <button type="button" key={value} className={stake === value ? 'is-selected' : ''} aria-pressed={stake === value} disabled={locked || value > ember} onClick={() => onAmount(String(value))}>{chipLabel(value)}</button>)}
          <button type="button" className={allIn ? 'is-selected' : ''} aria-pressed={allIn} disabled={locked || ember < 1} onClick={() => onAmount(String(ember))}>Tất cả</button>
        </div>
        {shortNow && <span className="avx-bet__hint" role="alert">Không đủ Ember (còn {formatEmber(ember)}).</span>}
      </div>

      <div className="avx-bet__auto">
        <div className="avx-bet__auto-head">
          <Switch checked={autoOn} onChange={onAutoOn} disabled={locked} ariaLabel="Bật auto cash out" />
          <label htmlFor={autoId} className="avx-bet__label">Auto cash out</label>
        </div>
        <div className={`avx-stepper avx-stepper--auto${autoOn ? '' : ' is-off'}${autoValid ? '' : ' is-invalid'}`}>
          <button type="button" aria-label="Giảm mốc auto cash out" disabled={locked || !autoOn || Number(autoValue) <= MIN_AUTO_CASHOUT} onClick={() => setAuto(Number(autoValue) - autoStep(Number(autoValue) - 0.01))}>−</button>
          <input id={autoId} inputMode="decimal" autoComplete="off" value={autoValue} disabled={locked || !autoOn} aria-invalid={!autoValid || undefined}
            onChange={event => onAutoValue(event.currentTarget.value.replace(',', '.').replace(/[^\d.]/g, '').slice(0, 9))}
            onBlur={() => { const value = Number(autoValue); if (Number.isFinite(value) && value > 0) setAuto(value); }} />
          <span className="avx-stepper__suffix" aria-hidden="true">x</span>
          <button type="button" aria-label="Tăng mốc auto cash out" disabled={locked || !autoOn} onClick={() => setAuto(Number(autoValue) + autoStep(Number(autoValue)))}>+</button>
        </div>
        <span className="avx-bet__hint avx-bet__hint--muted">{autoOn ? `Tự chốt khi đạt ${formatMultiplier(Math.max(MIN_AUTO_CASHOUT, Number(autoValue) || MIN_AUTO_CASHOUT))}` : 'Tắt: bạn tự bấm Cash out'}</span>
      </div>

      <button type="button" className={`avx-main avx-main--${tone}`} disabled={disabled} onClick={onMain}>
        {nextRound && <span className="avx-main__eyebrow">Cho vòng sau</span>}
        <span className="avx-main__title">{title}</span>
        <span className="avx-main__detail">{detail}</span>
      </button>
    </div>
  </section>;
}

const amountLength = (text: string) => ({ '--chars': text.length }) as CSSProperties;
/** An amount on the main button, sized to it by its length. */
function ButtonAmount({ value }: { value: number }) {
  const text = formatEmber(value);
  return <><span className="avx-main__amount" style={amountLength(text)}>{text}</span> Ember</>;
}

/** Live payout on the Cash out button, redrawn every frame without re-rendering the panel. */
function LivePayout({ amount, round, clockOffset }: { amount: number; round: AviatorRound; clockOffset: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const live = useRef({ amount, round, clockOffset });
  live.current = { amount, round, clockOffset };
  useEffect(() => {
    let raf = 0;
    const paint = () => {
      raf = requestAnimationFrame(paint);
      const current = live.current;
      const frame = flightFrame(current.round, current.clockOffset);
      if (!ref.current) return;
      const text = formatEmber(estimatePayout(current.amount, frame.multiplier));
      ref.current.textContent = text;
      ref.current.style.setProperty('--chars', String(text.length));
    };
    paint();
    return () => cancelAnimationFrame(raf);
  }, []);
  const text = formatEmber(amount);
  return <span ref={ref} className="avx-main__amount" style={amountLength(text)}>{text}</span>;
}

/** Who has parachuted out of the shared round so far, highest multiplier first. */
function LiveCrowd({ id, labelledBy, phase, players, cashouts }: { id: string; labelledBy: string; phase: FlightPhase; players: number; cashouts: AviatorCashout[] }) {
  const rows = [...cashouts].sort((a, b) => b.multiplier - a.multiplier);
  const empty = phase === 'waiting' ? 'Vòng mới sắp cất cánh. Ai cash out sẽ nhảy dù và hiện ở đây.'
    : phase === 'running' ? 'Chưa ai nhảy dù trong vòng này.'
      : 'Vòng này không ai kịp nhảy dù.';
  return <div id={id} role="tabpanel" aria-labelledby={labelledBy} className="avx-side__panel">
    <div className="avx-summary">
      <div><span>Người chơi</span><strong>{players}</strong></div>
      <div><span>Đã nhảy dù</span><strong className={cashouts.length ? 'is-win' : undefined}>{cashouts.length}</strong></div>
      <small>Trong vòng đang diễn ra</small>
    </div>
    <div className="avx-table avx-table--crowd" role="table" aria-label="Người chơi đã cash out trong vòng này">
      <div className="avx-table__row avx-table__row--head" role="row">
        <span role="columnheader">Người chơi</span><span role="columnheader">Nhảy tại</span>
      </div>
      {rows.length === 0 && <p className="avx-empty">{empty}</p>}
      {rows.map(cashout => {
        const name = cashout.me ? 'Bạn' : cashout.player?.displayName ?? 'Người chơi khác';
        return <div key={cashout.id} role="row" className={`avx-table__row${cashout.me ? ' is-me' : ''}${cashout.player ? '' : ' is-anon'}`}>
          <span role="cell" className="avx-person">
            <span className="avx-person__avatar" aria-hidden="true">{cashout.player?.avatarUrl ? <img src={cashout.player.avatarUrl} alt="" /> : cashout.player ? name.slice(0, 1).toUpperCase() : '?'}</span>
            <span className="avx-person__name">{name}</span>
          </span>
          <span role="cell"><span className={`avx-pill avx-pill--sm avx-pill--${multiplierTone(cashout.multiplier)}`}>{formatMultiplier(cashout.multiplier)}</span></span>
        </div>;
      })}
    </div>
    <p className="avx-side__note">Chỉ hiện tên bạn bè của bạn trong Dark Within. Người chơi khác được ẩn danh và không ai thấy số Ember đã cược.</p>
  </div>;
}

/** The table's columns hold about five figures: 9.999, then 15,9K or 46,5B. */
const tableAmount = (value: number) => (value < 10_000 ? formatEmber(value) : shortEmber(value));

function MyBets({ id, labelledBy, rounds, current, currentBets, loading }: { id: string; labelledBy: string; rounds: HistoryRound[]; current: AviatorRound; currentBets: AviatorBet[]; loading: boolean }) {
  const settled = rounds.flatMap(item => item.bets.filter(bet => bet.status === 'cashed_out' || bet.status === 'lost').map(bet => ({ bet, round: item })));
  const live = currentBets.filter(bet => !rounds.some(item => item.id === bet.roundId) && bet.status !== 'cancelled').map(bet => ({ bet, round: current }));
  const rows = [...live, ...settled];
  const wins = settled.filter(row => row.bet.status === 'cashed_out').length;
  const net = settled.reduce((sum, row) => sum + row.bet.payout - row.bet.amount, 0);
  return <div id={id} role="tabpanel" aria-labelledby={labelledBy} className="avx-side__panel">
    {settled.length > 0 && <div className="avx-summary">
      <div><span>Thắng</span><strong>{wins}/{settled.length}</strong></div>
      <div><span>Lãi/lỗ</span><strong className={net >= 0 ? 'is-win' : 'is-loss'}>{net >= 0 ? '+' : '−'}{formatEmber(Math.abs(net))}</strong></div>
      <small>Trong {rounds.length} vòng gần nhất</small>
    </div>}
    <div className="avx-table" role="table" aria-label="Cược của tôi">
      <div className="avx-table__row avx-table__row--head" role="row">
        <span role="columnheader">Vòng</span><span role="columnheader">Cược</span><span role="columnheader">Hệ số</span><span role="columnheader">Nhận</span>
      </div>
      {loading && rows.length === 0 && <p className="avx-empty">Đang tải…</p>}
      {!loading && rows.length === 0 && <p className="avx-empty">Bạn chưa có cược nào gần đây. Đặt cược đầu tiên ở bảng bên cạnh nhé.</p>}
      {rows.map(({ bet, round }) => {
        const won = bet.status === 'cashed_out';
        const pending = isActiveBet(bet);
        return <div key={bet.id} role="row" className={`avx-table__row${won ? ' is-win' : ''}${pending ? ' is-live' : ''}`}>
          <span role="cell">{shortId(round.id)}<small>{timeLabel(round.startAt)}</small></span>
          <span role="cell" className="avx-tabular" title={`${formatEmber(bet.amount)} Ember`}>{tableAmount(bet.amount)}</span>
          <span role="cell">{won ? <span className={`avx-pill avx-pill--sm avx-pill--${multiplierTone(bet.cashoutMultiplier ?? 1)}`}>{formatMultiplier(bet.cashoutMultiplier ?? 1)}</span> : pending ? <span className="avx-tag">{round.phase === 'running' ? 'Đang bay' : 'Đã đặt'}</span> : '—'}</span>
          <span role="cell" className="avx-tabular" title={won ? `+${formatEmber(bet.payout)} Ember` : undefined}>{won ? `+${tableAmount(bet.payout)}` : pending ? '…' : <span className="avx-muted">0</span>}</span>
        </div>;
      })}
    </div>
  </div>;
}

function RoundList({ id, labelledBy, rounds, loading, onVerify }: { id: string; labelledBy: string; rounds: HistoryRound[]; loading: boolean; onVerify: (round: AviatorRound) => void }) {
  return <div id={id} role="tabpanel" aria-labelledby={labelledBy} className="avx-side__panel">
    <div className="avx-table avx-table--rounds" role="table" aria-label="Lịch sử vòng">
      <div className="avx-table__row avx-table__row--head" role="row">
        <span role="columnheader">Vòng</span><span role="columnheader">Rơi tại</span><span role="columnheader"><span className="visually-hidden">Kiểm chứng</span></span>
      </div>
      {loading && rounds.length === 0 && <p className="avx-empty">Đang tải…</p>}
      {!loading && rounds.length === 0 && <p className="avx-empty">Chưa có vòng nào kết thúc.</p>}
      {rounds.map(item => {
        const value = item.crashMultiplier ?? item.currentMultiplier;
        return <div key={item.id} role="row" className="avx-table__row">
          <span role="cell">{shortId(item.id)}<small>{timeLabel(item.startAt)}</small></span>
          <span role="cell"><span className={`avx-pill avx-pill--sm avx-pill--${multiplierTone(value)}`}>{formatMultiplier(value)}</span></span>
          <span role="cell"><button type="button" className="avx-link" onClick={() => onVerify(item)}>Kiểm chứng</button></span>
        </div>;
      })}
    </div>
  </div>;
}

function FairnessDialog({ round, onClose }: { round: AviatorRound | null; onClose: () => void }) {
  const [check, setCheck] = useState<'idle' | 'checking' | 'match' | 'mismatch' | 'unsupported'>('idle');
  const [copied, setCopied] = useState<string | null>(null);
  const seed = round?.fairness.serverSeed ?? null;
  const commit = round?.fairness.seedCommit ?? '';
  useEffect(() => {
    setCopied(null);
    if (!seed) { setCheck('idle'); return; }
    let cancelled = false;
    setCheck('checking');
    seedMatchesCommit(seed, commit).then(result => {
      if (!cancelled) setCheck(result === null ? 'unsupported' : result ? 'match' : 'mismatch');
    }, () => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [seed, commit]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
    } catch { setCopied(null); }
  }

  const crash = round?.phase === 'crashed' ? round.crashMultiplier ?? round.currentMultiplier : null;
  return <Dialog open={Boolean(round)} title={round ? `Kiểm chứng vòng ${shortId(round.id)}` : 'Kiểm chứng'} onClose={onClose}>
    {round && <>
      <dl className="avx-facts">
        <div><dt>Hệ số rơi</dt><dd>{crash !== null ? <span className={`avx-pill avx-pill--${multiplierTone(crash)}`}>{formatMultiplier(crash)}</span> : <span className="avx-muted">Vòng chưa kết thúc</span>}</dd></div>
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán · nonce</dt><dd><code>{round.fairness.algorithm}</code> · {round.fairness.nonce}</dd></div>
        <div className="is-block"><dt>Seed hash (SHA-256, công bố trước vòng) <button type="button" className="avx-link" onClick={() => void copy('hash', commit)}>{copied === 'hash' ? 'Đã sao chép' : 'Sao chép'}</button></dt><dd><code>{commit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở sau vòng){seed && <> <button type="button" className="avx-link" onClick={() => void copy('seed', seed)}>{copied === 'seed' ? 'Đã sao chép' : 'Sao chép'}</button></>}</dt><dd>{seed ? <code>{seed}</code> : <span className="avx-muted">Sẽ được công bố khi vòng kết thúc.</span>}</dd></div>
      </dl>
      {seed && <p className={`avx-verify avx-verify--${check}`} role="status">
        {check === 'checking' && 'Đang kiểm tra…'}
        {check === 'match' && <><Icon name="check" size={16} /> SHA-256 của server seed trùng với hash đã công bố trước vòng.</>}
        {check === 'mismatch' && <><Icon name="alert" size={16} /> Hash không khớp. Hãy báo lại cho quản trị viên.</>}
        {check === 'unsupported' && 'Trình duyệt này không tự kiểm tra được. Bạn có thể tự tính SHA-256 của server seed.'}
      </p>}
      <p className="avx-dialog__note">Hệ số rơi được tính từ HMAC-SHA256 với khoá là server seed và thông điệp “mã vòng:nonce”. Vì hash đã được công bố trước khi vòng bắt đầu, máy chủ không thể đổi kết quả sau khi bạn đặt cược.</p>
    </>}
  </Dialog>;
}

/** Native modal dialog: focus trap, Escape and the top layer come from the browser, and it keeps the game's dark theme. */
function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className="avx-dialog" aria-labelledby={titleId} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="avx-dialog__inner">
      <header className="avx-dialog__head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="avx-icon-btn" aria-label="Đóng" onClick={onClose}><Icon name="x" size={18} /></button>
      </header>
      {children}
    </div>
  </dialog>;
}

/** Speaker icon for the mute toggle (the shared Icon set has none). */
function SoundIcon({ muted }: { muted: boolean }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" fillOpacity=".15" />
    {muted
      ? <><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></>
      : <><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></>}
  </svg>;
}
