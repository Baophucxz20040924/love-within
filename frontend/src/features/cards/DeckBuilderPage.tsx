import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { cardsApi } from './api';
import { CardArt } from './CardArt';
import { CardDetailSheet } from './CardDetailSheet';
import { CardFace } from './CardFace';
import { RARITY_LABEL, RARITY_ORDER, THEME_LABEL, THEME_ORDER, bestLevel, deckLimit, plusLevel, rarityCap } from './presentation';
import type { CardDef, Catalog, PlayerView, Rarity, Theme } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';
import './formation.css';
import type { FormationSnapshot, Lane } from './types';
import { FORMATION_PRESETS, formationPresetFor } from './formation';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPE_LABEL = { minion: 'Sinh vật', spell: 'Phép', trap: 'Bẫy' } as const;
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

/** /friends/cards/decks/:id – the deck is always on screen as a tray; tap a card to add it, tap a tray row to remove one. */
export function DeckBuilderPage() {
  const { id = '' } = useParams();
  const state = useCardState();
  const { catalog, byId, isLoading, refetch } = useCatalog(state.data);
  if (!UUID.test(id)) return <Page title="Bộ bài" back="/friends/cards/decks" bell={false}><ErrorState title="Đường dẫn không hợp lệ" message="Hãy quay lại danh sách bộ bài." /></Page>;
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Bộ bài" back="/friends/cards/decks" bell={false}><Skeleton height={120} count={3} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Bộ bài" back="/friends/cards/decks" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  return <Builder key={id} id={id} p={state.data} catalog={catalog} byId={byId} />;
}

function Builder({ id, p, catalog, byId }: { id: string; p: PlayerView; catalog: Catalog; byId: Map<string, CardDef> }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { run } = useCardOps();
  const existing = p.decks.find(d => d.id === id);
  const [name, setName] = useState(existing?.name ?? `Bộ ${p.decks.length + 1}`);
  const [cardIds, setCardIds] = useState<string[]>(existing?.cardIds ?? []);
  const defaultFormation: FormationSnapshot = existing?.formation ?? { presetName: 'Cân bằng', slots: [{ id: 'front-1', lane: 'frontline', row: 0, column: 1 }, { id: 'back-1', lane: 'backline', row: 1, column: 0 }, { id: 'back-2', lane: 'backline', row: 1, column: 1 }, { id: 'back-3', lane: 'backline', row: 1, column: 2 }, { id: 'back-4', lane: 'backline', row: 1, column: 3 }] };
  const [formation, setFormation] = useState<FormationSnapshot>(defaultFormation);
  const [saved, setSaved] = useState<{ name: string; cardIds: string[]; formation: FormationSnapshot }>({ name: existing?.name ?? '', cardIds: existing?.cardIds ?? [], formation: defaultFormation });
  const [formationOpen, setFormationOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [rarity, setRarity] = useState<Rarity | 'all'>('all');
  const [type, setType] = useState<'all' | 'minion' | 'spell' | 'trap'>('all');
  const [theme, setTheme] = useState<Theme | 'all'>('all');
  const [hideFull, setHideFull] = useState(false);
  const [trayOpen, setTrayOpen] = useState(true);
  const [inspect, setInspect] = useState<CardDef | null>(null);
  const [busy, setBusy] = useState(false);
  const [pulse, setPulse] = useState<string | null>(null);
  const pulseTimer = useRef<number | null>(null);
  const isNew = !existing;
  const dirty = name !== saved.name || cardIds.join(',') !== saved.cardIds.join(',') || JSON.stringify(formation) !== JSON.stringify(saved.formation);
  const byLane = (lane: Lane) => formation.slots.filter(slot => slot.lane === lane);
  const size = catalog.rules.deckSize;
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const c of cardIds) m.set(c, (m.get(c) ?? 0) + 1); return m; }, [cardIds]);
  // Owning one copy is enough to run the full copy limit; every copy in the deck plays at your best level.
  const limitFor = (def: CardDef) => deckLimit(catalog, def, p.collection[def.id]);
  const rarityCounts = useMemo(() => { const r: Record<Rarity, number> = { common: 0, rare: 0, epic: 0, legendary: 0 }; for (const cid of cardIds) { const d = byId.get(cid); if (d) r[d.rarity] += 1; } return r; }, [cardIds, byId]);
  const rarityFull = (def: CardDef) => rarityCounts[def.rarity] >= rarityCap(catalog, def.rarity);
  const owned = useMemo(() => {
    const q = fold(query.trim());
    return catalog.cards.filter(c => !c.token && (p.collection[c.id]?.copies ?? 0) > 0)
      .filter(c => rarity === 'all' || c.rarity === rarity).filter(c => type === 'all' || c.type === type).filter(c => theme === 'all' || c.theme === theme)
      .filter(c => !q || fold(c.name).includes(q) || fold(c.text).includes(q))
      .filter(c => !hideFull || ((counts.get(c.id) ?? 0) < limitFor(c) && !rarityFull(c)))
      .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'vi'));
  }, [catalog, p.collection, rarity, type, theme, query, hideFull, counts, rarityCounts]); // eslint-disable-line react-hooks/exhaustive-deps
  const curve = useMemo(() => { const c = [0, 0, 0, 0, 0, 0, 0, 0]; for (const cid of cardIds) { const d = byId.get(cid); if (d) c[Math.min(7, Math.max(0, d.cost - 1))]! += 1; } return c; }, [cardIds, byId]);
  const typeCounts = useMemo(() => { const t = { minion: 0, spell: 0, trap: 0 }; for (const cid of cardIds) { const d = byId.get(cid); if (d) t[d.type] += 1; } return t; }, [cardIds, byId]);
  useEffect(() => { if (!existing && p.decks.length >= catalog.rules.maxDecks) { toast.error(`Tối đa ${catalog.rules.maxDecks} bộ bài.`); navigate('/friends/cards/decks', { replace: true }); } }, [existing, p.decks.length, catalog.rules.maxDecks, navigate, toast]);
  useEffect(() => () => { if (pulseTimer.current) window.clearTimeout(pulseTimer.current); }, []);

  function flash(cardId: string) {
    setPulse(cardId);
    if (pulseTimer.current) window.clearTimeout(pulseTimer.current);
    pulseTimer.current = window.setTimeout(() => setPulse(null), 500);
  }
  function add(def: CardDef) {
    const have = counts.get(def.id) ?? 0;
    if (cardIds.length >= size) { toast.info(`Bộ đã đủ ${size} lá. Bỏ một lá trong khay trước.`); return; }
    if (have >= limitFor(def)) { toast.info(`${def.name}: tối đa ${catalog.maxCopiesInDeck[def.rarity]} lá mỗi bộ.`); return; }
    if (rarityFull(def)) { toast.info(`Tối đa ${rarityCap(catalog, def.rarity)} lá ${RARITY_LABEL[def.rarity]} mỗi bộ. Bỏ bớt một lá ${RARITY_LABEL[def.rarity]} trước.`); return; }
    setCardIds(ids => [...ids, def.id]);
    flash(def.id);
  }
  function remove(cardId: string) {
    setCardIds(ids => { const i = ids.lastIndexOf(cardId); return i < 0 ? ids : [...ids.slice(0, i), ...ids.slice(i + 1)]; });
  }
  function autofill() {
    const next = [...cardIds];
    const byRarity: Record<Rarity, number> = { ...rarityCounts };
    const pool = catalog.cards.filter(c => !c.token && (p.collection[c.id]?.copies ?? 0) > 0).sort((a, b) => a.cost - b.cost || RARITY_ORDER.indexOf(b.rarity) - RARITY_ORDER.indexOf(a.rarity));
    for (let pass = 0; pass < 2 && next.length < size; pass++) {
      for (const def of pool) {
        if (next.length >= size) break;
        const have = next.filter(c => c === def.id).length;
        if (have < limitFor(def) && have <= pass && byRarity[def.rarity] < rarityCap(catalog, def.rarity)) { next.push(def.id); byRarity[def.rarity] += 1; }
      }
    }
    if (next.length === cardIds.length) toast.info('Không còn lá nào để thêm.');
    setCardIds(next);
  }
  async function save() {
    const trimmed = name.trim();
    if (!trimmed) { toast.error('Đặt tên cho bộ bài.'); return; }
    setBusy(true);
    try {
      const r = await run(op => cardsApi.saveDeck(op, id, trimmed, cardIds, formation));
      if (r) {
        setSaved({ name: trimmed, cardIds: [...cardIds], formation });
        toast.success(r.result.problems.length ? `Đã lưu bản nháp (${cardIds.length}/${size}). Bộ cần đủ ${size} lá để đấu.` : 'Đã lưu bộ bài. Sẵn sàng đấu.');
      }
    } catch { /* toasted */ } finally { setBusy(false); }
  }
  const entries = [...counts.entries()].map(([cid, n]) => ({ def: byId.get(cid)!, n })).filter(e => e.def).sort((a, b) => a.def.cost - b.def.cost || a.def.name.localeCompare(b.def.name, 'vi'));
  const maxBar = Math.max(1, ...curve);
  const complete = cardIds.length === size;
  return (
    <Page title={isNew ? 'Bộ bài mới' : 'Sửa bộ bài'} back="/friends/cards/decks" bell={false} className="cards-page deck-builder"
      actions={<button type="button" className="btn btn-primary" disabled={busy || !dirty} onClick={save}>{busy && <span className="spinner" aria-hidden="true" />}{dirty ? 'Lưu' : 'Đã lưu'}</button>}>
      <label className="field">
        <span className="field__label">Tên bộ bài</span>
        <input className="input" value={name} maxLength={catalog.rules.deckNameMax} onChange={e => setName(e.target.value)} placeholder="VD: Đêm lửa trại" />
      </label>
      <section className={`formation-editor card${formationOpen ? ' is-open' : ''}`} aria-label="Đội hình trước trận">
        <button type="button" className="deck-tray__bar" aria-expanded={formationOpen} onClick={() => setFormationOpen(o => !o)}><strong>Đội hình · {formation.presetName}</strong><span className="chip chip--brand">{byLane('frontline').length} trước · {byLane('backline').length} sau</span></button>
        {formationOpen && <>
          <input className="input" value={formation.presetName} maxLength={24} onChange={e => setFormation(f => ({ ...f, presetName: e.target.value }))} aria-label="Tên đội hình" />
          <div className="formation-presets" role="group" aria-label="Preset đội hình">{FORMATION_PRESETS.map(preset => {
            const active = formationPresetFor(formation).id === preset.id;
            return <button key={preset.id} type="button" className={`formation-presets__item${active ? ' is-active' : ''}`} aria-pressed={active} onClick={() => setFormation(preset.formation)}><strong>{preset.label}</strong><span>{preset.description}</span></button>;
          })}</div>
          <div className="formation-editor__lanes">
            {(['frontline', 'backline'] as Lane[]).map(lane => <div key={lane} className={`formation-editor__lane formation-editor__lane--${lane}`}><strong>{lane === 'frontline' ? 'Frontline · thế thủ' : 'Backline · thế công'}</strong><div className="formation-editor__lanes">{byLane(lane).map(slot => <span key={slot.id} className="formation-slot is-filled">{slot.id}</span>)}</div></div>)}
          </div>
          <p className="text-sm text-muted">Chọn 1-4, 2-3, 3-2 hoặc 4-1. Creature tự nhận thế thủ/thế công theo lane.</p>
        </>}
      </section>

      {/* The tray: always visible, collapsible to a one-line bar on small screens. */}
      <section className={`deck-tray card${trayOpen ? ' is-open' : ''}${complete ? ' is-complete' : ''}`} aria-label="Bộ bài đang dựng">
        <button type="button" className="deck-tray__bar" aria-expanded={trayOpen} onClick={() => setTrayOpen(o => !o)}>
          <span className="deck-tray__count"><strong>{cardIds.length}</strong><small>/{size}</small></span>
          <span className="deck-tray__meter" aria-hidden="true"><i style={{ width: `${(cardIds.length / size) * 100}%` }} /></span>
          <span className="deck-tray__meta">{typeCounts.minion} sinh vật · {typeCounts.spell} phép · {typeCounts.trap} bẫy<span className="deck-tray__caps">{(['epic', 'legendary'] as Rarity[]).map(r => <span key={r} className={`cards-rarity--${r}${rarityCounts[r] >= rarityCap(catalog, r) ? ' is-full' : ''}`}>{RARITY_LABEL[r]} {rarityCounts[r]}/{rarityCap(catalog, r)}</span>)}</span></span>
          <Icon name={trayOpen ? 'chevronLeft' : 'chevronRight'} size={18} className="deck-tray__chev" />
        </button>
        {trayOpen && (
          <div className="deck-tray__body">
            <div className="decks-curve deck-tray__curve" aria-label="Phân bố mana">{curve.map((n, i) => <span key={i}><i style={{ height: `${(n / maxBar) * 100}%` }} /><small>{i + 1}{i === 7 ? '+' : ''}</small></span>)}</div>
            {entries.length === 0 ? <p className="text-sm text-muted deck-tray__empty">Chưa có lá nào. Chạm vào lá bên dưới để thêm, chạm vào dòng trong khay để bỏ một bản.</p> : (
              <ul className="deck-entries deck-tray__list">
                {entries.map(({ def, n }) => (
                  <li key={def.id} className={pulse === def.id ? 'is-pulse' : ''}>
                    <button type="button" className="deck-entries__row" onClick={() => remove(def.id)} aria-label={`Bỏ một ${def.name} khỏi bộ (còn ${n})`}>
                      <span className="deck-entries__cost" aria-hidden="true">{def.cost}</span>
                      <CardArt def={def} size="xs" className="deck-entries__art" />
                      <span className="deck-entries__name">{def.name}{bestLevel(p.collection[def.id]) > 0 ? ` ${plusLevel(bestLevel(p.collection[def.id]))}` : ''}</span>
                      <span className="deck-entries__count">×{n}</span>
                      <span className="deck-entries__minus" aria-hidden="true">−</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="deck-tray__actions">
              <button type="button" className="btn btn-outline" onClick={autofill} disabled={complete}>Tự điền cho đủ</button>
              <button type="button" className="btn btn-ghost" onClick={() => setCardIds([])} disabled={cardIds.length === 0}>Xóa hết</button>
              {complete ? <span className="chip chip--success">Đủ 20 lá</span> : <span className="chip chip--warning">Thiếu {size - cardIds.length} lá</span>}
            </div>
          </div>
        )}
      </section>

      <div className="cards-filters deck-builder__filters">
        <label className="input-wrap deck-search">
          <Icon name="search" size={18} className="text-muted" />
          <input className="input" type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm theo tên hoặc hiệu ứng…" aria-label="Tìm lá bài" />
        </label>
        <div className="cards-chips" role="group" aria-label="Phe">
          {THEME_ORDER.map(t => <button key={t} type="button" className={`chip cards-theme cards-theme--${t}${theme === t ? ' is-active' : ''}`} aria-pressed={theme === t} onClick={() => setTheme(theme === t ? 'all' : t)}>{THEME_LABEL[t]}</button>)}
        </div>
        <div className="cards-chips" role="group" aria-label="Bộ lọc">
          {RARITY_ORDER.map(r => <button key={r} type="button" className={`chip cards-rarity cards-rarity--${r}${rarity === r ? ' is-active' : ''}`} aria-pressed={rarity === r} onClick={() => setRarity(rarity === r ? 'all' : r)}>{RARITY_LABEL[r]}</button>)}
          {(['minion', 'spell', 'trap'] as const).map(t => <button key={t} type="button" className={`chip${type === t ? ' chip--brand' : ''}`} aria-pressed={type === t} onClick={() => setType(type === t ? 'all' : t)}>{TYPE_LABEL[t]}</button>)}
          <label className="chip deck-builder__toggle"><input type="checkbox" checked={hideFull} onChange={e => setHideFull(e.target.checked)} /> Ẩn lá đã đủ</label>
        </div>
      </div>
      <p className="text-sm text-muted deck-builder__hint">Chạm vào lá để thêm vào bộ. Nút <b>ⓘ</b> ở góc mở chi tiết và nâng cấp.</p>
      {owned.length === 0 && <p className="text-sm text-muted cards-empty">Không có lá nào khớp bộ lọc.</p>}
      <ul className="cards-grid deck-grid" aria-label="Lá đang sở hữu">
        {owned.map(def => {
          const e = p.collection[def.id]!, have = counts.get(def.id) ?? 0, limit = limitFor(def), maxed = have >= limit;
          return <li key={def.id} className={`${maxed ? 'is-maxed' : ''}${pulse === def.id ? ' is-pulse' : ''}`}>
            <CardFace def={def} level={bestLevel(e)} inDeck={{ count: have, max: limit }} size="sm" marked={have > 0} dim={maxed}
              onClick={() => add(def)} ariaLabel={`${def.name}, trong bộ ${have} trên ${limit}. Chạm để thêm.`} />
            <button type="button" className="deck-grid__info" aria-label={`Xem chi tiết ${def.name}`} onClick={e => { e.stopPropagation(); setInspect(def); }}>ⓘ</button>
          </li>;
        })}
      </ul>
      <CardDetailSheet def={inspect} state={p} catalog={catalog} onClose={() => setInspect(null)}
        footerAction={inspect ? { label: 'Thêm vào bộ', onClick: () => { add(inspect); setInspect(null); }, disabled: (counts.get(inspect.id) ?? 0) >= limitFor(inspect) || rarityFull(inspect) || cardIds.length >= size } : undefined} />
    </Page>
  );
}
