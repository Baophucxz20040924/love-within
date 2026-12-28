import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { Switch } from '../../components/Switch';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { AviaAudio, type AviaCelebration } from './aviaAudio';
import { KNOWN_AVIA_HASHES, multiplierLabel, replayAvia, sameAviaScript, stakeFor } from './aviaEngine';
import { AviaPlaybackCancelled, AviaStage, type AviaStageHandle } from './AviaStage';
import type { Held, TimelineCue } from './aviaTimeline';
import type { AviaFlight, AviaMath, AviaMode, AviaState } from './aviaTypes';
import { sha256Hex } from './slotEngine';
import { AutoForm, Fairness, HistoryList, SlotDialog, autoCountLabel, calmDevice, formatEmber, readStorage as read, reducedMotionQuery, writeStorage as write, type HistoryRow } from './slotShared';
import './cards.css';
import './slot.css';
import './avia.css';

/**
 * Aviator Ember 2 (plan/EMBER_AVIA.md): Aviamasters 2 rules on the Ember Slot engine, listed in the Casino. One bet,
 * one flight resolved by the server; the page plays it back at the chosen speed and credits the landing.
 */

const aviaKey = ['friends', 'cards', 'slot', 'avia'] as const;
const historyKey = [...aviaKey, 'history'] as const;
const STORAGE = { bet: 'lw.avia.bet', speed: 'lw.avia.speed', safe: 'lw.avia.safe', viewed: 'lw.avia.viewed', calm: 'lw.slot.calm' } as const;
const BACK = '/friends/cards/casino';
const TITLE = 'Aviator Ember 2';

export const AVIA_SPEEDS = [
  { id: 'turtle', label: 'Rùa', value: 0.6, glyph: '🐢' },
  { id: 'walk', label: 'Đi bộ', value: 1, glyph: '🚶' },
  { id: 'hare', label: 'Thỏ', value: 1.7, glyph: '🐇' },
  { id: 'bolt', label: 'Tia chớp', value: 3, glyph: '⚡' },
] as const;

type DialogName = 'menu' | 'rules' | 'fairness' | 'history' | 'auto' | null;
interface AutoPlan { remaining: number; stopOnWinX: number; stopOnLoss: number; lossSoFar: number }
interface Result { kind: 'land' | 'sea' | 'water'; payout: number; stake: number; m100: number; tier: AviaCelebration | null }

const EMPTY_HELD: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };

function tierOf(math: AviaMath, payout: number, stake: number): AviaCelebration | null {
  if (payout <= 0) return null;
  const multiple = payout / stake;
  if (multiple >= math.winTiers.superMega) return 'super';
  if (multiple >= math.winTiers.mega) return 'mega';
  if (multiple >= math.winTiers.big) return 'big';
  return multiple >= 1 ? 'win' : null;
}

export function AviaPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: aviaKey, queryFn: ({ signal }) => cardsApi.aviaState(signal), staleTime: 60_000, refetchOnWindowFocus: false });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.aviaHistory(30, signal), staleTime: 5_000 });

  const [betIndex, setBetIndex] = useState(() => Number(read(STORAGE.bet, '1')) || 0);
  const [speedIndex, setSpeedIndex] = useState(() => Math.min(3, Math.max(0, Number(read(STORAGE.speed, '1')) || 0)));
  const [safe, setSafe] = useState(() => read(STORAGE.safe, '0') === '1');
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [auto, setAuto] = useState<AutoPlan | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [held, setHeld] = useState<Held>(EMPTY_HELD);
  const [result, setResult] = useState<Result | null>(null);
  const [reducedMotion, setReducedMotion] = useState(reducedMotionQuery);
  const [calm, setCalm] = useState(() => {
    const stored = read(STORAGE.calm, '');
    return stored === '1' ? true : stored === '0' ? false : calmDevice();
  });

  const stage = useRef<AviaStageHandle>(null);
  const audio = useRef<AviaAudio | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const winRef = useRef<HTMLElement>(null);
  const balanceRef = useRef<HTMLElement>(null);
  const controller = useRef<AbortController | null>(null);
  const autoRef = useRef<AutoPlan | null>(null);
  const busyRef = useRef(false);
  const resumed = useRef(false);
  const speedRef = useRef<number>(AVIA_SPEEDS[speedIndex].value);
  const nitroRef = useRef(false);

  const data = query.data;
  const levels = data?.config.betLevels ?? [];
  const bet = data ? levels[Math.min(betIndex, levels.length - 1)] ?? levels[0] : 0;
  const mode: AviaMode = safe ? 'buy' : 'base';
  const stake = data ? stakeFor(data.math, bet, mode) : 0;
  const knownMath = data ? KNOWN_AVIA_HASHES[data.math.version] === data.math.hash : false;

  useEffect(() => {
    const instance = new AviaAudio();
    audio.current = instance;
    setMuted(instance.muted);
    const onVisibility = () => {
      if (document.hidden) { instance.pause(); stopAuto('Tự động bay đã dừng vì bạn rời khỏi tab.'); } else instance.recover();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotion = () => setReducedMotion(Boolean(media?.matches));
    media?.addEventListener?.('change', onMotion);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      media?.removeEventListener?.('change', onMotion);
      controller.current?.abort();
      instance.dispose();
      audio.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { write(STORAGE.bet, String(betIndex)); }, [betIndex]);
  useEffect(() => { write(STORAGE.safe, safe ? '1' : '0'); }, [safe]);
  useEffect(() => {
    write(STORAGE.speed, String(speedIndex));
    speedRef.current = AVIA_SPEEDS[speedIndex].value;
    audio.current?.setEngine(speedRef.current, nitroRef.current);
  }, [speedIndex]);

  const setBalance = useCallback((value: number) => { if (balanceRef.current) balanceRef.current.textContent = formatEmber(value); }, []);
  const setStatus = useCallback((text: string) => { if (statusRef.current) statusRef.current.textContent = text; }, []);
  const setWin = useCallback((value: number) => { if (winRef.current) winRef.current.textContent = formatEmber(value); }, []);

  function stopAuto(message?: string) {
    if (!autoRef.current) return;
    autoRef.current = null;
    setAuto(null);
    if (message) toast.info(message);
  }

  /** Sound, HUD and status for one cue of the flight. */
  const onCue = useCallback((cue: TimelineCue, flight: AviaFlight, baseEmber: number) => {
    const sound = audio.current;
    setHeld(cue.held);
    const nitroOn = cue.held.nitro > 0;
    if (nitroOn !== nitroRef.current) { nitroRef.current = nitroOn; sound?.setEngine(speedRef.current, nitroOn); }
    const amount = Math.floor(cue.m100 / 100) * flight.bet + Math.floor(((cue.m100 % 100) * flight.bet) / 100);
    if (cue.kind === 'event' && cue.object) {
      const o = cue.object;
      if (o.kind === 'add') { sound?.number(o.value); setStatus(`+${o.value} · ${multiplierLabel(cue.m100)}`); }
      else if (o.kind === 'mul') { sound?.multiplier(o.value); setStatus(`×${o.value} · ${multiplierLabel(cue.m100)}`); }
      else if (o.kind === 'rocket') {
        if (o.effect === 'hit') { sound?.rocket(); setStatus(`Trúng tên lửa, chia đôi · ${multiplierLabel(cue.m100)}`); }
        else if (o.effect === 'shield') { sound?.shield(); setStatus('Nitro chặn tên lửa'); }
      } else {
        sound?.booster(o.kind as 'laser' | 'nitro' | 'magnet' | 'buoy');
        setStatus(o.kind === 'laser' ? `Súng Laser: bắn hạ ${2} tên lửa kế tiếp` : o.kind === 'nitro' ? 'Nitro: lao nhanh, miễn nhiễm tên lửa' : o.kind === 'magnet' ? 'Nam Châm: hút vật thể gần và có thể kéo đảo' : 'Phao Cứu Sinh: nảy lên một lần khi chạm nước');
      }
      setWin(amount);
    } else if (cue.kind === 'near') { sound?.number(5); setWin(amount); setStatus(`Nam Châm hút · ${multiplierLabel(cue.m100)}`); }
    else if (cue.kind === 'shot') sound?.laser();
    else if (cue.kind === 'bounce') { sound?.boing(); setStatus('Phao Cứu Sinh! Bay tiếp'); }
    else if (cue.kind === 'magnetPull') setStatus('Nam Châm kéo đảo lại gần!');
    else if (cue.kind === 'touch') {
      sound?.stopEngine();
      if (cue.end === 'sea') { sound?.splash(); setStatus('Rơi xuống biển'); setWin(0); }
      else {
        if (cue.end === 'water') sound?.water(); else sound?.touchdown();
        setStatus(cue.end === 'water' ? 'Hạ cánh an toàn trên mặt nước' : cue.end === 'magnet' ? 'Nam Châm kéo vào đảo, hạ cánh!' : 'Hạ cánh!');
        setWin(flight.totalWin);
        setBalance(baseEmber + flight.totalWin);
      }
    }
  }, [setBalance, setStatus, setWin]);

  /** Play a flight. `baseEmber` is the balance before this flight's payout. */
  const play = useCallback(async (flight: AviaFlight, baseEmber: number, state: AviaState) => {
    if (!stage.current) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setResult(null);
    setHeld(EMPTY_HELD);
    setWin(0);
    nitroRef.current = false;
    audio.current?.startEngine();
    audio.current?.setEngine(speedRef.current);
    audio.current?.takeoff();
    setStatus(flight.mode === 'buy' ? 'Cất cánh · Hạ Cánh An Toàn' : 'Cất cánh');
    try {
      await stage.current.play(flight, state.math, {
        bet: flight.bet, speed: () => speedRef.current, signal: abort.signal, reducedMotion,
        onCue: cue => onCue(cue, flight, baseEmber),
      });
    } finally {
      audio.current?.stopEngine();
    }
    const last = flight.legs[flight.legs.length - 1]?.end;
    const tier = tierOf(state.math, flight.totalWin, flight.stake);
    setResult({ kind: !flight.landed ? 'sea' : last === 'water' ? 'water' : 'land', payout: flight.totalWin, stake: flight.stake, m100: flight.m100, tier });
    if (tier) audio.current?.celebrate(tier);
    if (tier && tier !== 'win' && 'vibrate' in navigator) { try { navigator.vibrate?.(60); } catch { /* optional */ } }
  }, [onCue, reducedMotion, setStatus, setWin]);

  // First paint: the last flight's final frame, replayed once if it was never watched (reload mid-flight).
  useEffect(() => {
    if (!data || resumed.current || !stage.current) return;
    resumed.current = true;
    setBalance(data.ember);
    const last = data.last;
    if (!last) { stage.current.idle(); return; }
    if (read(STORAGE.viewed, '') === last.id) { stage.current.showFinal(last.script, data.math, last.bet); setWin(last.payout); return; }
    void (async () => {
      busyRef.current = true;
      setBusy(true);
      setReplaying(true);
      try {
        await play(last.script, data.ember - last.payout, data);
      } catch (error) {
        if (!(error instanceof AviaPlaybackCancelled)) console.error(error);
      } finally {
        write(STORAGE.viewed, last.id);
        setBalance(data.ember);
        busyRef.current = false;
        setBusy(false);
        setReplaying(false);
      }
    })();
  }, [data, play, setBalance, setWin]);

  const fly = useCallback(async (flightMode: AviaMode): Promise<'done' | 'stopped'> => {
    const state = queryClient.getQueryData<AviaState>(aviaKey);
    if (!state || busyRef.current || !stage.current) return 'stopped';
    const level = state.config.betLevels[Math.min(betIndex, state.config.betLevels.length - 1)];
    const cost = stakeFor(state.math, level, flightMode);
    if (state.ember < cost) { toast.error(`Không đủ Ember (cần ${formatEmber(cost)}, còn ${formatEmber(state.ember)}).`); return 'stopped'; }
    busyRef.current = true;
    setBusy(true);
    setReplaying(false);
    setResult(null);
    audio.current?.unlock();
    setStatus('Chuẩn bị cất cánh…');
    setBalance(state.ember - cost);
    let outcome: 'done' | 'stopped' = 'done';
    try {
      const response = await cardsApi.aviaSpin({ operationId: crypto.randomUUID(), expectedRevision: state.revision }, level, flightMode);
      queryClient.setQueryData<AviaState>(aviaKey, current => current ? { ...current, ember: response.ember, revision: response.revision, seed: response.seed ?? current.seed, last: response.spin } : current);
      await play(response.spin.script, state.ember - cost, state);
      write(STORAGE.viewed, response.spin.id);
      setBalance(response.ember);
      void queryClient.invalidateQueries({ queryKey: historyKey });
      const plan = autoRef.current;
      if (plan) {
        plan.lossSoFar += cost - response.spin.payout;
        if (plan.stopOnWinX > 0 && response.spin.payout >= level * plan.stopOnWinX) { stopAuto(`Tự động bay dừng: thắng ${formatEmber(response.spin.payout)} Ember.`); outcome = 'stopped'; }
        else if (plan.stopOnLoss > 0 && plan.lossSoFar >= plan.stopOnLoss * level) { stopAuto(`Tự động bay dừng: đã lỗ ${formatEmber(plan.lossSoFar)} Ember.`); outcome = 'stopped'; }
      }
    } catch (error) {
      outcome = 'stopped';
      if (!(error instanceof AviaPlaybackCancelled)) {
        const latest = queryClient.getQueryData<AviaState>(aviaKey);
        setBalance(latest?.ember ?? state.ember);
        stage.current?.idle();
        setStatus('');
        toast.error(error instanceof ApiRequestError ? error.message : 'Không cất cánh được. Hãy thử lại.');
        void query.refetch();
        stopAuto();
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
    return outcome;
  }, [betIndex, play, queryClient, query, toast, setBalance, setStatus]);

  // Auto play: one flight after another while the plan allows it. Safe Landing stays as set.
  useEffect(() => {
    if (!auto || busy) return;
    const plan = autoRef.current;
    if (!plan || plan.remaining <= 0) { stopAuto(); return; }
    const timer = window.setTimeout(() => {
      const current = autoRef.current;
      if (!current) return;
      current.remaining -= 1;
      setAuto({ ...current });
      void fly(safe ? 'buy' : 'base').then(outcome => { if (outcome === 'stopped') stopAuto(); });
    }, speedIndex >= 2 ? 350 : 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, busy, safe, speedIndex, fly]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      const target = event.target as HTMLElement | null;
      if (dialog || (target && target !== document.body && !target.classList.contains('avia-page'))) return;
      event.preventDefault();
      if (autoRef.current) stopAuto();
      else void fly(safe ? 'buy' : 'base');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, fly, safe]);

  function onFlyButton() {
    if (autoRef.current) { stopAuto(); return; }
    void fly(safe ? 'buy' : 'base');
  }

  function startAuto(count: number, stopOnWinX: number, stopOnLoss: number) {
    audio.current?.unlock();
    const plan: AutoPlan = { remaining: count, stopOnWinX, stopOnLoss, lossSoFar: 0 };
    autoRef.current = plan;
    setAuto({ ...plan });
    setDialog(null);
  }

  async function replayHistory(summary: HistoryRow) {
    const state = queryClient.getQueryData<AviaState>(aviaKey);
    if (!state || busyRef.current) return;
    setDialog(null);
    busyRef.current = true;
    setBusy(true);
    setReplaying(true);
    try {
      audio.current?.unlock();
      const { spin: full } = await cardsApi.aviaSpinById(summary.id);
      await play(full.script, state.ember - full.payout, state);
    } catch (error) {
      if (!(error instanceof AviaPlaybackCancelled)) toast.error(error instanceof ApiRequestError ? error.message : 'Không tải được chuyến bay.');
    } finally {
      const latest = queryClient.getQueryData<AviaState>(aviaKey);
      if (latest) setBalance(latest.ember);
      busyRef.current = false;
      setBusy(false);
      setReplaying(false);
    }
  }

  async function verifyFlight(spin: HistoryRow): Promise<boolean> {
    if (!spin.fairness.serverSeed || !data) return false;
    const { spin: full, math } = await cardsApi.aviaSpinById(spin.id);
    const table = math ?? data.math;
    const replayed = await replayAvia(table, spin.fairness.serverSeed, spin.fairness.clientSeed, spin.fairness.nonce, spin.bet, (spin.mode === 'buy' ? 'buy' : 'base'));
    const commitOk = (await sha256Hex(spin.fairness.serverSeed)) === spin.fairness.commit;
    const tableOk = KNOWN_AVIA_HASHES[table.version] === table.hash && table.hash === spin.fairness.mathHash;
    return commitOk && tableOk && sameAviaScript(replayed, full.script) && replayed.totalWin === full.payout;
  }

  function toggleMute() {
    const next = !muted;
    audio.current?.setMuted(next);
    if (!next) audio.current?.unlock();
    setMuted(next);
  }

  const headerActions = <>
    <span className="slot-balance" aria-live="off"><Icon name="coins" size={16} /><strong ref={balanceRef} className="slot-tabular">{data ? formatEmber(data.ember) : '…'}</strong><span>Ember</span></span>
    <button type="button" className="slot-icon-btn" aria-label="Menu" onClick={() => setDialog('menu')}><Icon name="moreVertical" size={20} /></button>
  </>;

  if (query.isError && !data) {
    return <Page title={TITLE} back={BACK} bell={false} className="slot-page avia-page">
      <div className="slot-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Aviator Ember 2. Hãy thử lại.'}</p>
        <button type="button" className="slot-btn slot-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data) return <Page title={TITLE} back={BACK} bell={false} width="wide" className="slot-page avia-page"><Skeleton height={320} count={2} /></Page>;

  const canFly = !busy && data.ember >= stake;
  const safeCost = stakeFor(data.math, bet, 'buy');

  return <Page title={TITLE} back={BACK} bell={false} width="wide" className={`slot-page avia-page${calm ? ' is-calm' : ''}`} actions={headerActions}>
    <div className={`slot avia${safe ? ' is-safe' : ''}`}>
      <div className="slot__main">
        <section className="avia-stage-wrap" aria-label="Chuyến bay">
          <AviaStage ref={stage} reducedMotion={reducedMotion} calm={calm} />
          <div className="avia-boosters" aria-label="Tăng lực đang giữ">
            <span className={`avia-booster avia-booster--laser${held.laser > 0 ? ' is-on' : ''}`} title="Súng Laser"><b aria-hidden="true">🔫</b>{held.laser > 0 && <small>{held.laser}</small>}<span className="sr-only">Súng Laser {held.laser}</span></span>
            <span className={`avia-booster avia-booster--nitro${held.nitro > 0 ? ' is-on' : ''}`} title="Nitro"><b aria-hidden="true">⚡</b><span className="sr-only">Nitro {held.nitro > 0 ? 'đang chạy' : 'không'}</span></span>
            <span className={`avia-booster avia-booster--magnet${held.magnet ? ' is-on' : ''}`} title="Nam Châm"><b aria-hidden="true">🧲</b><span className="sr-only">Nam Châm {held.magnet ? 'đang giữ' : 'không'}</span></span>
            <span className={`avia-booster avia-booster--buoy${held.buoys > 0 ? ' is-on' : ''}`} title="Phao Cứu Sinh"><b aria-hidden="true">🛟</b>{held.buoys > 0 && <small>{held.buoys}</small>}<span className="sr-only">Phao Cứu Sinh {held.buoys}</span></span>
          </div>
          <div className="avia-speeds" role="group" aria-label="Tốc độ xem">
            {AVIA_SPEEDS.map((speed, index) => <button key={speed.id} type="button" className={index === speedIndex ? 'is-on' : ''} aria-pressed={index === speedIndex} aria-label={`Tốc độ ${speed.label}`} title={speed.label} onClick={() => setSpeedIndex(index)}><span aria-hidden="true">{speed.glyph}</span></button>)}
          </div>
          {safe && <span className="avia-safe-tag">Hạ Cánh An Toàn</span>}
          {replaying && <span className="slot-replay-tag">Đang xem lại</span>}
          {result && <AviaResultView result={result} onDone={() => setResult(null)} reducedMotion={reducedMotion} />}
        </section>
        <div className="slot-plaque avia-plaque">
          <span className="slot-plaque__label">Bộ đếm</span>
          <strong ref={winRef} className="slot-plaque__amount slot-tabular">0</strong>
          <p ref={statusRef} className="slot-plaque__sub" aria-live="polite" />
        </div>

        <section className="slot-controls avia-controls" aria-label="Điều khiển">
          <div className="slot-bet" role="group" aria-label="Mức cược">
            <button type="button" className="slot-bet__btn" aria-label="Giảm mức cược" disabled={busy || !!auto || betIndex <= 0} onClick={() => setBetIndex(index => Math.max(0, index - 1))}>−</button>
            <div className="slot-bet__value"><span>Cược</span><strong className="slot-tabular">{formatEmber(bet)}</strong><span>{safe ? `trừ ${formatEmber(stake)}` : 'Ember'}</span></div>
            <button type="button" className="slot-bet__btn" aria-label="Tăng mức cược" disabled={busy || !!auto || betIndex >= levels.length - 1} onClick={() => setBetIndex(index => Math.min(levels.length - 1, index + 1))}>+</button>
          </div>
          <button type="button" className={`slot-spin avia-fly${busy ? ' is-busy' : ''}${auto ? ' is-auto' : ''}`} disabled={!auto && !canFly} onClick={onFlyButton} aria-label={auto ? `Dừng tự động bay, còn ${autoCountLabel(auto.remaining)} chuyến` : `Bay, trừ ${formatEmber(stake)} Ember`}>
            <span className="slot-spin__ring" aria-hidden="true" />
            {auto ? <><span className="slot-spin__count">{autoCountLabel(auto.remaining)}</span><span className="slot-spin__label">Dừng</span></> : <><span className="slot-spin__label">Bay</span>{safe && <span className="slot-spin__count avia-fly__stake">{formatEmber(stake)}</span>}</>}
          </button>
          <div className="slot-toggles">
            <button type="button" className={`slot-round${auto ? ' is-on' : ''}`} disabled={busy && !auto} aria-label={auto ? `Dừng tự động, còn ${autoCountLabel(auto.remaining)} chuyến` : 'Tự động bay'} onClick={() => (auto ? stopAuto() : setDialog('auto'))}><Icon name="refresh" size={18} /><small>{auto ? autoCountLabel(auto.remaining) : 'Tự động'}</small></button>
            <button type="button" className="slot-round" aria-label="Luật chơi" onClick={() => setDialog('rules')}><Icon name="bookOpen" size={18} /><small>Luật</small></button>
          </div>
          <label className={`avia-safe${safe ? ' is-on' : ''}`}>
            <Switch checked={safe} onChange={value => { if (!busy && !auto) setSafe(value); }} ariaLabel="Hạ Cánh An Toàn" />
            <span><strong>Hạ Cánh An Toàn</strong><small>Mỗi chuyến {formatEmber(safeCost)} Ember ({data.math.modes.buy.stakeMultiplier}× cược) · luôn hạ cánh, trả theo cược {formatEmber(bet)}</small></span>
          </label>
          {data.ember < stake && !busy && <p className="slot-hint" role="status">Không đủ Ember cho mức cược này (cần {formatEmber(stake)}, còn {formatEmber(data.ember)}).</p>}
        </section>
      </div>

      <aside className="slot-side" aria-label="Lịch sử chuyến bay">
        <HistoryList spins={history.data?.spins ?? []} loading={history.isLoading} busy={busy} onReplay={summary => void replayHistory(summary)} compact buyLabel="An toàn" />
        <AviaLegend math={data.math} onOpen={() => setDialog('rules')} />
      </aside>
    </div>

    <SlotDialog open={dialog === 'menu'} title={TITLE} onClose={() => setDialog(null)}>
      <ul className="slot-menu">
        <li><button type="button" onClick={() => setDialog('rules')}><Icon name="bookOpen" size={18} /> Luật chơi</button></li>
        <li><button type="button" onClick={() => setDialog('fairness')}><Icon name="shield" size={18} /> Kiểm chứng công bằng</button></li>
        <li><button type="button" onClick={() => setDialog('history')}><Icon name="clock" size={18} /> Lịch sử chuyến bay</button></li>
      </ul>
      <div className="slot-menu__switches">
        <label><Switch checked={!muted} onChange={() => toggleMute()} ariaLabel="Âm thanh" /><span>Âm thanh</span></label>
        <label><Switch checked={!calm} onChange={on => { setCalm(!on); write(STORAGE.calm, on ? '0' : '1'); }} ariaLabel="Hiệu ứng nền" /><span>Hiệu ứng nền<small>Sóng và mây trôi khi máy bay đứng chờ. Tắt nếu máy bị giật.</small></span></label>
      </div>
      <p className="slot-dialog__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </SlotDialog>

    <SlotDialog open={dialog === 'rules'} title="Luật chơi" onClose={() => setDialog(null)}>
      <AviaRules math={data.math} />
    </SlotDialog>

    <SlotDialog open={dialog === 'fairness'} title="Kiểm chứng công bằng" onClose={() => setDialog(null)} wide>
      <Fairness state={data} spins={history.data?.spins ?? []} knownMath={knownMath} busy={busy} verify={verifyFlight} onRotated={next => { queryClient.setQueryData<AviaState>(aviaKey, current => current ? { ...current, seed: next.seed, ember: next.ember, revision: next.revision } : current); void queryClient.invalidateQueries({ queryKey: historyKey }); }} />
    </SlotDialog>

    <SlotDialog open={dialog === 'history'} title="Lịch sử chuyến bay" onClose={() => setDialog(null)}>
      <HistoryList spins={history.data?.spins ?? []} loading={history.isLoading} busy={busy} onReplay={summary => void replayHistory(summary)} buyLabel="An toàn" />
    </SlotDialog>

    <SlotDialog open={dialog === 'auto'} title="Tự động bay" onClose={() => setDialog(null)}>
      <AutoForm bet={bet} stake={stake} onStart={startAuto} note={safe ? `Hạ Cánh An Toàn đang bật: mỗi chuyến trừ ${data.math.modes.buy.stakeMultiplier}× mức cược.` : undefined} />
    </SlotDialog>
  </Page>;
}

function AviaResultView({ result, onDone, reducedMotion }: { result: Result; onDone: () => void; reducedMotion: boolean }) {
  const amountRef = useRef<HTMLElement>(null);
  const big = result.tier === 'big' || result.tier === 'mega' || result.tier === 'super';
  useEffect(() => {
    const timer = window.setTimeout(onDone, big ? 3200 : 1800);
    let raf = 0;
    if (result.payout > 0 && amountRef.current) {
      const node = amountRef.current;
      const duration = reducedMotion ? 1 : big ? 1400 : 500;
      const start = performance.now();
      const tick = (now: number) => {
        const k = Math.min(1, (now - start) / duration);
        node.textContent = formatEmber(Math.round(result.payout * (1 - Math.pow(1 - k, 3))));
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    return () => { window.clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [result, onDone, reducedMotion, big]);
  const title = result.kind === 'sea' ? 'Rơi xuống biển' : result.tier === 'super' ? 'Siêu Cực Lớn' : result.tier === 'mega' ? 'Cực Lớn' : result.tier === 'big' ? 'Thắng Lớn' : result.kind === 'water' ? 'Hạ cánh trên nước' : 'Hạ cánh!';
  return <button type="button" className={`avia-result avia-result--${result.kind}${result.tier ? ` avia-result--${result.tier}` : ''}`} onClick={onDone} aria-label={`${title}. Chạm để đóng`}>
    <strong className="avia-result__title">{title}</strong>
    {result.kind !== 'sea' && <span className="avia-result__amount"><b ref={amountRef} className="slot-tabular">{formatEmber(result.payout)}</b> Ember</span>}
    <span className="avia-result__sub">{result.kind === 'sea' ? `Bộ đếm ${multiplierLabel(result.m100)} mất theo máy bay` : `${multiplierLabel(result.m100)} · trừ ${formatEmber(result.stake)}`}</span>
  </button>;
}

function AviaLegend({ math, onOpen }: { math: AviaMath; onOpen: () => void }) {
  const base = math.modes.base;
  return <section className="slot-side__card avia-legend">
    <header><h3>Vật thể trên đường bay</h3></header>
    <ul>
      <li><span className="avia-dot avia-dot--add">+</span> Số {base.addValues.map(v => `+${v}`).join(', ')}: cộng vào hệ số, máy bay lên cao</li>
      <li><span className="avia-dot avia-dot--mul">×</span> Hệ số {base.mulValues.map(v => `×${v}`).join(', ')}: nhân hệ số</li>
      <li><span className="avia-dot avia-dot--rocket">🚀</span> Tên lửa: chia đôi hệ số, máy bay chúi xuống</li>
      <li><span className="avia-dot avia-dot--boost">★</span> Tăng lực: Laser, Nitro, Nam Châm, Phao</li>
    </ul>
    <button type="button" className="slot-link" onClick={onOpen}>Xem luật đầy đủ</button>
  </section>;
}

function AviaRules({ math }: { math: AviaMath }) {
  const base = math.modes.base;
  return <div className="slot-rules avia-rules">
    <p>Chọn mức cược và bấm <strong>Bay</strong>. Máy bay tự cất cánh từ tàu sân bay và bay qua biển. Hệ số bắt đầu ở <strong>×1</strong>; bộ đếm trên đầu máy bay là số Ember bạn đang có nếu hạ cánh ngay lúc đó.</p>
    <ul>
      <li><strong>Số</strong> ({base.addValues.map(v => `+${v}`).join(', ')}): cộng vào hệ số. Máy bay lên cao.</li>
      <li><strong>Hệ số</strong> ({base.mulValues.map(v => `×${v}`).join(', ')}): nhân hệ số. Máy bay lên cao.</li>
      <li><strong>Tên lửa</strong>: chia đôi hệ số (thấp nhất ×0,01) và đẩy máy bay xuống. Tên lửa không kết thúc chuyến bay.</li>
      <li><strong>Vật thể lướt gần</strong> bay ngang trên hoặc dưới đường bay. Máy bay không nhặt được, trừ khi có Nam Châm.</li>
    </ul>
    <p>Cuối chuyến, máy bay <strong>đáp xuống đảo</strong> thì nhận cược × hệ số (làm tròn xuống, có thể ít hơn tiền cược khi hệ số dưới ×1). <strong>Rơi xuống biển</strong> thì mất cược. Không có nút chốt lời: kết quả đã được máy chủ tính xong khi bạn bấm Bay.</p>
    <h3>Tăng lực</h3>
    <ul>
      <li><strong>Súng Laser</strong>: bắn hạ {math.laserShots} tên lửa kế tiếp trước khi chúng chạm máy bay.</li>
      <li><strong>Nitro</strong>: {math.nitroEvents} vật thể kế tiếp bay vụt qua, tên lửa vô hiệu, số và hệ số vẫn nhận.</li>
      <li><strong>Nam Châm</strong>: hút vật thể lướt gần trong {math.magnetEvents} vật thể kế tiếp. Nếu máy bay sắp rơi biển, Nam Châm có {Math.round((base.magnetSaveWeight / math.chanceDenominator) * 100)}% kéo nó vào đảo (dùng một lần).</li>
      <li><strong>Phao Cứu Sinh</strong>: khi máy bay chạm nước, phao làm nó nảy lên và bay thêm một chặng. Mỗi phao dùng một lần, giữ được nhiều phao. Nam Châm được dùng trước Phao.</li>
    </ul>
    <h3>Hạ Cánh An Toàn</h3>
    <p>Bật trước chuyến bay. Mỗi chuyến trừ <strong>{math.modes.buy.stakeMultiplier}× mức cược</strong>, máy bay luôn hạ cánh (trên đảo hoặc trên mặt nước bằng phao nổi), đường bay dài hơn. Tiền trả vẫn là mức cược × hệ số, nên chỉ lời khi hệ số trên ×{math.modes.buy.stakeMultiplier}. Chế độ này không có Nam Châm và Phao.</p>
    <h3>Tốc độ</h3>
    <p>Bốn nút rùa, đi bộ, thỏ, tia chớp chỉ đổi tốc độ xem, đổi được giữa chuyến, không đổi kết quả.</p>
    <p className="slot-dialog__note">{math.maxWinMultiplier > 0 ? `Thắng tối đa ${math.maxWinMultiplier.toLocaleString('vi-VN')}× cược.` : 'Không giới hạn tiền thắng.'} Bảng toán <code>{math.version}</code>. Mọi chuyến bay kiểm chứng được từ seed trong mục Kiểm chứng công bằng.</p>
  </div>;
}
