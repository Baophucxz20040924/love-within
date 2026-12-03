import { useMemo, useState } from 'react';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { CardDetailSheet } from './CardDetailSheet';
import { CardFace } from './CardFace';
import { EmberPill } from './CardsHubPage';
import { RARITY_LABEL, RARITY_ORDER, THEME_LABEL, THEME_ORDER, bestLevel, canMerge } from './presentation';
import type { CardDef, Rarity, Theme } from './types';
import { useCardState, useCatalog } from './useCardGame';
import './cards.css';

type Owned = 'all' | 'owned' | 'missing';
type Sort = 'cost' | 'rarity' | 'level' | 'copies';

/** /friends/cards/collection: every card in the set, what you own, and the upgrade sheet. */
export function CollectionPage() {
  const state = useCardState();
  const { catalog, isLoading, refetch } = useCatalog(state.data);
  const [owned, setOwned] = useState<Owned>('all');
  const [rarity, setRarity] = useState<Rarity | 'all'>('all');
  const [sort, setSort] = useState<Sort>('cost');
  const [type, setType] = useState<'all' | 'minion' | 'spell' | 'trap'>('all');
  const [theme, setTheme] = useState<Theme | 'all'>('all');
  const [selected, setSelected] = useState<CardDef | null>(null);
  const cards = useMemo(() => {
    if (!catalog || !state.data) return [];
    const col = state.data.collection;
    const entry = (id: string) => ({ copies: col[id]?.copies ?? 0, level: bestLevel(col[id]) });
    return catalog.cards.filter(c => !c.token)
      .filter(c => owned === 'all' || (owned === 'owned' ? entry(c.id).copies > 0 : entry(c.id).copies === 0))
      .filter(c => rarity === 'all' || c.rarity === rarity)
      .filter(c => type === 'all' || c.type === type)
      .filter(c => theme === 'all' || c.theme === theme)
      .sort((a, b) => {
        if (sort === 'rarity') return RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity) || a.cost - b.cost;
        if (sort === 'level') return entry(b.id).level - entry(a.id).level || entry(b.id).copies - entry(a.id).copies || a.cost - b.cost;
        if (sort === 'copies') return entry(b.id).copies - entry(a.id).copies || a.cost - b.cost;
        return a.cost - b.cost || a.name.localeCompare(b.name, 'vi');
      });
  }, [catalog, state.data, owned, rarity, sort, type, theme]);
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Bộ sưu tập" back="/friends/cards" bell={false}><Skeleton height={120} count={3} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Bộ sưu tập" back="/friends/cards" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  const p = state.data;
  const ownedCount = Object.values(p.collection).filter(e => e.copies > 0).length;
  const total = catalog.cards.filter(c => !c.token).length;
  const canUpgrade = (def: CardDef) => canMerge(catalog, def, p.collection[def.id], p.ember);
  const upgradable = catalog.cards.filter(c => !c.token && canUpgrade(c)).length;
  return (
    <Page title="Bộ sưu tập" subtitle={`${ownedCount}/${total} lá · ${upgradable} lá ghép được`} back="/friends/cards" bell={false} className="cards-page" actions={<EmberPill ember={p.ember} />}>
      <div className="cards-filters">
        <div className="segmented" role="radiogroup" aria-label="Sở hữu">
          {(['all', 'owned', 'missing'] as Owned[]).map(o => <button key={o} type="button" role="radio" aria-checked={owned === o} className={`segmented__item${owned === o ? ' is-active' : ''}`} onClick={() => setOwned(o)}>{o === 'all' ? 'Tất cả' : o === 'owned' ? 'Đã có' : 'Chưa có'}</button>)}
        </div>
        <div className="cards-chips" role="group" aria-label="Độ hiếm">
          <button type="button" className={`chip${rarity === 'all' ? ' chip--brand' : ''}`} aria-pressed={rarity === 'all'} onClick={() => setRarity('all')}>Mọi độ hiếm</button>
          {RARITY_ORDER.map(r => <button key={r} type="button" className={`chip cards-rarity cards-rarity--${r}${rarity === r ? ' is-active' : ''}`} aria-pressed={rarity === r} onClick={() => setRarity(rarity === r ? 'all' : r)}>{RARITY_LABEL[r]}</button>)}
        </div>
        <div className="cards-chips" role="group" aria-label="Phe">
          {THEME_ORDER.map(t => <button key={t} type="button" className={`chip cards-theme cards-theme--${t}${theme === t ? ' is-active' : ''}`} aria-pressed={theme === t} onClick={() => setTheme(theme === t ? 'all' : t)}>{THEME_LABEL[t]}</button>)}
        </div>
        <div className="cards-chips" role="group" aria-label="Loại và sắp xếp">
          <button type="button" className={`chip${type === 'minion' ? ' chip--brand' : ''}`} aria-pressed={type === 'minion'} onClick={() => setType(type === 'minion' ? 'all' : 'minion')}>Sinh vật</button>
          <button type="button" className={`chip${type === 'spell' ? ' chip--brand' : ''}`} aria-pressed={type === 'spell'} onClick={() => setType(type === 'spell' ? 'all' : 'spell')}>Phép</button>
          <button type="button" className={`chip${type === 'trap' ? ' chip--brand' : ''}`} aria-pressed={type === 'trap'} onClick={() => setType(type === 'trap' ? 'all' : 'trap')}>Bẫy</button>
          <label className="cards-sort">Xếp theo
            <select className="input" value={sort} onChange={e => setSort(e.target.value as Sort)}>
              <option value="cost">Mana</option><option value="rarity">Độ hiếm</option><option value="level">Cấp</option><option value="copies">Số bản</option>
            </select>
          </label>
        </div>
      </div>
      {cards.length === 0 ? <p className="text-sm text-muted cards-empty">Không có lá nào khớp bộ lọc.</p> : (
        <ul className="cards-grid" aria-label="Lá bài">
          {cards.map(def => {
            const e = { copies: p.collection[def.id]?.copies ?? 0, level: bestLevel(p.collection[def.id]) };
            const ready = canUpgrade(def);
            return (
              <li key={def.id} className={ready ? 'is-ready' : ''}>
                <CardFace def={def} level={e.level} copies={e.copies} dim={e.copies === 0} size="sm" onClick={() => setSelected(def)} />
                {ready && <span className="cards-grid__ready" aria-hidden="true">Ghép được</span>}
              </li>
            );
          })}
        </ul>
      )}
      <CardDetailSheet def={selected} state={p} catalog={catalog} onClose={() => setSelected(null)} />
    </Page>
  );
}
