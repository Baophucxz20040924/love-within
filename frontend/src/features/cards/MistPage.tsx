import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { Switch } from '../../components/Switch';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { MistGrid, type MistGridHandle } from './MistGrid';
import { MistAudio } from './mistAudio';
import { KNOWN_MIST_HASHES, MIST_SCATTER, ORB, replayMist, sameMistScript, stakeFor } from './mistEngine';
import { PlaybackCancelled, formatEmber, playMist, type MistOverlay } from './mistPlayback';
import { MIST_SYMBOL_NAMES, mistSymbolHref, mistSymbolKey, orbHref, orbTier } from './mistSymbols';
import type { MistMath, MistMode, MistSpinResult, MistState } from './mistTypes';
import { sha256Hex } from './slotEngine';
import { AutoForm, Fairness, HistoryList, SlotDialog, autoCountLabel, calmDevice, readStorage as read, reducedMotionQuery, writeStorage as write, type HistoryRow } from './slotShared';
import './cards.css';
import './slot.css';
import './mist.css';

const mistKey = ['friends', 'cards', 'slot', 'mist'] as const;
const historyKey = [...mistKey, 'history'] as const;
const STORAGE = { bet: 'lw.mist.bet', fast: 'lw.mist.fast', haptics: 'lw.slot.haptics', viewed: 'lw.mist.viewed', calm: 'lw.slot.calm', ante: 'lw.mist.ante' } as const;

type DialogName = 'menu' | 'paytable' | 'rules' | 'fairness' | 'history' | 'auto' | 'buy' | null;
interface AutoPlan { remaining: number; stopOnWinX: number; stopOnLoss: number; lossSoFar: number }

/** The grid a finished script leaves on screen. */
function finalGrid(script: MistSpinResult): number[] {
  const round = script.free.length ? script.free[script.free.length - 1] : script.base;
  return round.steps[round.steps.length - 1].grid;
}
/** A quiet grid for first paint: the first cells of each base strip, eyes and orbs swapped for a crystal. */
function idleGrid(math: MistMath): number[] {
  return math.strips.base.flatMap(strip => strip.slice(11, 11 + math.rows).map(value => (value >= MIST_SCATTER ? 8 : value)));
}

export function MistPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: mistKey, queryFn: ({ signal }) => cardsApi.mistState(signal), staleTime: 60_000, refetchOnWindowFocus: false });
  const history = useQuery({ queryKey: historyKey, queryFn: ({ signal }) => cardsApi.mistHistory(30, signal), staleTime: 5_000 });

  const [betIndex, setBetIndex] = useState(() => Number(read(STORAGE.bet, '2')));
  const [fast, setFast] = useState(() => read(STORAGE.fast, '0') === '1');
  const [ante, setAnte] = useState(() => read(STORAGE.ante, '0') === '1');
  const [haptics, setHaptics] = useState(() => read(STORAGE.haptics, '1') === '1');
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [replaying, setReplaying] = useState(false);
  const [auto, setAuto] = useState<AutoPlan | null>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [overlay, setOverlay] = useState<MistOverlay | null>(null);
  const [reducedMotion, setReducedMotion] = useState(reducedMotionQuery);
  const [calm, setCalm] = useState(() => {
    const stored = read(STORAGE.calm, '');
    return stored === '1' ? true : stored === '0' ? false : calmDevice();
  });

  const grid = useRef<MistGridHandle>(null);
  const audio = useRef<MistAudio | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const winRef = useRef<HTMLElement>(null);
  const plaqueRef = useRef<HTMLDivElement>(null);
  const balanceRef = useRef<HTMLElement>(null);
  const freeRef = useRef<HTMLDivElement>(null);
  const totalRef = useRef<HTMLDivElement>(null);
  const totalValueRef = useRef<HTMLElement>(null);
  const controller = useRef<AbortController | null>(null);
  const overlayResolve = useRef<(() => void) | null>(null);
  const autoRef = useRef<AutoPlan | null>(null);
  const busyRef = useRef(false);
  const resumed = useRef(false);
  /** Whether tiles are on screen (so the next spin drops them out first). */
  const shown = useRef(false);

  const data = query.data;
  const levels = data?.config.betLevels ?? [];
  const bet = data ? levels[Math.min(betIndex, levels.length - 1)] ?? levels[0] : 0;
  const stake = data ? stakeFor(data.math, bet, ante ? 'ante' : 'base') : 0;
  const buyCost = data ? stakeFor(data.math, bet, 'buy') : 0;
  const knownMath = data ? KNOWN_MIST_HASHES[data.math.version] === data.math.hash : false;

  useEffect(() => {
    const instance = new MistAudio();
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
  useEffect(() => { grid.current?.setBusy(busy); }, [busy]);
  useEffect(() => { write(STORAGE.fast, fast ? '1' : '0'); }, [fast]);
  useEffect(() => { write(STORAGE.ante, ante ? '1' : '0'); }, [ante]);
  useEffect(() => { write(STORAGE.haptics, haptics ? '1' : '0'); }, [haptics]);

  const setBalance = useCallback((value: number) => { if (balanceRef.current) balanceRef.current.textContent = formatEmber(value); }, []);
  const setStatus = useCallback((text: string) => { if (statusRef.current) statusRef.current.textContent = text; }, []);
  const setWin = useCallback((value: number) => {
    const node = winRef.current;
    if (!node) return;
    node.textContent = formatEmber(value);
    plaqueRef.current?.classList.toggle('is-win', value > 0);
  }, []);
  const setFreeCounter = useCallback((text: string) => {
    const node = freeRef.current;
    if (!node) return;
    node.textContent = text;
    node.classList.toggle('is-visible', text.length > 0);
  }, []);
  const setTotalMultiplier = useCallback((value: number | null) => {
    const box = totalRef.current, label = totalValueRef.current;
    if (!box || !label) return;
    box.classList.toggle('is-visible', value !== null);
    if (value !== null) {
      const previous = label.textContent;
      label.textContent = `×${value}`;
      if (previous !== `×${value}` && value > 0) {
        box.classList.remove('is-bump');
        void box.offsetWidth;
        box.classList.add('is-bump');
      }
    }
  }, []);

  function stopAuto(message?: string) {
    if (!autoRef.current) return;
    autoRef.current = null;
    setAuto(null);
    if (message) toast.info(message);
  }

  const showOverlay = useCallback((next: MistOverlay) => new Promise<void>(resolve => {
    overlayResolve.current = resolve;
    setOverlay(next);
  }), []);
  const dismissOverlay = useCallback(() => {
    setOverlay(null);
    const resolve = overlayResolve.current;
    overlayResolve.current = null;
    resolve?.();
  }, []);

  const centerOf = (node: HTMLElement | null) => {
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  /** Play a script on the gate. `baseEmber` is the balance shown before any win of this script lands. */
  const play = useCallback(async (script: MistSpinResult, baseEmber: number, state: MistState) => {
    if (!grid.current || !audio.current) return;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setFreeCounter('');
    setTotalMultiplier(null);
    setWin(0);
    try {
      await playMist(script, {
        grid: grid.current, audio: audio.current, math: state.math, fast, reducedMotion, haptics, signal: abort.signal, dropOutFirst: shown.current,
        onStatus: setStatus,
        onTotal: total => { setBalance(baseEmber + total); setWin(total); },
        onFreeSpin: (current, total, featureWin) => setFreeCounter(`Lượt miễn phí ${current}/${total} · ${formatEmber(featureWin)} Ember`),
        onTotalMultiplier: setTotalMultiplier,
        overlay: showOverlay,
        winTarget: () => centerOf(plaqueRef.current),
        totalTarget: () => centerOf(totalRef.current),
      });
    } finally {
      shown.current = true;
      setFreeCounter('');
      setTotalMultiplier(null);
      grid.current?.setFreeMode(false);
      audio.current?.stopMusic();
    }
  }, [fast, reducedMotion, haptics, setStatus, setBalance, setWin, setFreeCounter, setTotalMultiplier, showOverlay]);

  // First paint: the last spin's final grid, replayed once if it was never watched (reload mid-spin).
  useEffect(() => {
    if (!data || resumed.current || !grid.current) return;
    resumed.current = true;
    const last = data.last;
    if (!last) { grid.current.setGrid(idleGrid(data.math)); shown.current = true; setBalance(data.ember); return; }
    grid.current.setGrid(finalGrid(last.script));
    shown.current = true;
    setBalance(data.ember);
    if (read(STORAGE.viewed, '') === last.id) return;
    void (async () => {
      busyRef.current = true;
      setBusy(true);
      setReplaying(true);
      try {
        await play(last.script, data.ember - last.payout, data);
      } catch (error) {
        if (!(error instanceof PlaybackCancelled)) console.error(error);
      } finally {
        write(STORAGE.viewed, last.id);
        setBalance(data.ember);
        grid.current?.setGrid(finalGrid(last.script));
        busyRef.current = false;
        setBusy(false);
        setReplaying(false);
      }
    })();
  }, [data, play, setBalance]);

  const spin = useCallback(async (mode: MistMode): Promise<'done' | 'stopped'> => {
    const state = queryClient.getQueryData<MistState>(mistKey);
    if (!state || busyRef.current || !grid.current) return 'stopped';
    const level = state.config.betLevels[Math.min(betIndex, state.config.betLevels.length - 1)];
    const cost = stakeFor(state.math, level, mode);
    if (state.ember < cost) { toast.error(`Không đủ Ember (cần ${formatEmber(cost)}, còn ${formatEmber(state.ember)}).`); return 'stopped'; }
    busyRef.current = true;
    setBusy(true);
    setReplaying(false);
    audio.current?.unlock();
    audio.current?.startDrone();
    setStatus(mode === 'buy' ? 'Đang mua vòng…' : '');
    setBalance(state.ember - cost);
    let outcome: 'done' | 'stopped' = 'done';
    try {
      const request = cardsApi.mistSpin({ operationId: crypto.randomUUID(), expectedRevision: state.revision }, level, mode);
      // The old grid leaves while the server answers, so the spin feels instant.
      const dropOut = shown.current ? grid.current.dropOut({ fast, reducedMotion }).then(() => { shown.current = false; }) : Promise.resolve();
      if (shown.current) audio.current?.whoosh();
      const [response] = await Promise.all([request, dropOut]);
      queryClient.setQueryData<MistState>(mistKey, current => current ? { ...current, ember: response.ember, revision: response.revision, seed: response.seed ?? current.seed, last: response.spin } : current);
      await play(response.spin.script, state.ember - cost, state);
      write(STORAGE.viewed, response.spin.id);
      setBalance(response.ember);
      void queryClient.invalidateQueries({ queryKey: historyKey });
      const plan = autoRef.current;
      if (plan) {
        plan.lossSoFar += cost - response.spin.payout;
        if (response.spin.freeSpins > 0) { stopAuto('Tự động quay dừng vì vào vòng miễn phí.'); outcome = 'stopped'; }
        else if (plan.stopOnWinX > 0 && response.spin.payout >= level * plan.stopOnWinX) { stopAuto(`Tự động quay dừng: thắng ${formatEmber(response.spin.payout)} Ember.`); outcome = 'stopped'; }
        else if (plan.stopOnLoss > 0 && plan.lossSoFar >= plan.stopOnLoss * level) { stopAuto(`Tự động quay dừng: đã lỗ ${formatEmber(plan.lossSoFar)} Ember.`); outcome = 'stopped'; }
      }
    } catch (error) {
      outcome = 'stopped';
      if (error instanceof PlaybackCancelled) { /* a newer action took over */ } else {
        const latest = queryClient.getQueryData<MistState>(mistKey);
        grid.current?.setGrid(latest?.last ? finalGrid(latest.last.script) : idleGrid(state.math));
        shown.current = true;
        setBalance(latest?.ember ?? state.ember);
        toast.error(error instanceof ApiRequestError ? error.message : 'Không quay được. Hãy thử lại.');
        void query.refetch();
        stopAuto();
      }
    } finally {
      audio.current?.stopDrone();
      busyRef.current = false;
      setBusy(false);
    }
    return outcome;
  }, [betIndex, fast, reducedMotion, play, queryClient, query, toast, setBalance, setStatus]);

  // Auto play: one spin after another while the plan allows it. Ante stays as set.
  useEffect(() => {
    if (!auto || busy) return;
    const plan = autoRef.current;
    if (!plan || plan.remaining <= 0) { stopAuto(); return; }
    const timer = window.setTimeout(() => {
      const current = autoRef.current;
      if (!current) return;
      current.remaining -= 1;
      setAuto({ ...current });
      void spin(ante ? 'ante' : 'base').then(result => { if (result === 'stopped') stopAuto(); });
    }, fast ? 120 : 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto, busy, fast, ante, spin]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      const target = event.target as HTMLElement | null;
      if (dialog || overlay || (target && target !== document.body && !target.classList.contains('slot-page'))) return;
      event.preventDefault();
      if (autoRef.current) stopAuto();
      else void spin(ante ? 'ante' : 'base');
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dialog, overlay, spin, ante]);

  function onSpinButton() {
    if (autoRef.current) { stopAuto(); return; }
    void spin(ante ? 'ante' : 'base');
  }

  function startAuto(count: number, stopOnWinX: number, stopOnLoss: number) {
    audio.current?.unlock();
    const plan: AutoPlan = { remaining: count, stopOnWinX, stopOnLoss, lossSoFar: 0 };
    autoRef.current = plan;
    setAuto({ ...plan });
    setDialog(null);
  }

  function confirmBuy() {
    setDialog(null);
    void spin('buy');
  }

  async function replayHistory(summary: HistoryRow) {
    const state = queryClient.getQueryData<MistState>(mistKey);
    if (!state || busyRef.current) return;
    setDialog(null);
    busyRef.current = true;
    setBusy(true);
    setReplaying(true);
    try {
      audio.current?.unlock();
      const { spin: full } = await cardsApi.mistSpinById(summary.id);
      await play(full.script, state.ember, state);
    } catch (error) {
      if (!(error instanceof PlaybackCancelled)) toast.error(error instanceof ApiRequestError ? error.message : 'Không tải được lượt quay.');
    } finally {
      const latest = queryClient.getQueryData<MistState>(mistKey);
      if (latest) { grid.current?.setGrid(latest.last ? finalGrid(latest.last.script) : idleGrid(latest.math)); shown.current = true; setBalance(latest.ember); }
      busyRef.current = false;
      setBusy(false);
      setReplaying(false);
    }
  }

  async function verifySpin(spin: HistoryRow): Promise<boolean> {
    if (!spin.fairness.serverSeed || !data) return false;
    const { spin: full, math } = await cardsApi.mistSpinById(spin.id);
    const table = math ?? data.math;
    const replayed = await replayMist(table, spin.fairness.serverSeed, spin.fairness.clientSeed, spin.fairness.nonce, spin.bet, spin.mode ?? 'base');
    const commitOk = (await sha256Hex(spin.fairness.serverSeed)) === spin.fairness.commit;
    const tableOk = KNOWN_MIST_HASHES[table.version] === table.hash && table.hash === spin.fairness.mathHash;
    return commitOk && tableOk && sameMistScript(replayed, full.script) && replayed.totalWin === full.script.totalWin;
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
    return <Page title="Sương Đen" back="/friends/cards/slot" bell={false} className="slot-page mist-page">
      <div className="slot-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được Sương Đen. Hãy thử lại.'}</p>
        <button type="button" className="slot-btn slot-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data) return <Page title="Sương Đen" back="/friends/cards/slot" bell={false} width="wide" className="slot-page mist-page"><Skeleton height={320} count={2} /></Page>;

  const canSpin = !busy && data.ember >= stake;
  const canBuy = !busy && !ante && !auto && data.ember >= buyCost;

  return <Page title="Sương Đen" back="/friends/cards/slot" bell={false} width="wide" className={`slot-page mist-page${calm ? ' is-calm' : ''}`} actions={headerActions}>
    <div className={`slot mist${fast ? ' is-fast' : ''}${ante ? ' is-ante' : ''}`}>
      <div className="slot__main">
        <section className="mist-stage-wrap" aria-label="Cổng Sương Đen">
          <MistGrid ref={grid} columns={data.math.columns} rows={data.math.rows} reducedMotion={reducedMotion} />
          <div ref={totalRef} className="mist-total" aria-live="polite"><span>Tổng hệ số</span><strong ref={totalValueRef} className="slot-tabular">×0</strong></div>
          <div ref={freeRef} className="slot-free-counter mist-free-counter" aria-live="polite" />
          {replaying && <span className="slot-replay-tag">Đang xem lại</span>}
          {overlay && <MistOverlayView overlay={overlay} onDone={dismissOverlay} reducedMotion={reducedMotion} />}
        </section>
        <div ref={plaqueRef} className="slot-plaque mist-plaque">
          <span className="slot-plaque__label">Thắng</span>
          <strong ref={winRef} className="slot-plaque__amount slot-tabular">0</strong>
          <p ref={statusRef} className="slot-plaque__sub" aria-live="polite" />
        </div>

        <section className="slot-controls mist-controls" aria-label="Điều khiển">
          <div className="slot-bet" role="group" aria-label="Mức cược">
            <button type="button" className="slot-bet__btn" aria-label="Giảm mức cược" disabled={busy || betIndex <= 0} onClick={() => setBetIndex(index => Math.max(0, index - 1))}>−</button>
            <div className="slot-bet__value"><span>Cược</span><strong className="slot-tabular">{formatEmber(bet)}</strong><span>{ante ? `trừ ${formatEmber(stake)}` : 'Ember'}</span></div>
            <button type="button" className="slot-bet__btn" aria-label="Tăng mức cược" disabled={busy || betIndex >= levels.length - 1} onClick={() => setBetIndex(index => Math.min(levels.length - 1, index + 1))}>+</button>
          </div>
          <button type="button" className={`slot-spin mist-spin${busy ? ' is-busy' : ''}${auto ? ' is-auto' : ''}`} disabled={!auto && !canSpin} onClick={onSpinButton} aria-label={auto ? `Dừng tự động quay, còn ${autoCountLabel(auto.remaining)} lượt` : `Quay, trừ ${formatEmber(stake)} Ember`}>
            <span className="slot-spin__ring" aria-hidden="true" />
            {auto ? <><span className="slot-spin__count">{autoCountLabel(auto.remaining)}</span><span className="slot-spin__label">Dừng</span></> : <><span className="slot-spin__label">Quay</span>{ante && <span className="slot-spin__count mist-spin__stake">{formatEmber(stake)}</span>}</>}
          </button>
          <div className="slot-toggles">
            <button type="button" className={`slot-round${fast ? ' is-on' : ''}`} aria-pressed={fast} aria-label="Quay nhanh" onClick={() => setFast(value => !value)}><Icon name="zap" size={18} /><small>Nhanh</small></button>
            <button type="button" className={`slot-round${auto ? ' is-on' : ''}`} disabled={busy && !auto} aria-label={auto ? `Dừng tự động, còn ${autoCountLabel(auto.remaining)} lượt` : 'Tự động quay'} onClick={() => (auto ? stopAuto() : setDialog('auto'))}><Icon name="refresh" size={18} /><small>{auto ? autoCountLabel(auto.remaining) : 'Tự động'}</small></button>
          </div>
          <div className="mist-modes">
            <label className={`mist-ante${ante ? ' is-on' : ''}`}>
              <Switch checked={ante} onChange={value => { if (!busy && !auto) setAnte(value); }} ariaLabel="Ante" />
              <span><strong>Ante</strong><small>Cược ×1,25 · gấp đôi cơ hội vào vòng</small></span>
            </label>
            <button type="button" className="mist-buy" disabled={!canBuy} onClick={() => setDialog('buy')} aria-label={`Mua vòng miễn phí, giá ${formatEmber(buyCost)} Ember`}>
              <strong>Mua vòng</strong><small className="slot-tabular">{formatEmber(buyCost)} Ember</small>
            </button>
          </div>
          {data.ember < stake && !busy && <p className="slot-hint" role="status">Không đủ Ember cho mức cược này (cần {formatEmber(stake)}, còn {formatEmber(data.ember)}).</p>}
        </section>
      </div>

      <aside className="slot-side" aria-label="Lịch sử và bảng trả thưởng">
        <HistoryList spins={history.data?.spins ?? []} loading={history.isLoading} busy={busy} onReplay={summary => void replayHistory(summary)} compact />
        <MistPaytableCompact math={data.math} bet={bet} onOpen={() => setDialog('paytable')} />
      </aside>
    </div>

    <SlotDialog open={dialog === 'menu'} title="Sương Đen" onClose={() => setDialog(null)}>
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
        <label><Switch checked={!calm} onChange={on => { setCalm(!on); write(STORAGE.calm, on ? '0' : '1'); }} ariaLabel="Hiệu ứng nền" /><span>Hiệu ứng nền<small>Sương trôi, trăng tỏa sáng, Bà Chúa Sương lơ lửng. Tắt nếu máy bị giật hoặc bấm Quay không phản hồi.</small></span></label>
      </div>
      <p className="slot-dialog__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </SlotDialog>

    <SlotDialog open={dialog === 'paytable'} title="Bảng trả thưởng" onClose={() => setDialog(null)} wide>
      <MistPaytable math={data.math} bet={bet} />
    </SlotDialog>

    <SlotDialog open={dialog === 'rules'} title="Luật chơi" onClose={() => setDialog(null)}>
      <MistRules math={data.math} maxWin={data.config.maxWinMultiplier} />
    </SlotDialog>

    <SlotDialog open={dialog === 'fairness'} title="Kiểm chứng công bằng" onClose={() => setDialog(null)} wide>
      <Fairness state={data} spins={history.data?.spins ?? []} knownMath={knownMath} busy={busy} verify={verifySpin} onRotated={next => { queryClient.setQueryData<MistState>(mistKey, current => current ? { ...current, seed: next.seed, ember: next.ember, revision: next.revision } : current); void queryClient.invalidateQueries({ queryKey: historyKey }); }} />
    </SlotDialog>

    <SlotDialog open={dialog === 'history'} title="Lịch sử lượt quay" onClose={() => setDialog(null)}>
      <HistoryList spins={history.data?.spins ?? []} loading={history.isLoading} busy={busy} onReplay={summary => void replayHistory(summary)} />
    </SlotDialog>

    <SlotDialog open={dialog === 'auto'} title="Tự động quay" onClose={() => setDialog(null)}>
      <AutoForm bet={bet} stake={stake} onStart={startAuto} note={ante ? 'Ante đang bật: mỗi lượt trừ ×1,25 mức cược.' : undefined} />
    </SlotDialog>

    <SlotDialog open={dialog === 'buy'} title="Mua vòng miễn phí" onClose={() => setDialog(null)}>
      <div className="mist-buy-confirm">
        <p>Mua <strong>{data.math.freeSpins} lượt miễn phí</strong> ở mức cược {formatEmber(bet)} Ember. Lưới đầu chắc chắn có từ {data.math.scatterTrigger} Mắt Sương; mọi khoản trả tính theo mức cược {formatEmber(bet)}.</p>
        <dl className="slot-facts">
          <div><dt>Giá</dt><dd className="slot-tabular">{formatEmber(buyCost)} Ember ({data.math.buyCostPercent / 100}× cược)</dd></div>
          <div><dt>Số dư sau khi mua</dt><dd className="slot-tabular">{formatEmber(data.ember - buyCost)} Ember</dd></div>
          <div><dt>RTP mua vòng</dt><dd>{(data.math.stats.rtpBuy * 100).toLocaleString('vi-VN', { maximumFractionDigits: 2 })}%</dd></div>
        </dl>
        <p className="slot-dialog__note">Trong vòng, tổng hệ số cộng dồn mọi Cầu Sương của những chuỗi có thắng và nhân tiền thắng của chuỗi đó. 3 Mắt Sương cho thêm {data.math.retriggerSpins} lượt. Tổng thắng tối đa {data.config.maxWinMultiplier.toLocaleString('vi-VN')}× cược. Mua không giới hạn số lần.</p>
        <div className="mist-buy-confirm__actions">
          <button type="button" className="slot-btn slot-btn--ghost" onClick={() => setDialog(null)}>Để sau</button>
          <button type="button" className="slot-btn slot-btn--primary" disabled={data.ember < buyCost} onClick={confirmBuy}>Mua với {formatEmber(buyCost)} Ember</button>
        </div>
      </div>
    </SlotDialog>
  </Page>;
}

// ---- overlay -----------------------------------------------------------------------------------------------------

function MistOverlayView({ overlay, onDone, reducedMotion }: { overlay: MistOverlay; onDone: () => void; reducedMotion: boolean }) {
  const amountRef = useRef<HTMLElement>(null);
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
  const title = overlay.kind === 'freeIntro' ? 'Vòng quay miễn phí' : overlay.kind === 'freeOutro' ? 'Kết thúc vòng miễn phí' : overlay.kind === 'retrigger' ? `+${overlay.spins} lượt miễn phí`
    : overlay.kind === 'maxWin' ? 'Thắng tối đa' : overlay.tier === 'epic' ? 'Thắng huyền thoại' : overlay.tier === 'super' ? 'Siêu thắng' : overlay.tier === 'mega' ? 'Thắng rất lớn' : 'Thắng lớn';
  if (overlay.kind === 'freeIntro') {
    return <div className="slot-overlay mist-overlay slot-overlay--freeIntro is-manual" role="dialog" aria-label={title}>
      <span className="slot-overlay__eyebrow">Mắt Sương đã mở</span>
      <strong className="slot-overlay__title">{title}</strong>
      <span className="slot-overlay__big">Bạn nhận được <b>{overlay.spins}</b> lượt</span>
      <span className="slot-overlay__multiple">Tổng hệ số cộng dồn suốt vòng · 3 Mắt Sương cho thêm lượt</span>
      <button type="button" className="slot-overlay__cta" onClick={onDone} autoFocus>Quay ngay</button>
    </div>;
  }
  if (overlay.kind === 'retrigger') {
    return <div className="mist-banner" role="status" aria-label={title}><strong>{title}</strong></div>;
  }
  return <button type="button" className={`slot-overlay mist-overlay slot-overlay--${overlay.kind}${overlay.tier ? ` slot-overlay--${overlay.tier}` : ''}`} onClick={onDone} aria-label={`${title}. Chạm để tiếp tục`}>
    <span className="slot-overlay__eyebrow">{overlay.kind === 'freeOutro' ? `${overlay.spins} lượt` : 'Sương Đen'}</span>
    <strong className="slot-overlay__title">{title}</strong>
    <span className="slot-overlay__big"><b ref={amountRef} className="slot-tabular">0</b> Ember</span>
    {multiple >= 1 && <span className="slot-overlay__multiple">×{multiple.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tiền cược</span>}
    <span className="slot-overlay__hint">Chạm để tiếp tục</span>
  </button>;
}

// ---- paytable, rules ---------------------------------------------------------------------------------------------

function MistArt({ id, size = 40 }: { id: number; size?: number }) {
  return <svg className="slot-symbol-art" width={size} height={size} viewBox="0 0 100 100" aria-hidden="true"><use href={mistSymbolHref(id)} /></svg>;
}
function OrbArt({ value, size = 40 }: { value: number; size?: number }) {
  return <span className="mist-orb-art" style={{ width: size, height: size }}><svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true"><use href={orbHref(orbTier(value))} /></svg><b className="slot-tabular">×{value}</b></span>;
}

function MistPaytable({ math, bet }: { math: MistMath; bet: number }) {
  const pay = (percent: number) => formatEmber((percent * bet) / 100);
  const names = (id: number) => math.symbols[id]?.name ?? MIST_SYMBOL_NAMES[mistSymbolKey(id)];
  return <div className="slot-paytable">
    <p className="slot-dialog__note">Trả thưởng ở mức cược {formatEmber(bet)} Ember. Biểu tượng <strong>trả ở bất kỳ vị trí nào</strong>: chỉ cần đủ số lượng trên cả lưới 6×5, không cần nằm trên dòng.</p>
    <table className="slot-paytable__table">
      <thead><tr><th scope="col">Biểu tượng</th><th scope="col">{math.tiers[0]}–{math.tiers[1] - 1}</th><th scope="col">{math.tiers[1]}–{math.tiers[2] - 1}</th><th scope="col">{math.tiers[2]}–{math.columns * math.rows}</th></tr></thead>
      <tbody>
        {math.paytable.map((row, id) => <tr key={id} className={`is-${math.symbols[id]?.group ?? 'low'}`}>
          <th scope="row"><span className="slot-paytable__sym"><MistArt id={id} /><span>{names(id)}</span></span></th>
          {row.map((percent, index) => <td key={index} className="slot-tabular">{pay(percent)}</td>)}
        </tr>)}
      </tbody>
    </table>
    <ul className="slot-paytable__special">
      <li><MistArt id={9} size={48} /><div><strong>Mắt Sương (Scatter)</strong><span>Không nổ khi rơi tầng. {math.scatterTrigger}, {math.scatterTrigger + 1}, từ {math.scatterTrigger + 2} Mắt trên lưới cuối trả {pay(math.scatterPays[0])}, {pay(math.scatterPays[1])}, {pay(math.scatterPays[2])} Ember và mở {math.freeSpins} lượt miễn phí. Trong vòng, {math.retriggerScatters} Mắt cho thêm {math.retriggerSpins} lượt (tối đa {math.freeSpinsMax}).</span></div></li>
      <li><OrbArt value={25} size={48} /><div><strong>Cầu Sương (hệ số)</strong><span>Mang hệ số {math.orbValues[0]}×–{math.orbValues[math.orbValues.length - 1]}×, không nổ. Hết chuỗi rơi tầng có thắng, mọi Cầu trên lưới cộng giá trị lại rồi nhân tổng thắng của chuỗi. Trong vòng miễn phí, giá trị cộng vào <em>tổng hệ số</em> của cả vòng.</span></div></li>
    </ul>
    <div className="mist-orb-ladder" aria-label="Các giá trị Cầu Sương">{math.orbValues.map(value => <OrbArt key={value} value={value} size={34} />)}</div>
  </div>;
}

function MistPaytableCompact({ math, bet, onOpen }: { math: MistMath; bet: number; onOpen: () => void }) {
  return <section className="slot-side__card">
    <header><h3>Bảng trả thưởng</h3><button type="button" className="slot-link" onClick={onOpen}>Xem đủ</button></header>
    <ul className="slot-paytable-compact">
      {math.paytable.map((row, id) => <li key={id}><MistArt id={id} size={28} /><span className="slot-tabular">{formatEmber((row[0] * bet) / 100)} · {formatEmber((row[2] * bet) / 100)}</span></li>)}
    </ul>
    <small>{math.tiers[0]}+ · {math.tiers[2]}+ biểu tượng, cược {formatEmber(bet)}</small>
  </section>;
}

function MistRules({ math, maxWin }: { math: MistMath; maxWin: number }) {
  const pct = (value: number, digits = 2) => (value * 100).toLocaleString('vi-VN', { maximumFractionDigits: digits });
  return <div className="slot-rules">
    <ol className="slot-steps">
      <li><strong>Lưới 6×5, trả ở mọi vị trí</strong><span>Một biểu tượng xuất hiện từ {math.minCount} lần trên lưới là thắng, bất kể vị trí. Ba nấc trả: {math.tiers[0]}–{math.tiers[1] - 1}, {math.tiers[1]}–{math.tiers[2] - 1} và từ {math.tiers[2]}.</span></li>
      <li><strong>Rơi tầng</strong><span>Biểu tượng thắng vỡ thành sương, ô trên rơi xuống, ô mới rơi vào từ trên. Lặp lại đến khi không còn thắng. Mắt Sương và Cầu Sương không vỡ.</span></li>
      <li><strong>Cầu Sương</strong><span>Mỗi quả mang hệ số {math.orbValues[0]}×–{math.orbValues[math.orbValues.length - 1]}×. Hết chuỗi có thắng, mọi quả trên lưới cộng lại rồi nhân tổng thắng của chuỗi. Không thắng thì quả cầu không làm gì.</span></li>
      <li><strong>Vòng miễn phí</strong><span>{math.scatterTrigger} Mắt Sương trở lên mở {math.freeSpins} lượt. Tổng hệ số bắt đầu ×0: chuỗi có thắng và có Cầu thì cộng giá trị các quả vào tổng, rồi tổng nhân tiền thắng của chuỗi. {math.retriggerScatters} Mắt trong vòng cho thêm {math.retriggerSpins} lượt. Cả vòng được máy chủ tính xong ngay khi mở và cộng Ember một lần; trình duyệt chỉ diễn lại.</span></li>
      <li><strong>Ante</strong><span>Trừ {math.anteCostPercent / 100}× mức cược, dải biểu tượng có nhiều Mắt Sương hơn nên vào vòng khoảng gấp đôi (1 trong {math.stats.freeSpinOneInAnte} lượt thay vì 1 trong {math.stats.freeSpinOneIn}). Trả thưởng vẫn tính theo mức cược.</span></li>
      <li><strong>Mua vòng</strong><span>Trả {math.buyCostPercent / 100}× mức cược để vào vòng ngay: lưới đầu chắc chắn có từ {math.scatterTrigger} Mắt Sương. Không giới hạn số lần. Không mua được khi đang bật Ante.</span></li>
      <li><strong>Trần thắng</strong><span>Tổng thắng một lượt, gồm cả vòng miễn phí, tối đa {maxWin.toLocaleString('vi-VN')}× mức cược.</span></li>
    </ol>
    <p className="slot-dialog__note">Lối chơi theo thể loại slot trả mọi vị trí với hệ số cộng dồn. Mọi hình, tên và bảng trả thưởng là của Ember Duel. RTP {pct(math.stats.rtp)}% (± {pct(math.stats.rtpConfidence)}%, đo trên {(math.stats.spins / 1e9).toLocaleString('vi-VN')} tỷ lượt mô phỏng), Ante {pct(math.stats.rtpAnte)}%, mua vòng {pct(math.stats.rtpBuy)}%. Độ biến động rất cao, tần suất trúng {pct(math.stats.hitRate, 1)}%, trung bình 1 trong {math.stats.freeSpinOneIn} lượt vào vòng miễn phí.</p>
  </div>;
}

export { ORB };
