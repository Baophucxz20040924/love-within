import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BottomSheet } from '../../components/BottomSheet';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { useAuth } from '../auth/AuthContext';
import { cardsApi } from './api';
import { EmberPill } from './CardsHubPage';
import { FramedAvatar, TitleBadge, sayEmber } from './ShrineTitle';
import type { PlayerView, Shrine } from './types';
import { useCardOps, useCardState } from './useCardGame';
import './cards.css';

const shrineKey = ['friends', 'cards', 'shrine'] as const;
const STEPS = [100_000_000, 1_000_000_000, 10_000_000_000, 100_000_000_000];
/** How long the fire stays high after a burn. */
const FLARE_MS = 2_600;

/** /friends/cards/shrine: burn Ember for good, earn titles by the total, wear one, see who burned most. */
export function ShrinePage() {
  const state = useCardState();
  const shrine = useQuery({ queryKey: shrineKey, queryFn: ({ signal }) => cardsApi.shrine(signal), staleTime: 30_000 });
  const frame = (children: React.ReactNode, ember?: number) => <Page title="Lò Thiêng" back="/friends/cards" bell={false} className="cards-page shrine-page"
    actions={ember === undefined ? undefined : <EmberPill ember={ember} />}>{children}</Page>;
  if (state.isLoading || shrine.isLoading) return frame(<Skeleton height={140} count={3} />);
  if (!state.data || !shrine.data) return frame(<ErrorState onRetry={() => { void state.refetch(); void shrine.refetch(); }} />);
  if (!state.data.onboarded) return frame(<p className="card text-sm text-muted">Hãy nhận bộ khởi đầu ở Ember Duel trước khi vào Lò Thiêng.</p>);
  return frame(<ShrineRoom p={state.data} shrine={shrine.data} />, state.data.ember);
}

function ShrineRoom({ p, shrine }: { p: PlayerView; shrine: Shrine }) {
  const { me } = useAuth();
  const { run } = useCardOps();
  const qc = useQueryClient();
  const toast = useToast();
  const [amount, setAmount] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flare, setFlare] = useState(false);
  const flareTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(flareTimer.current), []);

  const burned = p.shrine?.burned ?? 0;
  const worn = p.shrine?.title ?? null;
  const nextTier = shrine.tiers.find(tier => tier.burned > burned) ?? null;
  const previous = [...shrine.tiers].reverse().find(tier => tier.burned <= burned)?.burned ?? 0;
  const progress = nextTier ? (burned - previous) / (nextTier.burned - previous) : 1;
  const toNext = nextTier ? Math.max(shrine.minBurn, nextTier.burned - burned) : null;
  const valid = amount >= shrine.minBurn && amount <= p.ember;
  const reaches = [...shrine.tiers].reverse().find(tier => tier.burned > burned && tier.burned <= burned + amount) ?? null;

  const refreshBoards = () => {
    void qc.invalidateQueries({ queryKey: shrineKey });
    void qc.invalidateQueries({ queryKey: ['friends', 'cards', 'board'] });
  };
  async function burn() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const done = await run(op => cardsApi.burnEmber(op, amount));
      if (!done) return;
      setAmount(0);
      setFlare(true);
      window.clearTimeout(flareTimer.current);
      flareTimer.current = window.setTimeout(() => setFlare(false), FLARE_MS);
      toast.success(done.result.reached ? `Bạn đạt danh hiệu ${done.result.reached.name}!` : `Đã đốt ${sayEmber(done.result.amount)} Ember.`);
      refreshBoards();
    } catch { /* toasted */ } finally { setBusy(false); setConfirming(false); }
  }
  async function wear(titleId: string | null) {
    if (busy) return;
    setBusy(true);
    try { if (await run(op => cardsApi.wearTitle(op, titleId))) refreshBoards(); }
    catch { /* toasted */ } finally { setBusy(false); }
  }

  return <>
    <section className={`card shrine-fire${flare ? ' is-flaring' : ''}`} aria-label="Lò của bạn">
      <Flames />
      <p className="cards-eyebrow">Bạn đã đốt</p>
      <strong className="shrine-fire__total">{sayEmber(burned)}</strong>
      <TitleBadge title={worn} />
      {nextTier ? <>
        <span className="progress shrine-fire__bar" role="progressbar" aria-label={`Tiến độ tới ${nextTier.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(progress * 100)}>
          <span className="progress__fill" style={{ width: `${progress * 100}%` }} />
        </span>
        <p className="text-sm text-muted">Còn {sayEmber(nextTier.burned - burned)} nữa tới <b>{nextTier.name}</b></p>
      </> : <p className="text-sm text-muted">Bạn đã đạt danh hiệu cao nhất.</p>}
    </section>

    <section className="card shrine-burn" aria-label="Đốt Ember">
      <label className="shrine-burn__field">
        <span>Số Ember muốn đốt</span>
        <input className="input" inputMode="numeric" autoComplete="off" placeholder={`Ít nhất ${sayEmber(shrine.minBurn)}`} value={amount ? amount.toLocaleString('vi-VN') : ''}
          onChange={event => setAmount(Math.min(Number.MAX_SAFE_INTEGER, Number(event.target.value.replace(/\D/g, '').slice(0, 16))))} />
      </label>
      <div className="shrine-burn__steps">
        {STEPS.map(step => <button key={step} type="button" className="chip" disabled={amount + step > p.ember} onClick={() => setAmount(amount + step)}>+{sayEmber(step)}</button>)}
        {nextTier && toNext !== null && <button type="button" className="chip chip--brand" disabled={toNext > p.ember} onClick={() => setAmount(toNext)}>Đủ {nextTier.name}</button>}
        <button type="button" className="chip" disabled={p.ember < shrine.minBurn} onClick={() => setAmount(p.ember)}>Tất cả</button>
        {amount > 0 && <button type="button" className="chip" onClick={() => setAmount(0)}>Xóa</button>}
      </div>
      <p className="text-sm text-muted" role="status">
        {amount > p.ember ? `Bạn chỉ còn ${sayEmber(p.ember)} Ember.` : amount > 0 && amount < shrine.minBurn ? `Mỗi lần đốt ít nhất ${sayEmber(shrine.minBurn)} Ember.`
          : 'Ember vào lò là mất hẳn. Danh hiệu chỉ để trưng bày, không tăng sức mạnh bài hay tỷ lệ thắng.'}
      </p>
      <button type="button" className="btn btn-primary btn-lg btn-block" disabled={!valid || busy} onClick={() => setConfirming(true)}>{amount > 0 ? `Đốt ${sayEmber(amount)} Ember` : 'Đốt Ember'}</button>
    </section>

    <section className="card shrine-tiers" aria-label="Danh hiệu">
      <h2>Danh hiệu</h2>
      <ul>
        {shrine.tiers.map(tier => {
          const open = burned >= tier.burned;
          const on = worn?.id === tier.id;
          return <li key={tier.id} className={open ? '' : 'is-locked'}>
            <FramedAvatar name={me?.user.displayName ?? '?'} src={me?.user.avatarUrl ?? null} size={36} title={tier} />
            <span className="shrine-tiers__name"><TitleBadge title={tier} /><small>Đốt tổng {sayEmber(tier.burned)}</small></span>
            {open ? <button type="button" className={`btn btn-sm ${on ? 'btn-secondary' : 'btn-primary'}`} aria-pressed={on} disabled={busy} onClick={() => void wear(on ? null : tier.id)}>{on ? 'Gỡ' : 'Đeo'}</button>
              : <span className="text-sm text-muted">Chưa mở</span>}
          </li>;
        })}
      </ul>
    </section>

    <section className="card shrine-board" aria-label="Bảng Lò Thiêng">
      <h2>Ai đốt nhiều nhất</h2>
      {shrine.board.length === 0 ? <p className="text-sm text-muted">Chưa có ai đốt Ember. Lò đang chờ người đầu tiên.</p> : <ol>
        {shrine.board.map((row, index) => <li key={row.player.id} className={row.player.id === me?.user.id ? 'is-me' : ''}>
          <span className="cards-board__rank">#{index + 1}</span>
          <FramedAvatar name={row.player.displayName} src={row.player.avatarUrl} size={32} title={row.title} />
          <span className="shrine-board__name"><span className={row.title ? `shrine-name shrine-name--${row.title.id}` : ''}>{row.player.displayName}{row.player.id === me?.user.id ? ' (bạn)' : ''}</span><TitleBadge title={row.title} /></span>
          <strong>{sayEmber(row.burned)}</strong>
        </li>)}
      </ol>}
    </section>

    <BottomSheet open={confirming} title={`Đốt ${sayEmber(amount)} Ember?`} busy={busy} onClose={() => setConfirming(false)}
      footer={<div className="shrine-confirm__actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>Để sau</button>
        <button type="button" className="btn btn-primary" disabled={busy || !valid} onClick={() => void burn()}>{busy && <span className="spinner" aria-hidden="true" />}Đốt luôn</button>
      </div>}>
      <dl className="shrine-confirm">
        <div><dt>Đốt</dt><dd>{amount.toLocaleString('vi-VN')}</dd></div>
        <div><dt>Còn lại</dt><dd>{Math.max(0, p.ember - amount).toLocaleString('vi-VN')}</dd></div>
        {reaches && <div><dt>Đạt danh hiệu</dt><dd><TitleBadge title={reaches} /></dd></div>}
      </dl>
      <p className="text-sm">Số Ember này sẽ mất hẳn và không lấy lại được.</p>
    </BottomSheet>
  </>;
}

function Flames() {
  return <svg className="shrine-flames" viewBox="0 0 160 120" aria-hidden="true">
    <defs>
      <linearGradient id="shrine-outer" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ff5a1f" /><stop offset="1" stopColor="#ffb347" stopOpacity=".75" /></linearGradient>
      <linearGradient id="shrine-inner" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ffd36b" /><stop offset="1" stopColor="#fff4cf" /></linearGradient>
    </defs>
    <path className="shrine-flames__outer" fill="url(#shrine-outer)" d="M80 6c6 18 30 30 30 60a30 30 0 0 1-60 0c0-14 8-20 12-32 6 6 8 10 9 16 8-12 12-26 9-44Z" />
    <path className="shrine-flames__inner" fill="url(#shrine-inner)" d="M81 46c3 10 14 16 14 30a15 15 0 0 1-30 0c0-8 5-11 7-18 4 3 5 6 5 9 4-6 6-13 4-21Z" />
    <path fill="#3b2a35" d="M34 96h92l-9 17a6 6 0 0 1-5 3H48a6 6 0 0 1-5-3Z" />
    <path fill="#5b4350" d="M28 90h104a4 4 0 0 1 0 8H28a4 4 0 0 1 0-8Z" />
  </svg>;
}
