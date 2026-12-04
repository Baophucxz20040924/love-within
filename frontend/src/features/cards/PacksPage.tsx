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

const POOL_TYPE_LABEL = { minion: 'sinh vật', spell: 'phép', trap: 'bẫy' } as const;
/** What a pack draws from: one faction, a few card types from every faction, or everything. */
function poolLabel(pack: PackDef, long = false): string {
  if (pack.theme) return long ? `chỉ phe ${THEME_LABEL[pack.theme]}` : THEME_LABEL[pack.theme];
  if (pack.cardTypes?.length) { const types = pack.cardTypes.map(type => POOL_TYPE_LABEL[type]).join(' và '); return long ? `chỉ ${types} · mọi phe` : types; }
  return 'mọi phe';
}

/** /friends/cards/packs: buy and open packs immediately, or open an existing inventory stack in batches. */
export function PacksPage() {
  const state = useCardState();
  const { catalog, byId, isLoading, refetch } = useCatalog(state.data);
  const { run } = useCardOps();
  const [busy, setBusy] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ pack: PackDef; cards: PackCard[]; remaining: number; count: number } | null>(null);
  const [oddsFor, setOddsFor] = useState<string | null>(null);
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Mở pack" back="/friends/cards" bell={false}><Skeleton height={160} count={2} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Mở pack" back="/friends/cards" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  const p = state.data;
  const owned = Object.entries(p.packs).filter(([, n]) => n > 0);
  const ownedTotal = owned.reduce((sum, [, n]) => sum + n, 0);
  async function open(pack: PackDef, count: number) {
    setBusy(`open:${pack.id}:${count}`);
    try { const r = await run(op => cardsApi.openPack(op, pack.id, count)); if (r) setReveal({ pack, cards: r.result.cards, remaining: r.result.remaining, count: r.result.count }); }
    catch { /* toasted */ } finally { setBusy(null); }
  }
  async function buyAndOpen(pack: PackDef, count: 1 | 10) {
    setBusy(`buy:${pack.id}:${count}`);
    try {
      const result = await run(op => cardsApi.purchaseAndOpen(op, pack.id, count));
      if (result) setReveal({ pack, cards: result.result.cards, remaining: result.result.remaining, count });
    } catch { /* toasted */ } finally { setBusy(null); }
  }
  const pct = (n: number | undefined) => `${(((n ?? 0) / 1000) * 100).toFixed(1).replace(/\.0$/, '')}%`;
  return (
    <Page title="Mở pack" subtitle="Mua là mở ngay · 10 pack = 50 lá · pack chưa mở vẫn nằm trong kho" back="/friends/cards" bell={false} className="cards-page" actions={<EmberPill ember={p.ember} />}>
      <section className="card pack-inventory">
        <header className="cards-daily__head">
          <div><p className="cards-eyebrow">Kho của bạn</p><h2>{ownedTotal > 0 ? `${ownedTotal} pack chưa mở` : 'Chưa có pack nào'}</h2></div>
          <span className="text-sm text-muted">Huyền thoại chắc chắn sau {p.legendaryPityIn} pack</span>
        </header>
        {owned.length === 0 ? <p className="text-sm text-muted">Mua pack bên dưới để mở ngay. Pack tân thủ chưa mở vẫn nằm trong kho.</p> : (
          <ul className="pack-inventory__list">
            {owned.map(([id, n]) => {
              const pack = catalog.packs.find(x => x.id === id);
              if (!pack) return null;
              const openCount = Math.min(10, n);
              const inventoryCounts = openCount > 1 ? [1, openCount] : [1];
              return (
                <li key={id}>
                  <PackWrapper pack={pack} count={n} size="sm" />
                  <div className="pack-inventory__body"><strong>{pack.name}</strong><span className="text-sm text-muted">{n} pack · {n * 5} lá có thể mở · {poolLabel(pack)}</span></div>
                  <div className="pack-inventory__actions">{inventoryCounts.map((batch, index) => <button key={batch} type="button" className={`btn ${index === 0 ? 'btn-primary' : 'btn-secondary'}`} disabled={busy !== null} onClick={() => void open(pack, batch)}>{busy === `open:${id}:${batch}` && <span className="spinner" aria-hidden="true" />}Mở {batch} pack · {batch * 5} lá</button>)}</div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <h2 className="section__title">Cửa hàng</h2>
      <ul className="pack-shop__list">
        {catalog.packs.map(pack => {
          const oddsOpen = oddsFor === pack.id;
          return (
            <li key={pack.id} className="card pack-shop__item">
              <div className="pack-shop__row">
                <PackWrapper pack={pack} />
                <div className="pack-shop__body">
                  <h3>{pack.name}</h3>
                  <p className="text-sm text-muted">{pack.tagline}</p>
                  <p className="text-sm text-muted">{pack.poolSize} lá trong pack · {poolLabel(pack, true)}</p>
                  <button type="button" className="text-link pack-shop__odds-toggle" aria-expanded={oddsOpen} onClick={() => setOddsFor(oddsOpen ? null : pack.id)}>{oddsOpen ? 'Ẩn tỉ lệ' : 'Xem tỉ lệ từng ô'}</button>
                </div>
              </div>
              {oddsOpen && <table className="pack-odds"><thead><tr><th>Ô</th>{RARITY_ORDER.map(r => <th key={r}><span className={`chip cards-rarity cards-rarity--${r}`}>{RARITY_LABEL[r]}</span></th>)}</tr></thead><tbody>{pack.slots.map((slot, i) => <tr key={i}><td>Lá {i + 1}</td>{RARITY_ORDER.map(r => <td key={r}>{slot[r] ? pct(slot[r]) : '—'}</td>)}</tr>)}</tbody></table>}
              <div className="pack-shop__buttons">
                <button type="button" className="btn btn-primary" disabled={busy !== null || p.ember < pack.price} onClick={() => void buyAndOpen(pack, 1)}>{busy === `buy:${pack.id}:1` && <span className="spinner" aria-hidden="true" />}Mua & mở 1 pack · 5 lá · {pack.price} {EMBER}</button>
                <button type="button" className="btn btn-secondary" disabled={busy !== null || p.ember < pack.price10} onClick={() => void buyAndOpen(pack, 10)}>Mua & mở 10 pack · 50 lá · {pack.price10} {EMBER}</button>
              </div>
            </li>
          );
        })}
      </ul>
      {p.ember < Math.min(...catalog.packs.map(x => x.price)) && <p className="form-feedback">Bạn cần thêm Ember. Điểm danh, làm nhiệm vụ ngày hoặc <Link to="/friends/cards">đấu một trận</Link>.</p>}
      <p className="text-sm text-muted">Kết quả do máy chủ quay bằng bộ sinh số ngẫu nhiên mật mã, theo đúng bảng tỉ lệ từng ô. Không mua pack bằng tiền thật.</p>
      <PackReveal pack={reveal?.pack ?? null} cards={reveal?.cards ?? null} byId={byId} remaining={reveal?.remaining ?? 0} count={reveal?.count ?? 1} busy={busy !== null} onOpenNext={() => { if (reveal) void open(reveal.pack, Math.min(10, reveal.remaining)); }} onClose={() => setReveal(null)} />
    </Page>
  );
}
