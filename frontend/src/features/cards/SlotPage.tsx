import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { Switch } from '../../components/Switch';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { SlotReels, type ReelsHandle } from './SlotReels';
import { SlotMultiplierBar, type MultiplierBarHandle } from './SlotMultiplierBar';
import { SlotAudio } from './slotAudio';
import { KNOWN_MATH_HASHES, replaySpin, sameScript, sha256Hex } from './slotEngine';
import { PlaybackCancelled, formatEmber, playSpin, type Overlay } from './slotPlayback';
import { SYMBOL_NAMES, symbolHref, symbolKey } from './slotSymbols';
import type { SlotMath, SlotSpinResult, SlotSpinSummary, SlotSpinView, SlotState } from './slotTypes';
import './cards.css';
import './slot.css';

const slotKey = ['friends', 'cards', 'slot'] as const;
const historyKey = [...slotKey, 'history'] as const;
const STORAGE = { bet: 'lw.slot.bet', fast: 'lw.slot.fast', haptics: 'lw.slot.haptics', viewed: 'lw.slot.viewed', calm: 'lw.slot.calm' } as const;
const AUTO_COUNTS = [10, 25, 50, 100, 200, Infinity] as const;
const AUTO_WIN_STOPS = [0, 10, 25, 50] as const;
/** Loss stops as multiples of the bet, so they scale with the level. */
const AUTO_LOSS_STOPS = [0, 10, 50, 200] as const;
const autoCountLabel = (count: number) => (Number.isFinite(count) ? String(count) : '∞');

type DialogName = 'menu' | 'paytable' | 'rules' | 'fairness' | 'history' | 'auto' | null;
interface AutoPlan { remaining: number; stopOnWinX: number; stopOnLoss: number; lossSoFar: number }

const read = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const write = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage off */ } };
const reducedMotionQuery = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/**
 * iPhone and iPad (every iOS browser is WebKit). There, a never-ending decorative loop makes WebKit repaint the whole
 * forge every frame at 3x density, which starves the reels: a tap on Quay seems to do nothing until the app is
 * backgrounded. These devices get the calm variant: ambient loops off, spin animations unchanged.
 */
const calmDevice = () => typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-6)}`;

/** The grid a finished script leaves on screen. */
function finalGrid(script: SlotSpinResult): number[] {
  const round = script.free.length ? script.free[script.free.length - 1] : script.base;
  return round.steps[round.steps.length - 1].grid;
}
function idleGrid(math: SlotMath): number[] {
  return math.columnHeights.flatMap((height, column) => math.strips.base[column].slice(7, 7 + height).map(value => (value === 9 ? 7 : value)));
}

export function SlotPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: slotKey, queryFn: ({ signal }) => cardsApi.slotState(signal), staleTime: 60_000, refetchOnWindowFocus: false });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.slotHistory(30, signal), staleTime: 5_000 });

  const [betIndex, setBetIndex] = useState(() => Number(read(STORAGE.bet, '1')));
  const [fast, setFast] = useState(() => read(STORAGE.fast, '0') === '1');
  const [haptics, setHaptics] = useState(() => read(STORAGE.haptics, '1') === '1');
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [auto, setAuto] = useState<AutoPlan | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [reducedMotion, setReducedMotion] = useState(reducedMotionQuery);
  // Background effects: on by default, except on iPhone/iPad where they start off (some models stall with them).
  // The player can switch them either way from the menu; the choice is remembered per device.
  const [calm, setCalm] = useState(() => {
    const stored = read(STORAGE.calm, '');
    return stored === '1' ? true : stored === '0' ? false : calmDevice();
  });

  const reels = useRef<ReelsHandle>(null);
  const bar = useRef<MultiplierBarHandle>(null);
  const audio = useRef<SlotAudio | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const winRef = useRef<HTMLElement>(null);
  const balanceRef = useRef<HTMLElement>(null);
  const freeRef = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const overlayResolve = useRef<(() => void) | null>(null);
  const autoRef = useRef<AutoPlan | null>(null);
  const busyRef = useRef(false);
  const resumed = useRef(false);

  const data = query.data;
  const bet = data ? data.config.betLevels[Math.min(betIndex, data.config.betLevels.length - 1)] ?? data.config.betLevels[0] : 0;
  const knownMath = data ? KNOWN_MATH_HASHES[data.math.version] === data.math.hash : false;

  useEffect(() => {
    const instance = new SlotAudio();
    audio.current = instance;
    setMuted(instance.muted);
    const onVisibility = () => {
      if (document.hidden) { instance.pause(); stopAuto('Tự động quay đã dừng vì bạn rời khỏi tab.'); } else instance.recover();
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
  useEffect(() => { reels.current?.setBusy(busy); }, [busy]);
  useEffect(() => { write(STORAGE.fast, fast ? '1' : '0'); }, [fast]);
  useEffect(() => { write(STORAGE.haptics, haptics ? '1' : '0'); }, [haptics]);

  const setBalance = useCallback((value: number) => { if (balanceRef.current) balanceRef.current.textContent = formatEmber(value); }, []);
  const setStatus = useCallback((text: string) => { if (statusRef.current) statusRef.current.textContent = text; }, []);
  const setWin = useCallback((value: number) => {
    const node = winRef.current;
    if (!node) return;
    node.textContent = formatEmber(value);
    node.parentElement?.classList.toggle('is-win', value > 0);
  }, []);
  const setFreeCounter = useCallback((text: string) => {
    const node = freeRef.current;
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('is-visible', text.length > 0);
  }, []);

  function stopAuto(message?: string) {
    if (!autoRef.current) return;
    autoRef.current = null;
    setAuto(null);
    if (message) toast.info(message);
  }

  const showOverlay = useCallback((next: Overlay) => new Promise<void>(resolve => {
    overlayResolve.current = resolve;
    setOverlay(next);
  }), []);
  const dismissOverlay = useCallback(() => {
    setOverlay(null);
    const resolve = overlayResolve.current;
    overlayResolve.current = null;
    resolve?.();
  }, []);

  const barTarget = useCallback(() => {
    const active = document.querySelector('.slot-mult__step.is-active');
    if (!active) return null;
    const rect = active.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, []);

  /** Play a script on the forge. `baseEmber` is the balance shown before any win of this script lands. */
  const play = useCallback(async (script: SlotSpinResult, baseEmber: number, startedAt: number, state: SlotState) => {
    if (!reels.current || !bar.current || !audio.current) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setFreeCounter('');
    setWin(0);
    await playSpin(script, {
      reels: reels.current, bar: bar.current, audio: audio.current, math: state.math, fast, reducedMotion, haptics, signal: abort.signal, spinStartedAt: startedAt,
      onStatus: setStatus,
      onTotal: total => { setBalance(baseEmber + total); setWin(total); },
      onFreeSpin: (current, total, featureWin) => setFreeCounter(`Lượt miễn phí ${current}/${total} · ${formatEmber(featureWin)} Ember`),
      overlay: showOverlay,
      barTarget,
    });
    setFreeCounter('');
  }, [fast, reducedMotion, haptics, setStatus, setBalance, setWin, setFreeCounter, showOverlay, barTarget]);

  // First paint: the last spin's final grid, replayed once if it was never watched (reload mid-spin).
  useEffect(() => {
    if (!data || resumed.current || !reels.current) return;
    resumed.current = true;
    const last = data.last;
    if (!last) { reels.current.setGrid(idleGrid(data.math)); setBalance(data.ember); return; }
    reels.current.setGrid(finalGrid(last.script));
    setBalance(data.ember);
    if (read(STORAGE.viewed, '') === last.id) return;
    void (async () => {
      busyRef.current = true;
      setBusy(true);
      setReplaying(true);
      try {
        reels.current?.beginSpin({ fast: true, reducedMotion });
        await play(last.script, data.ember - last.payout, performance.now(), data);
      } catch (error) {
        if (!(error instanceof PlaybackCancelled)) console.error(error);
      } finally {
        write(STORAGE.viewed, last.id);
        setBalance(data.ember);
        reels.current?.setGrid(finalGrid(last.script));
        busyRef.current = false;
        setBusy(false);
        setReplaying(false);
      }
    })();
  }, [data, play, reducedMotion, setBalance]);

  const spin = useCallback(async (): Promise<'done' | 'stopped'> => {
    const state = queryClient.getQueryData<SlotState>(slotKey);
    if (!state || busyRef.current || !reels.current) return 'stopped';
    const stake = state.config.betLevels[Math.min(betIndex, state.config.betLevels.length - 1)];
    if (state.ember < stake) { toast.error(`Không đủ Ember (còn ${formatEmber(state.ember)}).`); return 'stopped'; }
    busyRef.current = true;
    setBusy(true);
    setReplaying(false);
    audio.current?.unlock();
    audio.current?.startReel();
    reels.current.beginSpin({ fast, reducedMotion });
    bar.current?.setMode('base');
    bar.current?.setStep(0);
    setStatus('');
    const startedAt = performance.now();
    setBalance(state.ember - stake);
    let outcome: 'done' | 'stopped' = 'done';
    try {
      const response = await cardsApi.slotSpin({ operationId: crypto.randomUUID(), expectedRevision: state.revision }, stake);
      queryClient.setQueryData<SlotState>(slotKey, current => current ? { ...current, ember: response.ember, revision: response.revision, seed: response.seed ?? current.seed, last: response.spin } : current);
      await play(response.spin.script, state.ember - stake, startedAt, state);
      write(STORAGE.viewed, response.spin.id);
      setBalance(response.ember);
      void queryClient.invalidateQueries({ queryKey: historyKey });
      const plan = autoRef.current;
      if (plan) {
        plan.lossSoFar += stake - response.spin.payout;
        if (response.spin.freeSpins > 0) { stopAuto('Tự động quay dừng vì vào vòng miễn phí.'); outcome = 'stopped'; }
        else if (plan.stopOnWinX > 0 && response.spin.payout >= stake * plan.stopOnWinX) { stopAuto(`Tự động quay dừng: thắng ${formatEmber(response.spin.payout)} Ember.`); outcome = 'stopped'; }
        else if (plan.stopOnLoss > 0 && plan.lossSoFar >= plan.stopOnLoss * stake) { stopAuto(`Tự động quay dừng: đã lỗ ${formatEmber(plan.lossSoFar)} Ember.`); outcome = 'stopped'; }
      }
    } catch (error) {
      outcome = 'stopped';
      if (error instanceof PlaybackCancelled) { /* a newer action took over */ } else {
        audio.current?.stopReel();
        const latest = queryClient.getQueryData<SlotState>(slotKey);
        reels.current?.setGrid(latest?.last ? finalGrid(latest.last.script) : idleGrid(state.math));
        setBalance(latest?.ember ?? state.ember);
        toast.error(error instanceof ApiRequestError ? error.message : 'Không quay được. Hãy thử lại.');
        void query.refetch();
        stopAuto();
      }
    } finally {
      audio.current?.stopReel();
      busyRef.current = false;
      setBusy(false);
    }
    return outcome;
  }, [betIndex, fast, reducedMotion, play, queryClient, query, toast, setBalance, setStatus]);

  // Auto play: one spin after another while the plan allows it.
  useEffect(() => {
    if (!auto || busy) return;
    const plan = autoRef.current;
    if (!plan || plan.remaining <= 0) { stopAuto(); return; }
    const timer = window.setTimeout(() => {
      const current = autoRef.current;
      if (!current) return;
      current.remaining -= 1;
      setAuto({ ...current });
      void spin().then(result => { if (result === 'stopped') stopAuto(); });
    }, fast ? 120 : 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, busy, fast, spin]);

  // Space or Enter spins when nothing else has focus.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      const target = event.target as HTMLElement | null;
      if (dialog || overlay || (target && target !== document.body && !target.classList.contains('slot-page'))) return;
      event.preventDefault();
      if (autoRef.current) stopAuto();
      else void spin();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, overlay, spin]);

  function onSpinButton() {
    if (autoRef.current) { stopAuto(); return; }
    void spin();
  }

  function startAuto(count: number, stopOnWinX: number, stopOnLoss: number) {
    audio.current?.unlock();
    const plan: AutoPlan = { remaining: count, stopOnWinX, stopOnLoss, lossSoFar: 0 };
    autoRef.current = plan;
    setAuto({ ...plan });
    setDialog(null);
  }

  async function replayHistory(summary: SlotSpinSummary) {
    const state = queryClient.getQueryData<SlotState>(slotKey);
    if (!state || busyRef.current) return;
    setDialog(null);
    busyRef.current = true;
    setBusy(true);
    setReplaying(true);
    try {
      audio.current?.unlock();
      const { spin: full } = await cardsApi.slotSpinById(summary.id);
      reels.current?.beginSpin({ fast: true, reducedMotion });
      audio.current?.startReel();
      await play(full.script, state.ember, performance.now(), state);
    } catch (error) {
      if (!(error instanceof PlaybackCancelled)) toast.error(error instanceof ApiRequestError ? error.message : 'Không tải được lượt quay.');
    } finally {
      audio.current?.stopReel();
      const latest = queryClient.getQueryData<SlotState>(slotKey);
      if (latest) { reels.current?.setGrid(latest.last ? finalGrid(latest.last.script) : idleGrid(latest.math)); setBalance(latest.ember); }
      busyRef.current = false;
      setBusy(false);
      setReplaying(false);
    }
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
    return <Page title="Ember Slot" back="/friends/cards" bell={false} className="slot-page">
      <div className="slot-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Ember Slot. Hãy thử lại.'}</p>
        <button type="button" className="slot-btn slot-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data) return <Page title="Ember Slot" back="/friends/cards" bell={false} width="wide" className="slot-page"><Skeleton height={320} count={2} /></Page>;

  const canSpin = !busy && data.ember >= bet;
  const freeStartIndex = data.math.multiplierSteps.indexOf(data.math.freeStartMultiplier);

  return <Page title="Ember Slot" back="/friends/cards" bell={false} width="wide" className={`slot-page${calm ? ' is-calm' : ''}`} actions={headerActions}>
    <div className={`slot${fast ? ' is-fast' : ''}`}>
      <div className="slot__main">
        <SlotMultiplierBar ref={bar} steps={data.math.multiplierSteps} freeStartIndex={freeStartIndex} />
        <section className="slot-stage" aria-label="Lò rèn">
          <div className="slot-stage__forge">
            <SlotReels ref={reels} columnHeights={data.math.columnHeights} reducedMotion={reducedMotion} />
            <div ref={freeRef} className="slot-free-counter" aria-live="polite" />
            {replaying && <span className="slot-replay-tag">Đang xem lại</span>}
            {overlay && <SlotOverlay overlay={overlay} onDone={dismissOverlay} reducedMotion={reducedMotion} />}
          </div>
          <div className="slot-plaque">
            <span className="slot-plaque__label">Thắng</span>
            <strong ref={winRef} className="slot-plaque__amount slot-tabular">0</strong>
            <p ref={statusRef} className="slot-plaque__sub" aria-live="polite" />
          </div>
        </section>

        <section className="slot-controls" aria-label="Điều khiển">
          <div className="slot-bet" role="group" aria-label="Mức cược">
            <button type="button" className="slot-bet__btn" aria-label="Giảm mức cược" disabled={busy || betIndex <= 0} onClick={() => setBetIndex(index => Math.max(0, index - 1))}>−</button>
            <div className="slot-bet__value"><span>Cược</span><strong className="slot-tabular">{formatEmber(bet)}</strong><span>Ember</span></div>
            <button type="button" className="slot-bet__btn" aria-label="Tăng mức cược" disabled={busy || betIndex >= data.config.betLevels.length - 1} onClick={() => setBetIndex(index => Math.min(data.config.betLevels.length - 1, index + 1))}>+</button>
          </div>
          <button type="button" className={`slot-spin${busy ? ' is-busy' : ''}${auto ? ' is-auto' : ''}`} disabled={!auto && !canSpin} onClick={onSpinButton} aria-label={auto ? `Dừng tự động quay, còn ${autoCountLabel(auto.remaining)} lượt` : 'Quay'}>
            <span className="slot-spin__ring" aria-hidden="true" />
            {auto ? <><span className="slot-spin__count">{autoCountLabel(auto.remaining)}</span><span className="slot-spin__label">Dừng</span></> : <span className="slot-spin__label">Quay</span>}
          </button>
          <div className="slot-toggles">
            <button type="button" className={`slot-round${fast ? ' is-on' : ''}`} aria-pressed={fast} aria-label="Quay nhanh" onClick={() => setFast(value => !value)}><Icon name="zap" size={18} /><small>Nhanh</small></button>
            <button type="button" className={`slot-round${auto ? ' is-on' : ''}`} disabled={busy && !auto} aria-label={auto ? `Dừng tự động, còn ${autoCountLabel(auto.remaining)} lượt` : 'Tự động quay'} onClick={() => (auto ? stopAuto() : setDialog('auto'))}><Icon name="refresh" size={18} /><small>{auto ? autoCountLabel(auto.remaining) : 'Tự động'}</small></button>
          </div>
          {data.ember < bet && !busy && <p className="slot-hint" role="status">Không đủ Ember cho mức cược này (còn {formatEmber(data.ember)}).</p>}
        </section>
      </div>

      <aside className="slot-side" aria-label="Lịch sử và bảng trả thưởng">
        <HistoryList spins={history.data?.spins ?? []} loading={history.isLoading} busy={busy} onReplay={summary => void replayHistory(summary)} compact />
        <PaytableCompact math={data.math} bet={bet} onOpen={() => setDialog('paytable')} />
      </aside>
    </div>

    <SlotDialog open={dialog === 'menu'} title="Ember Slot" onClose={() => setDialog(null)}>
      <ul className="slot-menu">
        <li><button type="button" onClick={() => setDialog('paytable')}><Icon name="list" size={18} /> Bảng trả thưởng</button></li>
        <li><button type="button" onClick={() => setDialog('rules')}><Icon name="bookOpen" size={18} /> Luật chơi</button></li>
        <li><button type="button" onClick={() => setDialog('fairness')}><Icon name="shield" size={18} /> Kiểm chứng công bằng</button></li>
        <li><button type="button" onClick={() => setDialog('history')}><Icon name="clock" size={18} /> Lịch sử lượt quay</button></li>
      </ul>
      <div className="slot-menu__switches">
        <label><Switch checked={!muted} onChange={() => toggleMute()} ariaLabel="Âm thanh" /><span>Âm thanh</span></label>
        <label><Switch checked={haptics} onChange={setHaptics} ariaLabel="Rung khi thắng lớn" /><span>Rung khi thắng lớn</span></label>
        <label><Switch checked={fast} onChange={setFast} ariaLabel="Quay nhanh" /><span>Quay nhanh</span></label>
        <label><Switch checked={!calm} onChange={on => { setCalm(!on); write(STORAGE.calm, on ? '0' : '1'); }} ariaLabel="Hiệu ứng nền" /><span>Hiệu ứng nền<small>Tro bay, đèn lồng đung đưa, than hồng nhấp nháy. Tắt nếu máy bị giật hoặc bấm Quay không phản hồi.</small></span></label>
      </div>
      <p className="slot-dialog__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </SlotDialog>

    <SlotDialog open={dialog === 'paytable'} title="Bảng trả thưởng" onClose={() => setDialog(null)} wide>
      <Paytable math={data.math} bet={bet} />
    </SlotDialog>

    <SlotDialog open={dialog === 'rules'} title="Luật chơi" onClose={() => setDialog(null)}>
      <Rules math={data.math} maxWin={data.config.maxWinMultiplier} />
    </SlotDialog>

    <SlotDialog open={dialog === 'fairness'} title="Kiểm chứng công bằng" onClose={() => setDialog(null)} wide>
      <Fairness state={data} spins={history.data?.spins ?? []} knownMath={knownMath} busy={busy} onRotated={next => { queryClient.setQueryData<SlotState>(slotKey, current => current ? { ...current, seed: next.seed, ember: next.ember, revision: next.revision } : current); void queryClient.invalidateQueries({ queryKey: historyKey }); }} />
    </SlotDialog>

    <SlotDialog open={dialog === 'history'} title="Lịch sử lượt quay" onClose={() => setDialog(null)}>
      <HistoryList spins={history.data?.spins ?? []} loading={history.isLoading} busy={busy} onReplay={summary => void replayHistory(summary)} />
    </SlotDialog>

    <SlotDialog open={dialog === 'auto'} title="Tự động quay" onClose={() => setDialog(null)}>
      <AutoForm bet={bet} onStart={startAuto} />
    </SlotDialog>
  </Page>;
}

// ---- overlay -----------------------------------------------------------------------------------------------------

function SlotOverlay({ overlay, onDone, reducedMotion }: { overlay: Overlay; onDone: () => void; reducedMotion: boolean }) {
  const amountRef = useRef<HTMLElement>(null);
  /** Zero duration: the banner waits for the player's button instead of timing out or tapping through. */
  const manual = overlay.durationMs <= 0;
  useEffect(() => {
    const timer = manual ? 0 : window.setTimeout(onDone, overlay.durationMs);
    let raf = 0;
    if (overlay.amount > 0 && amountRef.current) {
      const node = amountRef.current;
      const duration = reducedMotion ? 1 : Math.min(1800, overlay.durationMs * 0.6);
      const start = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        node.textContent = formatEmber(Math.round(overlay.amount * eased));
        if (t < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }
    return () => { if (timer) window.clearTimeout(timer); cancelAnimationFrame(raf); };
  }, [overlay, onDone, reducedMotion, manual]);
  const multiple = overlay.bet ? overlay.amount / overlay.bet : 0;
  const title = overlay.kind === 'freeIntro' ? 'Vòng quay miễn phí' : overlay.kind === 'freeOutro' ? 'Kết thúc vòng miễn phí' : overlay.kind === 'maxWin' ? 'Thắng tối đa' : overlay.tier === 'super' ? 'Siêu thắng' : overlay.tier === 'mega' ? 'Thắng rất lớn' : 'Thắng lớn';
  if (overlay.kind === 'freeIntro') {
    return <div className="slot-overlay slot-overlay--freeIntro is-manual" role="dialog" aria-label={title}>
      <span className="slot-overlay__eyebrow">Ba Trăng Dark Within</span>
      <strong className="slot-overlay__title">{title}</strong>
      <span className="slot-overlay__big">Bạn nhận được <b>{overlay.spins}</b> lượt</span>
      <span className="slot-overlay__multiple">Mỗi lượt bắt đầu ở ×8 · khung lửa xuất hiện nhiều hơn</span>
      <button type="button" className="slot-overlay__cta" onClick={onDone} autoFocus>Quay ngay</button>
      {!manual && <span className="slot-overlay__hint">Chạm để tiếp tục</span>}
    </div>;
  }
  return <button type="button" className={`slot-overlay slot-overlay--${overlay.kind}${overlay.tier ? ` slot-overlay--${overlay.tier}` : ''}`} onClick={onDone} aria-label={`${title}. Chạm để tiếp tục`}>
    <span className="slot-overlay__eyebrow">{overlay.kind === 'freeOutro' ? `${overlay.spins} lượt` : 'Ember Slot'}</span>
    <strong className="slot-overlay__title">{title}</strong>
    <span className="slot-overlay__big"><b ref={amountRef} className="slot-tabular">0</b> Ember</span>
    {multiple >= 1 && <span className="slot-overlay__multiple">×{multiple.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tiền cược</span>}
    <span className="slot-overlay__hint">Chạm để tiếp tục</span>
  </button>;
}

// ---- dialogs -------------------------------------------------------------------------------------------------------

function SlotDialog({ open, title, onClose, children, wide = false }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const wanted = useRef(open);
  const titleId = useId();
  useEffect(() => {
    const element = ref.current;
    wanted.current = open;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  // The native close event also fires when the page closes this dialog to open another; only a user close reports.
  const onNativeClose = () => { if (wanted.current) onClose(); };
  return <dialog ref={ref} className={`slot-dialog${wide ? ' slot-dialog--wide' : ''}`} aria-labelledby={titleId} onClose={onNativeClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="slot-dialog__inner">
      <header className="slot-dialog__head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="slot-icon-btn" aria-label="Đóng" onClick={onClose}><Icon name="x" size={18} /></button>
      </header>
      {open && children}
    </div>
  </dialog>;
}

function SymbolArt({ id, size = 40 }: { id: number; size?: number }) {
  return <svg className="slot-symbol-art" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true"><use href={symbolHref(id)} /></svg>;
}

function Paytable({ math, bet }: { math: SlotMath; bet: number }) {
  const pay = (tenths: number) => formatEmber((tenths * bet) / 10);
  return <div className="slot-paytable">
    <p className="slot-dialog__note">Trả thưởng cho <strong>mỗi cách</strong> ở mức cược {formatEmber(bet)} Ember. Một cách là một chuỗi biểu tượng giống nhau trên các cột liền kề tính từ cột 1; số cách bằng tích số ô khớp ở từng cột, tối đa {math.ways.toLocaleString('vi-VN')}.</p>
    <table className="slot-paytable__table">
      <thead><tr><th scope="col">Biểu tượng</th><th scope="col">3 cột</th><th scope="col">4 cột</th><th scope="col">5 cột</th><th scope="col">6 cột</th></tr></thead>
      <tbody>
        {math.paytable.map((row, id) => <tr key={id} className={`is-${math.symbols[id]?.group ?? 'low'}`}>
          <th scope="row"><span className="slot-paytable__sym"><SymbolArt id={id} /><span>{math.symbols[id]?.name ?? SYMBOL_NAMES[symbolKey(id)]}</span></span></th>
          {row.map((tenths, index) => <td key={index} className="slot-tabular">{pay(tenths)}</td>)}
        </tr>)}
      </tbody>
    </table>
    <ul className="slot-paytable__special">
      <li><SymbolArt id={8} size={48} /><div><strong>Ấn Ember (Wild)</strong><span>Thay cho mọi biểu tượng thường, không thay Trăng. Chỉ sinh ra khi một biểu tượng có <em>khung lửa</em> nằm trong khoản thắng: thay vì nổ, nó cháy thành Ấn Ember cho lần rơi tầng sau. Khung lửa chỉ xuất hiện ở cột 3 và 4.</span></div></li>
      <li><SymbolArt id={9} size={48} /><div><strong>Trăng Dark Within (Scatter)</strong><span>Không nổ khi rơi tầng. {math.scatter.trigger} Trăng trở lên trên lưới cuối mở {math.scatter.spins} lượt quay miễn phí, mỗi Trăng thêm cho +{math.scatter.perExtra} lượt. Trong vòng, {math.scatter.trigger} Trăng cho thêm {math.scatter.retrigger} lượt. Tối đa {math.scatter.max} lượt.</span></div></li>
    </ul>
  </div>;
}

function PaytableCompact({ math, bet, onOpen }: { math: SlotMath; bet: number; onOpen: () => void }) {
  return <section className="slot-side__card">
    <header><h3>Bảng trả thưởng</h3><button type="button" className="slot-link" onClick={onOpen}>Xem đủ</button></header>
    <ul className="slot-paytable-compact">
      {math.paytable.map((row, id) => <li key={id}><SymbolArt id={id} size={28} /><span className="slot-tabular">{formatEmber((row[0] * bet) / 10)} · {formatEmber((row[3] * bet) / 10)}</span></li>)}
    </ul>
    <small>3 cột · 6 cột, mỗi cách, cược {formatEmber(bet)}</small>
  </section>;
}

function Rules({ math, maxWin }: { math: SlotMath; maxWin: number }) {
  return <div className="slot-rules">
    <ol className="slot-steps">
      <li><strong>Lưới hình thoi</strong><span>6 cột cao {math.columnHeights.join('-')}, {math.ways.toLocaleString('vi-VN')} cách thắng. Thắng khi một biểu tượng xuất hiện trên ít nhất {math.minMatchColumns} cột liền kề tính từ cột trái.</span></li>
      <li><strong>Rơi tầng</strong><span>Biểu tượng thắng nổ thành tàn than, các ô phía trên rơi xuống và ô mới rơi vào. Lặp lại đến khi không còn thắng.</span></li>
      <li><strong>Hệ số gấp đôi</strong><span>Lượt thường bắt đầu ×1. Mỗi lần rơi tầng có thắng, hệ số gấp đôi: {math.multiplierSteps.map(step => `×${step}`).join(' → ')}, rồi giữ ở ×{math.multiplierSteps[math.multiplierSteps.length - 1]}.</span></li>
      <li><strong>Khung lửa</strong><span>Ở cột 3 và 4, một biểu tượng có thể mang khung lửa. Nằm trong khoản thắng thì nó không nổ mà cháy thành Ấn Ember (Wild) cho lần rơi tầng sau.</span></li>
      <li><strong>Vòng quay miễn phí</strong><span>{math.scatter.trigger} Trăng mở {math.scatter.spins} lượt (+{math.scatter.perExtra} mỗi Trăng thêm). Mỗi lượt miễn phí bắt đầu ở ×{math.freeStartMultiplier}, khung lửa xuất hiện nhiều hơn. Cả vòng được máy chủ tính xong ngay khi mở và cộng Ember một lần; trình duyệt chỉ diễn lại, nên tắt giữa chừng cũng không mất gì.</span></li>
      <li><strong>Trần thắng</strong><span>Tổng thắng một lượt, gồm cả vòng miễn phí, tối đa {maxWin.toLocaleString('vi-VN')}× tiền cược.</span></li>
    </ol>
    <p className="slot-dialog__note">Lối chơi theo thể loại slot rơi tầng với hệ số gấp đôi. Mọi hình, tên và bảng trả thưởng là của Ember Duel. RTP {(math.stats.rtp * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}% (± {(math.stats.rtpConfidence * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%, đo trên {(math.stats.spins / 1e9).toLocaleString('vi-VN')} tỷ lượt mô phỏng), độ biến động cao, tần suất trúng {(math.stats.hitRate * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}%, trung bình 1 trong {math.stats.freeSpinOneIn} lượt vào vòng miễn phí.</p>
  </div>;
}

function HistoryList({ spins, loading, busy, onReplay, compact = false }: { spins: SlotSpinSummary[]; loading: boolean; busy: boolean; onReplay: (spin: SlotSpinSummary) => void; compact?: boolean }) {
  const rows = compact ? spins.slice(0, 8) : spins;
  return <section className={`slot-history${compact ? ' slot-side__card' : ''}`}>
    {compact && <header><h3>Lượt gần đây</h3></header>}
    {loading && rows.length === 0 && <p className="slot-empty">Đang tải…</p>}
    {!loading && rows.length === 0 && <p className="slot-empty">Chưa có lượt quay nào. Bấm Quay để bắt đầu.</p>}
    <ul className="slot-history__list">
      {rows.map(spin => {
        const win = spin.payout > 0;
        return <li key={spin.id}>
          <button type="button" disabled={busy} onClick={() => onReplay(spin)} aria-label={`Xem lại lượt lúc ${timeLabel(spin.createdAt)}, cược ${spin.bet}, nhận ${spin.payout}`}>
            <span className="slot-history__time">{timeLabel(spin.createdAt)}</span>
            <span className="slot-history__bet slot-tabular">{formatEmber(spin.bet)}</span>
            <span className={`slot-history__payout slot-tabular${win ? ' is-win' : ''}`}>{win ? `+${formatEmber(spin.payout)}` : '0'}</span>
            <span className="slot-history__tags">
              {spin.maxMultiplier > 1 && <em className="slot-tag">×{spin.maxMultiplier}</em>}
              {spin.freeSpins > 0 && <em className="slot-tag slot-tag--free">{spin.freeSpins} FS</em>}
              {spin.capped && <em className="slot-tag slot-tag--max">MAX</em>}
            </span>
          </button>
        </li>;
      })}
    </ul>
    {!compact && <p className="slot-dialog__note">Chạm vào một lượt để xem lại kịch bản. Ember đã được cộng lúc quay, xem lại không đổi số dư.</p>}
  </section>;
}

function AutoForm({ bet, onStart }: { bet: number; onStart: (count: number, stopOnWinX: number, stopOnLoss: number) => void }) {
  const [count, setCount] = useState<number>(25);
  const [winStop, setWinStop] = useState<number>(0);
  const [lossStop, setLossStop] = useState<number>(0);
  const infinite = !Number.isFinite(count);
  return <div className="slot-auto">
    <fieldset><legend>Số lượt</legend><div className="slot-choice">{AUTO_COUNTS.map(value => <button key={value} type="button" className={count === value ? 'is-on' : ''} aria-pressed={count === value} aria-label={Number.isFinite(value) ? `${value} lượt` : 'Vô hạn'} onClick={() => setCount(value)}>{autoCountLabel(value)}</button>)}</div></fieldset>
    <fieldset><legend>Dừng khi một lượt thắng từ</legend><div className="slot-choice">{AUTO_WIN_STOPS.map(value => <button key={value} type="button" className={winStop === value ? 'is-on' : ''} aria-pressed={winStop === value} onClick={() => setWinStop(value)}>{value === 0 ? 'Không' : `${value}×`}</button>)}</div></fieldset>
    <fieldset><legend>Dừng khi lỗ quá</legend><div className="slot-choice">{AUTO_LOSS_STOPS.map(value => <button key={value} type="button" className={lossStop === value ? 'is-on' : ''} aria-pressed={lossStop === value} onClick={() => setLossStop(value)}>{value === 0 ? 'Không' : formatEmber(value * bet)}</button>)}</div></fieldset>
    <p className="slot-dialog__note">Luôn tự dừng khi vào vòng miễn phí, khi không đủ Ember hoặc khi bạn rời trang. {infinite ? 'Vô hạn: quay đến khi bạn bấm Dừng hoặc một điều kiện dừng xảy ra.' : `Tổng cược tối đa ${formatEmber(count * bet)} Ember.`}</p>
    <button type="button" className="slot-btn slot-btn--primary" onClick={() => onStart(count, winStop, lossStop)}>{infinite ? 'Bắt đầu quay vô hạn' : `Bắt đầu ${count} lượt`} · {formatEmber(bet)} Ember mỗi lượt</button>
  </div>;
}

interface RotateResult { seed: SlotState['seed']; ember: number; revision: number }

function Fairness({ state, spins, knownMath, busy, onRotated }: { state: SlotState; spins: SlotSpinSummary[]; knownMath: boolean; busy: boolean; onRotated: (next: RotateResult) => void }) {
  const toast = useToast();
  const [clientSeed, setClientSeed] = useState('');
  const [rotating, setRotating] = useState(false);
  const [revealed, setRevealed] = useState<{ serverSeed: string; commit: string; clientSeed: string; nonceEnd: number; ok: boolean | null } | null>(null);
  const [checks, setChecks] = useState<Record<string, 'checking' | 'match' | 'mismatch' | 'error'>>({});
  const verifiable = spins.filter(spin => spin.fairness.serverSeed);

  async function rotate() {
    setRotating(true);
    try {
      const result = await cardsApi.slotRotateSeed(clientSeed.trim() || null);
      onRotated(result);
      if (result.revealed) {
        const ok = (await sha256Hex(result.revealed.serverSeed).catch(() => null)) === result.revealed.commit;
        setRevealed({ ...result.revealed, ok: ok === null ? null : ok });
      }
      setClientSeed('');
      toast.success('Đã đổi seed. Server seed cũ đã được công bố.');
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Không đổi được seed.');
    } finally { setRotating(false); }
  }

  async function verify(spin: SlotSpinSummary) {
    if (!spin.fairness.serverSeed) return;
    setChecks(current => ({ ...current, [spin.id]: 'checking' }));
    try {
      const { spin: full, math } = await cardsApi.slotSpinById(spin.id);
      // A spin is recomputed with the table it was made with; older spins may predate the current math.
      const table = math ?? state.math;
      const replayed = await replaySpin(table, spin.fairness.serverSeed, spin.fairness.clientSeed, spin.fairness.nonce, spin.bet);
      const commitOk = (await sha256Hex(spin.fairness.serverSeed)) === spin.fairness.commit;
      const tableOk = KNOWN_MATH_HASHES[table.version] === table.hash && table.hash === spin.fairness.mathHash;
      setChecks(current => ({ ...current, [spin.id]: commitOk && tableOk && sameScript(replayed, full.script) && replayed.totalWin === full.script.totalWin ? 'match' : 'mismatch' }));
    } catch {
      setChecks(current => ({ ...current, [spin.id]: 'error' }));
    }
  }

  return <div className="slot-fair">
    <dl className="slot-facts">
      <div><dt>Thuật toán</dt><dd><code>{state.seed.algorithm}</code> · HMAC-SHA256(serverSeed, clientSeed:nonce:cursor)</dd></div>
      <div><dt>Toán học</dt><dd><code>{state.math.version}</code> · <code title={state.math.hash}>{shortHash(state.math.hash)}</code> {knownMath ? <span className="slot-verify slot-verify--match"><Icon name="check" size={14} /> trùng bản đã công bố</span> : <span className="slot-verify slot-verify--mismatch"><Icon name="alert" size={14} /> khác bản trình duyệt biết</span>}</dd></div>
      <div className="is-block"><dt>Hash server seed hiện tại (SHA-256, công bố trước khi quay)</dt><dd><code>{state.seed.commit}</code></dd></div>
      <div><dt>Client seed</dt><dd><code>{state.seed.clientSeed}</code></dd></div>
      <div><dt>Nonce kế tiếp</dt><dd>{state.seed.nonce}</dd></div>
    </dl>
    <div className="slot-fair__rotate">
      <label className="slot-field"><span>Client seed mới (tùy chọn)</span><input className="input" value={clientSeed} maxLength={64} placeholder="để trống để tạo ngẫu nhiên" onChange={event => setClientSeed(event.currentTarget.value.replace(/[^A-Za-z0-9_-]/g, ''))} /></label>
      <button type="button" className="slot-btn slot-btn--primary" disabled={rotating || busy} onClick={() => void rotate()}>{rotating ? 'Đang đổi…' : 'Đổi seed và công bố seed cũ'}</button>
    </div>
    {revealed && <div className="slot-fair__revealed">
      <strong>Server seed vừa công bố</strong>
      <code>{revealed.serverSeed}</code>
      <small>Client seed <code>{revealed.clientSeed}</code> · {revealed.nonceEnd} lượt · {revealed.ok === null ? 'trình duyệt không tự kiểm được hash' : revealed.ok ? 'SHA-256 trùng với hash đã công bố' : 'SHA-256 KHÔNG trùng hash đã công bố'}</small>
    </div>}
    <h3>Kiểm lại lượt đã quay</h3>
    {verifiable.length === 0 && <p className="slot-dialog__note">Lượt quay chỉ kiểm lại được sau khi seed của nó đã được công bố. Hãy đổi seed, rồi các lượt cũ sẽ hiện ở đây.</p>}
    <ul className="slot-fair__list">
      {verifiable.slice(0, 15).map(spin => <li key={spin.id}>
        <span>{timeLabel(spin.createdAt)} · nonce {spin.fairness.nonce}</span>
        <span className="slot-tabular">{formatEmber(spin.bet)} → {formatEmber(spin.payout)}</span>
        <button type="button" className="slot-link" disabled={checks[spin.id] === 'checking'} onClick={() => void verify(spin)}>{checks[spin.id] === 'checking' ? 'Đang tính…' : checks[spin.id] === 'match' ? '✓ Khớp' : checks[spin.id] === 'mismatch' ? '✗ Lệch' : checks[spin.id] === 'error' ? 'Lỗi, thử lại' : 'Tính lại'}</button>
      </li>)}
    </ul>
    <p className="slot-dialog__note">Trình duyệt tính lại toàn bộ lượt quay từ server seed, client seed, nonce và bảng toán đã công bố, rồi so với kịch bản đã lưu. Vì hash của server seed được công bố trước khi bạn quay, máy chủ không thể đổi kết quả sau khi biết tiền cược.</p>
  </div>;
}

export type { SlotSpinView };
