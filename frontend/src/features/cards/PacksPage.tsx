import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { cardsApi } from './api';
import { EmberPill } from './CardsHubPage';
import { PackReveal } from './PackReveal';
import { EMBER, RARITY_LABEL, RARITY_ORDER, THEME_LABEL } from './presentation';
import type { PackCard, PackDef } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';

/** A sealed pack: coloured wrapper per pack kind, badge with the owned count. */
export function PackWrapper({ pack, count, size = 'md' }: { pack: PackDef; count?: number; size?: 'sm' | 'md' }) {
  return (
    <span className={`pack-wrapper pack-wrapper--${size}`} style={{ '--pack-a': pack.colors[0], '--pack-b': pack.colors[1], '--pack-icon': `url(/card-art/${pack.art}.svg)` } as React.CSSProperties} aria-hidden="true">
      <i className="pack-wrapper__icon" />
      <b className="pack-wrapper__name">{pack.name.replace(/^Pack /, '')}</b>
      {count !== undefined && count > 0 && <em className="pack-wrapper__count">×{count}</em>}
    </span>
  );
}

/**
 * /friends/cards/packs: buy with Ember into an inventory of sealed packs, then open them one by one.
 * Odds per slot are printed next to every pack so nothing is hidden.
 */
export function PacksPage() {
  const state = useCardState();
  const { catalog, byId, isLoading, refetch } = useCatalog();
  const { run } = useCardOps();
  const [busy, setBusy] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ pack: PackDef; cards: PackCard[]; remaining: number } | null>(null);
  const [oddsFor, setOddsFor] = useState<string | null>(null);
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Mở pack" back="/friends/cards" bell={false}><Skeleton height={160} count={2} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Mở pack" back="/friends/cards" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  const p = state.data;
  const owned = Object.entries(p.packs).filter(([, n]) => n > 0);
  const ownedTotal = owned.reduce((sum, [, n]) => sum + n, 0);
  async function buy(pack: PackDef, count: 1 | 10) {
    setBusy(`${pack.id}:${count}`);
    try { await run(op => cardsApi.buyPacks(op, pack.id, count)); } catch { /* toasted */ } finally { setBusy(null); }
  }
  async function open(pack: PackDef) {
    setBusy(`open:${pack.id}`);
    try { const r = await run(op => cardsApi.openPack(op, pack.id)); if (r) setReveal({ pack, cards: r.result.cards, remaining: r.result.remaining }); }
    catch { /* toasted */ } finally { setBusy(null); }
  }
  const pct = (n: number | undefined) => `${(((n ?? 0) / 1000) * 100).toFixed(1).replace(/\.0$/, '')}%`;
  return (
    <Page title="Mở pack" subtitle={`5 lá mỗi pack · mua bằng ${EMBER} Ember, lá nằm trong pack cho đến khi bạn mở`} back="/friends/cards" bell={false} className="cards-page" actions={<EmberPill ember={p.ember} />}>
      <section className="card pack-inventory">
        <header className="cards-daily__head">
          <div><p className="cards-eyebrow">Kho của bạn</p><h2>{ownedTotal > 0 ? `${ownedTotal} pack chưa mở` : 'Chưa có pack nào'}</h2></div>
          <span className="text-sm text-muted">Huyền thoại chắc chắn sau {p.legendaryPityIn} pack</span>
        </header>
        {owned.length === 0 ? <p className="text-sm text-muted">Mua pack bên dưới. Pack tân thủ sẽ nằm ở đây cho đến khi bạn mở.</p> : (
          <ul className="pack-inventory__list">
            {owned.map(([id, n]) => {
              const pack = catalog.packs.find(x => x.id === id);
              return pack ? (
                <li key={id}>
                  <PackWrapper pack={pack} count={n} size="sm" />
                  <div className="pack-inventory__body"><strong>{pack.name}</strong><span className="text-sm text-muted">{n} pack · {pack.theme ? THEME_LABEL[pack.theme] : 'mọi phe'}</span></div>
                  <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => open(pack)}>{busy === `open:${id}` && <span className="spinner" aria-hidden="true" />}Mở</button>
                </li>
              ) : null;
            })}
          </ul>
        )}
      </section>

      <h2 className="section__title">Cửa hàng</h2>
      <ul className="pack-shop__list">
        {catalog.packs.map(pack => {
          const open = oddsFor === pack.id;
          return (
            <li key={pack.id} className="card pack-shop__item">
              <div className="pack-shop__row">
                <PackWrapper pack={pack} />
                <div className="pack-shop__body">
                  <h3>{pack.name}</h3>
                  <p className="text-sm text-muted">{pack.tagline}</p>
                  <p className="text-sm text-muted">{pack.poolSize} lá trong kho pack{pack.theme ? ` · chỉ phe ${THEME_LABEL[pack.theme]}` : ''}</p>
                  <button type="button" className="text-link pack-shop__odds-toggle" aria-expanded={open} onClick={() => setOddsFor(open ? null : pack.id)}>{open ? 'Ẩn tỉ lệ' : 'Xem tỉ lệ từng ô'}</button>
                </div>
              </div>
              {open && (
                <table className="pack-odds">
                  <thead><tr><th>Ô</th>{RARITY_ORDER.map(r => <th key={r}><span className={`chip cards-rarity cards-rarity--${r}`}>{RARITY_LABEL[r]}</span></th>)}</tr></thead>
                  <tbody>{pack.slots.map((slot, i) => <tr key={i}><td>Lá {i + 1}</td>{RARITY_ORDER.map(r => <td key={r}>{slot[r] ? pct(slot[r]) : '—'}</td>)}</tr>)}</tbody>
                </table>
              )}
              <div className="pack-shop__buttons">
                <button type="button" className="btn btn-primary" disabled={busy !== null || p.ember < pack.price} onClick={() => buy(pack, 1)}>{busy === `${pack.id}:1` && <span className="spinner" aria-hidden="true" />}Mua 1 · {pack.price} {EMBER}</button>
                <button type="button" className="btn btn-secondary" disabled={busy !== null || p.ember < pack.price10} onClick={() => buy(pack, 10)}>Mua 10 · {pack.price10} {EMBER}</button>
              </div>
            </li>
          );
        })}
      </ul>
      {p.ember < Math.min(...catalog.packs.map(x => x.price)) && <p className="form-feedback">Bạn cần thêm Ember. Điểm danh, làm nhiệm vụ ngày hoặc <Link to="/friends/cards">đấu một trận</Link>.</p>}
      <p className="text-sm text-muted">Kết quả do máy chủ quay bằng bộ sinh số ngẫu nhiên mật mã, theo đúng bảng tỉ lệ từng ô ở trên. Sau {catalog.packs[0]?.legendaryPity ?? 50} pack không có Huyền thoại, lá thứ 5 của pack kế tiếp chắc chắn là Huyền thoại. Không mua pack bằng tiền thật.</p>
      <PackReveal pack={reveal?.pack ?? null} cards={reveal?.cards ?? null} byId={byId} remaining={reveal?.remaining ?? 0} busy={busy !== null}
        onOpenNext={() => { if (reveal) void open(reveal.pack); }} onClose={() => setReveal(null)} />
    </Page>
  );
}
