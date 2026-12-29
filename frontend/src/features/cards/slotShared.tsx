import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { stakeLabel } from './derbyLogic';
import { sha256Hex } from './slotEngine';
import type { SlotFairness, SlotSeedView } from './slotTypes';

/**
 * Pieces the Ember Slot games share: the modal dialog, the bet control, the spin history list, the autoplay form and
 * the fairness panel. Each game passes what differs (its history rows, its verifier for a spin).
 */

export const AUTO_COUNTS = [10, 25, 50, 100, 200, Infinity] as const;
export const AUTO_WIN_STOPS = [0, 10, 25, 50] as const;
/** Loss stops as multiples of the bet, so they scale with the level. */
export const AUTO_LOSS_STOPS = [0, 10, 50, 200] as const;
export const autoCountLabel = (count: number) => (Number.isFinite(count) ? String(count) : '∞');
export const formatEmber = (value: number): string => value.toLocaleString('vi-VN');
/** Writes an amount with its length (`--chars`), so a long one can shrink to fit where it stands. */
export function paintAmount(node: HTMLElement, value: number) {
  const text = formatEmber(value);
  node.textContent = text;
  node.style.setProperty('--chars', String(text.length));
}
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
export const shortHash = (hash: string) => `${hash.slice(0, 8)}…${hash.slice(-6)}`;

export const readStorage = (key: string, fallback: string) => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
export const writeStorage = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* storage off */ } };
export const reducedMotionQuery = () => typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
/**
 * iPhone and iPad (every iOS browser is WebKit). There, a never-ending decorative loop makes WebKit repaint the whole
 * stage every frame at 3x density, which starves the game: a tap on Quay seems to do nothing until the app is
 * backgrounded. These devices get the calm variant: ambient loops off, spin animations unchanged.
 */
export const calmDevice = () => typeof navigator !== 'undefined' && (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export interface HistoryRow {
  id: string;
  bet: number;
  stake?: number;
  mode?: 'base' | 'ante' | 'buy';
  payout: number;
  maxMultiplier: number;
  freeSpins: number;
  capped: boolean;
  createdAt: string;
  fairness: SlotFairness;
}

export function SlotDialog({ open, title, onClose, children, wide = false }: { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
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

/**
 * The bet of a slot: − and + walk the levels, a tap on the amount lists every level the balance covers. There is no
 * highest bet, so + stops where the balance does, and − comes back in one step from a level it no longer covers.
 */
export function BetControl({ levels, bet, ember, cost, disabled, onPick, note }: {
  levels: readonly number[];
  bet: number;
  ember: number;
  /** Ember one go takes at a level: the level itself, more with Ante or Hạ Cánh An Toàn. */
  cost: (level: number) => number;
  disabled: boolean;
  onPick: (index: number) => void;
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const index = Math.max(0, levels.indexOf(bet));
  const covered = levels.filter(level => cost(level) <= ember);
  const highest = covered.length - 1;
  const takes = cost(bet);
  return <>
    <div className="slot-bet" role="group" aria-label="Mức cược">
      <button type="button" className="slot-bet__btn" aria-label="Giảm mức cược" disabled={disabled || index <= 0} onClick={() => onPick(Math.max(0, Math.min(index - 1, highest)))}>−</button>
      <button type="button" className="slot-bet__value" aria-label={`Chọn mức cược, đang là ${formatEmber(bet)} Ember`} aria-haspopup="dialog" disabled={disabled} onClick={() => setOpen(true)}>
        <span>Cược</span><strong className="slot-tabular">{stakeLabel(bet)}</strong><span>{takes === bet ? 'Ember' : `trừ ${stakeLabel(takes)}`}</span>
      </button>
      <button type="button" className="slot-bet__btn" aria-label="Tăng mức cược" disabled={disabled || index >= highest} onClick={() => onPick(index + 1)}>+</button>
    </div>
    <SlotDialog open={open} title="Chọn mức cược" onClose={() => setOpen(false)}>
      {covered.length > 0
        ? <div className="slot-choice slot-choice--bets">{covered.map((level, at) => <button key={level} type="button" className={level === bet ? 'is-on' : ''} aria-pressed={level === bet} aria-label={`${formatEmber(level)} Ember`} onClick={() => { onPick(at); setOpen(false); }}>{stakeLabel(level)}</button>)}</div>
        : <p className="slot-empty">Số dư chưa đủ cho mức cược thấp nhất ({formatEmber(cost(levels[0]))} Ember).</p>}
      <p className="slot-dialog__note">Không giới hạn mức cược, chỉ cần đủ số dư (còn {formatEmber(ember)} Ember). {note ?? ''}</p>
    </SlotDialog>
  </>;
}

export function HistoryList({ spins, loading, busy, onReplay, compact = false, buyLabel = 'Mua' }: { spins: HistoryRow[]; loading: boolean; busy: boolean; onReplay: (spin: HistoryRow) => void; compact?: boolean; buyLabel?: string }) {
  const rows = compact ? spins.slice(0, 8) : spins;
  return <section className={`slot-history${compact ? ' slot-side__card' : ''}`}>
    {compact && <header><h3>Lượt gần đây</h3></header>}
    {loading && rows.length === 0 && <p className="slot-empty">Đang tải…</p>}
    {!loading && rows.length === 0 && <p className="slot-empty">Chưa có lượt quay nào. Bấm Quay để bắt đầu.</p>}
    <ul className="slot-history__list">
      {rows.map(spin => {
        const win = spin.payout > 0;
        const stake = spin.stake ?? spin.bet;
        return <li key={spin.id}>
          <button type="button" disabled={busy} onClick={() => onReplay(spin)} aria-label={`Xem lại lượt lúc ${timeLabel(spin.createdAt)}, trừ ${stake}, nhận ${spin.payout}`}>
            <span className="slot-history__time">{timeLabel(spin.createdAt)}</span>
            <span className="slot-history__bet slot-tabular">{stakeLabel(stake)}</span>
            <span className={`slot-history__payout slot-tabular${win ? ' is-win' : ''}`}>{win ? `+${stakeLabel(spin.payout)}` : '0'}</span>
            <span className="slot-history__tags">
              {spin.mode === 'ante' && <em className="slot-tag slot-tag--ante">Ante</em>}
              {spin.mode === 'buy' && <em className="slot-tag slot-tag--buy">{buyLabel}</em>}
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

export function AutoForm({ bet, stake = bet, onStart, note }: { bet: number; stake?: number; onStart: (count: number, stopOnWinX: number, stopOnLoss: number) => void; note?: string }) {
  const [count, setCount] = useState<number>(25);
  const [winStop, setWinStop] = useState<number>(0);
  const [lossStop, setLossStop] = useState<number>(0);
  const infinite = !Number.isFinite(count);
  return <div className="slot-auto">
    <fieldset><legend>Số lượt</legend><div className="slot-choice">{AUTO_COUNTS.map(value => <button key={value} type="button" className={count === value ? 'is-on' : ''} aria-pressed={count === value} aria-label={Number.isFinite(value) ? `${value} lượt` : 'Vô hạn'} onClick={() => setCount(value)}>{autoCountLabel(value)}</button>)}</div></fieldset>
    <fieldset><legend>Dừng khi một lượt thắng từ</legend><div className="slot-choice">{AUTO_WIN_STOPS.map(value => <button key={value} type="button" className={winStop === value ? 'is-on' : ''} aria-pressed={winStop === value} onClick={() => setWinStop(value)}>{value === 0 ? 'Không' : `${value}×`}</button>)}</div></fieldset>
    <fieldset><legend>Dừng khi lỗ quá</legend><div className="slot-choice">{AUTO_LOSS_STOPS.map(value => <button key={value} type="button" className={lossStop === value ? 'is-on' : ''} aria-pressed={lossStop === value} onClick={() => setLossStop(value)}>{value === 0 ? 'Không' : formatEmber(value * bet)}</button>)}</div></fieldset>
    <p className="slot-dialog__note">Luôn tự dừng khi vào vòng miễn phí, khi không đủ Ember hoặc khi bạn rời trang. {note ?? ''} {infinite ? 'Vô hạn: quay đến khi bạn bấm Dừng hoặc một điều kiện dừng xảy ra.' : `Tổng trừ tối đa ${formatEmber(count * stake)} Ember.`}</p>
    <button type="button" className="slot-btn slot-btn--primary" onClick={() => onStart(count, winStop, lossStop)}>{infinite ? 'Bắt đầu quay vô hạn' : `Bắt đầu ${count} lượt`} · {formatEmber(stake)} Ember mỗi lượt</button>
  </div>;
}

export interface RotateResult { seed: SlotSeedView; ember: number; revision: number }
export interface FairnessState { seed: SlotSeedView; math: { version: string; hash: string } }

export function Fairness({ state, spins, knownMath, busy, onRotated, verify }: {
  state: FairnessState; spins: HistoryRow[]; knownMath: boolean; busy: boolean; onRotated: (next: RotateResult) => void;
  /** Recompute a spin from its revealed seed and compare with the stored script. */
  verify: (spin: HistoryRow) => Promise<boolean>;
}) {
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

  async function check(spin: HistoryRow) {
    if (!spin.fairness.serverSeed) return;
    setChecks(current => ({ ...current, [spin.id]: 'checking' }));
    try {
      const ok = await verify(spin);
      setChecks(current => ({ ...current, [spin.id]: ok ? 'match' : 'mismatch' }));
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
    {verifiable.length === 0 && <p className="slot-dialog__note">Lượt quay chỉ kiểm lại được sau khi seed của nó đã được công bố. Hãy đổi seed, rồi các lượt cũ sẽ hiện ở đây. Hai game dùng chung một dòng seed và nonce.</p>}
    <ul className="slot-fair__list">
      {verifiable.slice(0, 15).map(spin => <li key={spin.id}>
        <span>{timeLabel(spin.createdAt)} · nonce {spin.fairness.nonce}</span>
        <span className="slot-tabular">{formatEmber(spin.stake ?? spin.bet)} → {formatEmber(spin.payout)}</span>
        <button type="button" className="slot-link" disabled={checks[spin.id] === 'checking'} onClick={() => void check(spin)}>{checks[spin.id] === 'checking' ? 'Đang tính…' : checks[spin.id] === 'match' ? '✓ Khớp' : checks[spin.id] === 'mismatch' ? '✗ Lệch' : checks[spin.id] === 'error' ? 'Lỗi, thử lại' : 'Tính lại'}</button>
      </li>)}
    </ul>
    <p className="slot-dialog__note">Trình duyệt tính lại toàn bộ lượt quay từ server seed, client seed, nonce và bảng toán đã công bố, rồi so với kịch bản đã lưu. Vì hash của server seed được công bố trước khi bạn quay, máy chủ không thể đổi kết quả sau khi biết tiền cược.</p>
  </div>;
}
