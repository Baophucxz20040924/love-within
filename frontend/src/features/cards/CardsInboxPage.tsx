import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useQueryClient } from '@tanstack/react-query';
import { cardsApi } from './api';
import { cardsInboxKey, useCardInbox, useCardOps, useCardState } from './useCardGame';
import type { EmberDuelNotice } from './types';
import './cards.css';

function dateLabel(value: string): string {
  return new Date(value).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
}

export function CardsInboxBell({ count = 0 }: { count?: number }) {
  const label = count > 0 ? `${count > 9 ? '9+' : count} thông báo Ember Duel mới` : 'Thông báo Ember Duel';
  return <Link to="/friends/cards/inbox" className="icon-btn cards-inbox-bell" aria-label={label} title={label}>
    <Icon name="bell" />
    {count > 0 && <span className="count-badge">{count > 9 ? '9+' : count}</span>}
  </Link>;
}

export function EmberDuelTicker({ items }: { items: EmberDuelNotice[] }) {
  if (!items.length) return null;
  return <section className="cards-announcement-ticker" aria-label="Thông báo Ember Duel" aria-live="polite">
    <span className="cards-announcement-ticker__label"><Icon name="bell" size={15} /> Cập nhật</span>
    <div className="cards-announcement-ticker__track">
      {items.slice(0, 5).map(item => <span key={item.id} className="cards-announcement-ticker__item"><strong>{item.title}</strong> · {item.body}</span>)}
    </div>
  </section>;
}

export function CardsInboxPage() {
  const query = useCardInbox();
  const state = useCardState();
  const qc = useQueryClient();
  const { run } = useCardOps();
  const marked = useRef('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const pendingSeen = useMemo(() => (query.data?.notices ?? []).filter(item => item.kind === 'announcement' && !item.seen).map(item => item.id), [query.data]);

  useEffect(() => {
    const key = pendingSeen.join(',');
    if (!key || key === marked.current) return;
    marked.current = key;
    void cardsApi.markInboxSeen(pendingSeen).then(() => qc.invalidateQueries({ queryKey: cardsInboxKey })).catch(() => { marked.current = ''; });
  }, [pendingSeen, qc]);

  async function claim(item: EmberDuelNotice) {
    if (item.kind !== 'gift' || item.claimed || busyId || !state.data) return;
    setBusyId(item.id);
    try {
      await run(op => cardsApi.claimGift(op, item.id));
    } catch {
      // useCardOps reports the error, including a gift withdrawn while the inbox was open.
    } finally {
      await qc.invalidateQueries({ queryKey: cardsInboxKey });
      setBusyId(null);
    }
  }

  if (query.isLoading) return <Page title="Thông báo Ember Duel" back="/friends/cards" bell={false}><Skeleton height={92} count={3} /></Page>;
  if (query.isError || !query.data) return <Page title="Thông báo Ember Duel" back="/friends/cards" bell={false}><p className="form-error" role="alert">Không tải được thông báo. Hãy quay lại thử lại.</p></Page>;
  return <Page title="Thông báo Ember Duel" subtitle="Quà tặng và cập nhật mới" back="/friends/cards" bell={false} className="cards-page cards-page--inbox">
    <div className="cards-inbox-list">
      {query.data.notices.map(item => <NoticeRow key={item.id} item={item} busy={busyId === item.id} disabled={!state.data} onClaim={() => void claim(item)} />)}
      {!query.data.notices.length && <div className="card cards-inbox-empty"><span aria-hidden="true">🔔</span><strong>Chưa có thông báo mới</strong><p className="text-sm text-muted">Các món quà và cập nhật từ Ember Duel sẽ hiện ở đây.</p></div>}
    </div>
  </Page>;
}

function NoticeRow({ item, busy, disabled, onClaim }: { item: EmberDuelNotice; busy: boolean; disabled: boolean; onClaim: () => void }) {
  const gift = item.kind === 'gift';
  return <article className={`card cards-inbox-row${!item.seen || (gift && !item.claimed) ? ' is-unread' : ''}`}>
    <div className={`cards-inbox-row__icon${gift ? ' is-gift' : ''}`} aria-hidden="true">{gift ? '🎁' : '📣'}</div>
    <div className="cards-inbox-row__body"><div className="cards-inbox-row__top"><strong>{item.title}</strong><time dateTime={item.createdAt}>{dateLabel(item.createdAt)}</time></div><p>{item.body}</p>
      {gift && <span className="text-sm text-muted">{item.packCount} pack {item.packId}</span>}
    </div>
    {gift && <button type="button" className="btn btn-primary btn-sm" disabled={item.claimed || busy || disabled} onClick={onClaim}>{busy && <span className="spinner" aria-hidden="true" />}{item.claimed ? 'Đã nhận' : 'Nhận quà'}</button>}
  </article>;
}
