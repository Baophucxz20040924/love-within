import { useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { cardsApi } from './api';
import { CardFace } from './CardFace';
import { EmberPill } from './CardsHubPage';
import { RARITY_ORDER, defaultMainLevel, levelGroups, levelPerk, levelSummary, missShort, plusLevel, upgradeKind, upgradeQuote, type UpgradeQuote } from './presentation';
import type { CardDef, Catalog, PlayerView, UpgradeResult } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';

// Build tension before the merge result lands.
// Leave enough time for the cards to draw together before the reveal lands.
const MERGE_MS = 2600;
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
// This image lives in `frontend/public` so Vite copies it without bundling it
// into the JavaScript chunk. BASE_URL also keeps the scene working when the
// frontend is mounted below the domain root.
const RITUAL_ART_URL = `${import.meta.env.BASE_URL}ritual-art/phoenix.avif`;

/**
 * /friends/cards/upgrade: "ép thẻ" as a merge, FIFA-Online style. Every copy has its own level. Pick a main card
 * (any level), the bench puts one +0 copy of the same card next to it, and the result slot shows the next level.
 * Success: the main card goes up one level. Miss: the +0 copy is gone and the main card may drop (shown before you
 * press, never as a percentage). Copies a deck needs are never used as material.
 * URL: ?card=<id>&level=<main level>, so links from the detail sheet open the right copy.
 */
export function UpgradePage() {
  const state = useCardState();
  const { catalog, isLoading, refetch } = useCatalog(state.data);
  const [params, setParams] = useSearchParams();
  if (state.isLoading || (isLoading && !catalog)) return <Page title="Ép thẻ" back="/friends/cards" bell={false}><Skeleton height={160} count={3} /></Page>;
  if (state.isError || !state.data || !catalog) return <Page title="Ép thẻ" back="/friends/cards" bell={false}><ErrorState onRetry={() => { void state.refetch(); void refetch(); }} /></Page>;
  const p = state.data;
  if (!p.onboarded) return <Page title="Ép thẻ" back="/friends/cards" bell={false}><p className="text-sm text-muted">Hãy nhận bộ khởi đầu ở trang chính trước.</p></Page>;
  const card = params.get('card'), level = Number(params.get('level'));
  const picked = card ? { cardId: card, level: Number.isInteger(level) ? level : -1 } : null;
  return <Bench p={p} catalog={catalog} picked={picked} onPick={(cardId, lvl) => setParams({ card: cardId, level: String(lvl) }, { replace: true })} />;
}

interface Tile { def: CardDef; level: number; count: number; ready: boolean }
interface Outcome { def: CardDef; result: UpgradeResult }
interface Ritual { def: CardDef; level: number; quote: UpgradeQuote; phase: 'ready' | 'merging' | 'done'; result?: UpgradeResult }
interface BenchProps { p: PlayerView; catalog: Catalog; picked: { cardId: string; level: number } | null; onPick: (cardId: string, level: number) => void }

function Bench({ p, catalog, picked, onPick }: BenchProps) {
  const { run } = useCardOps();
  const [ritual, setRitual] = useState<Ritual | null>(null);
  const [history, setHistory] = useState<Outcome[]>([]);
  const [onlyReady, setOnlyReady] = useState(true);
  const [cardSearch, setCardSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState<'all' | CardDef['rarity']>('all');
  const [themeFilter, setThemeFilter] = useState<'all' | CardDef['theme']>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | CardDef['type']>('all');

  // Every (card, level) stack you own is one tile: "Người gác đền +1" and "Người gác đền +0 ×2" are different cards.
  const tiles: Tile[] = catalog.cards
    .filter(c => !c.token && (p.collection[c.id]?.copies ?? 0) > 0)
    .flatMap(def => levelGroups(p.collection[def.id]).map(g => ({ def, level: g.level, count: g.count, ready: upgradeQuote(catalog, def, p.collection[def.id], g.level, p.ember).reason === null })))
    .sort((a, b) => Number(b.ready) - Number(a.ready) || b.level - a.level || RARITY_ORDER.indexOf(b.def.rarity) - RARITY_ORDER.indexOf(a.def.rarity) || a.def.cost - b.def.cost || a.def.name.localeCompare(b.def.name, 'vi'));
  const readyCount = tiles.filter(t => t.ready).length;
  const normalizedSearch = cardSearch.trim().toLocaleLowerCase('vi');
  const filteredTiles = tiles.filter(t => {
    if (rarityFilter !== 'all' && t.def.rarity !== rarityFilter) return false;
    if (themeFilter !== 'all' && t.def.theme !== themeFilter) return false;
    if (typeFilter !== 'all' && t.def.type !== typeFilter) return false;
    return !normalizedSearch || `${t.def.name} ${t.def.text}`.toLocaleLowerCase('vi').includes(normalizedSearch);
  });
  const list = onlyReady && readyCount > 0 ? filteredTiles.filter(t => t.ready) : filteredTiles;

  // Main card: the copy in the URL while you still own it, else the best copy of that card, else the first tile.
  const pickedDef = picked ? catalog.cards.find(c => c.id === picked.cardId && !c.token) : undefined;
  const pickedEntry = pickedDef ? p.collection[pickedDef.id] : undefined;
  const main = pickedDef && pickedEntry?.copies
    ? { def: pickedDef, level: (pickedEntry.byLevel[picked!.level] ?? 0) > 0 ? picked!.level : defaultMainLevel(catalog, pickedDef, pickedEntry) }
    : tiles[0] ? { def: tiles[0].def, level: tiles[0].level } : null;
  const quote = main ? upgradeQuote(catalog, main.def, p.collection[main.def.id], main.level, p.ember) : null;
  const risky = Boolean(main && quote && quote.nextLevel !== null && quote.failFloor < main.level);
  const milestoneLevel = Math.max(main?.level ?? 0, quote?.nextLevel ?? 0);

  function pickCard(cardId: string, lvl: number) {
    onPick(cardId, lvl);
    window.requestAnimationFrame(() => document.getElementById('merge-bench')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function beginRitual() {
    if (!main || !quote || quote.reason !== null || quote.nextLevel === null) return;
    setRitual({ def: main.def, level: main.level, quote, phase: 'ready' });
  }

  async function commitRitual() {
    if (!ritual || ritual.phase !== 'ready') return;
    setRitual(current => current ? { ...current, phase: 'merging' } : current);
    try {
      const [res] = await Promise.all([run(op => cardsApi.upgrade(op, ritual.def.id, ritual.level)), delay(MERGE_MS * 1.5)]);
      // A failed operation is surfaced by the hook. Leave the dedicated screen
      // so a transient failure cannot strand the ritual in its merging state.
      if (!res) {
        setRitual(null);
        return;
      }
      const done = { def: ritual.def, result: res.result };
      setHistory(h => [done, ...h].slice(0, 6));
      onPick(ritual.def.id, res.result.level);
      setRitual(current => current ? { ...current, phase: 'done', result: res.result } : current);
    } catch {
      setRitual(null);
    }
  }

  if (ritual) return <RitualScreen ritual={ritual} p={p} onBack={() => setRitual(null)} onCommit={() => { void commitRitual(); }} />;

  return (
    <Page title="Ép thẻ" subtitle={`Ghép 2 thẻ cùng tên để lên cấp · tối đa +${catalog.rules.maxLevel}`} back="/friends/cards" bell={false} className="cards-page" actions={<EmberPill ember={p.ember} />}>
      {!main || !quote ? (
        <section className="card"><p className="text-sm text-muted">Bạn chưa có lá nào. <Link to="/friends/cards/packs">Mở pack</Link> để bắt đầu.</p></section>
      ) : (
        <section id="merge-bench" className={`card merge-bench${milestoneLevel >= 5 ? ' merge-bench--high-level' : ''}${milestoneLevel >= 8 ? ' merge-bench--elite' : ''}${milestoneLevel >= 4 ? ` merge-bench--milestone-${Math.min(milestoneLevel, 10)}` : ''}`} aria-labelledby="merge-title">
          <header className="merge-bench__head"><p className="cards-eyebrow">Bàn ghép thẻ</p><h2 id="merge-title">{main.def.name}</h2></header>
          <div className="merge-row">
            <figure className="merge-slot">
              <CardFace def={main.def} level={main.level} size="md" className="merge-main" />
              <figcaption><strong>Thẻ chính {plusLevel(main.level)}</strong><span>{levelSummary(main.def, main.level)}</span></figcaption>
            </figure>
            <span className="merge-op" aria-hidden="true">+</span>
            <figure className={`merge-slot${quote.materials > 0 ? '' : ' is-missing'}`}>
              {quote.materials > 0 ? <CardFace def={main.def} level={0} size="md" className="merge-material" /> : <div className="merge-empty cardface cardface--md" aria-hidden="true"><span>+0</span></div>}
              <figcaption><strong>Nguyên liệu +0</strong><span>{quote.materials > 0 ? `còn ${quote.materials} thẻ +0 rảnh` : 'chưa có'}</span></figcaption>
            </figure>
          </div>
          {quote.nextLevel === null ? (
            <div className="upgrade-max" role="status"><span aria-hidden="true">👑</span><div><strong>{main.def.name} {plusLevel(main.level)} đã đạt cấp tối đa.</strong><p className="text-sm text-muted">Chọn thẻ khác bên dưới.</p></div></div>
          ) : <>
            <div className="merge-arrow" aria-hidden="true"><Icon name="chevronRight" size={20} /></div>
            <figure className="merge-slot merge-slot--result">
              <CardFace def={main.def} level={quote.nextLevel} size="md" className="merge-result" />
              <figcaption><strong>Thành công: {plusLevel(quote.nextLevel)}</strong><span>{levelSummary(main.def, quote.nextLevel)}</span></figcaption>
            </figure>
            <ul className="merge-outcomes">
              <li className="is-win"><span aria-hidden="true">✨</span><span><strong>Thành công:</strong> thẻ chính lên {plusLevel(quote.nextLevel)} ({levelSummary(main.def, quote.nextLevel)}).</span></li>
              <li className={risky ? 'is-risk' : ''}><span aria-hidden="true">{risky ? '💥' : '💨'}</span><span><strong>Hụt:</strong> mất thẻ +0, thẻ chính {missShort(main.level, quote).toLowerCase()}.</span></li>
            </ul>
            {quote.reason ? (
              <div className="merge-blocked" role="status">
                <p>{quote.reason}</p>
                <div className="btn-row"><Link to="/friends/cards/packs" className="btn btn-sm btn-primary">Mở pack</Link></div>
              </div>
            ) : (
              <button type="button" className={`btn btn-lg btn-block merge-go ${risky ? 'btn-danger' : 'btn-primary'}`} onClick={beginRitual}>
                <Icon name="zap" size={18} /> Ép thẻ {plusLevel(main.level)} → {plusLevel(quote.nextLevel)}
              </button>
            )}
            <p className="text-sm text-muted merge-note">Tỉ lệ không công khai: +1 dễ, càng lên cao càng khó. Bộ bài chỉ cần bạn có 1 thẻ, và mọi lá trong bộ đấu ở cấp cao nhất bạn có, nên ép thẻ không bao giờ làm hỏng bộ bài.</p>
          </>}
        </section>
      )}

      <section className="card upgrade-picker">
        <header className="upgrade-picker__head">
          <div><p className="cards-eyebrow">Chọn thẻ chính</p><h2>Thẻ của bạn</h2></div>
          {readyCount > 0 && <label className="upgrade-picker__toggle"><input type="checkbox" checked={onlyReady} onChange={e => setOnlyReady(e.target.checked)} /> Chỉ thẻ ghép được ({readyCount})</label>}
        </header>
        <div className="upgrade-picker__filters" role="search" aria-label="Tìm và lọc thẻ">
          <label className="upgrade-picker__search"><span className="sr-only">Tìm thẻ</span><input type="search" value={cardSearch} onChange={e => setCardSearch(e.target.value)} placeholder="Tìm theo tên thẻ…" /></label>
          <label><span className="sr-only">Lọc độ hiếm</span><select value={rarityFilter} onChange={e => setRarityFilter(e.target.value as typeof rarityFilter)}><option value="all">Mọi độ hiếm</option><option value="common">Thường</option><option value="rare">Hiếm</option><option value="epic">Sử thi</option><option value="legendary">Huyền thoại</option></select></label>
          <label><span className="sr-only">Lọc phe</span><select value={themeFilter} onChange={e => setThemeFilter(e.target.value as typeof themeFilter)}><option value="all">Mọi phe</option><option value="harbor">Bến tàu</option><option value="alley">Hẻm tối</option><option value="lantern">Đèn lồng</option><option value="ember">Than hồng</option><option value="mist">Sương mù</option></select></label>
          <label><span className="sr-only">Lọc loại thẻ</span><select value={typeFilter} onChange={e => setTypeFilter(e.target.value as typeof typeFilter)}><option value="all">Mọi loại</option><option value="minion">Sinh vật</option><option value="spell">Phép</option><option value="trap">Bẫy</option></select></label>
        </div>
        {readyCount === 0 && <p className="text-sm text-muted">Chưa có thẻ nào ghép được. Cần 2 thẻ cùng tên, trong đó có 1 thẻ +0 làm nguyên liệu. <Link to="/friends/cards/packs">Mở pack</Link> để có thêm.</p>}
        {readyCount > 0 && list.length === 0 && <p className="text-sm text-muted">Không tìm thấy thẻ phù hợp.</p>}
        <ul className="cards-grid" aria-label="Thẻ của bạn theo cấp">
          {list.map(t => (
            <li key={`${t.def.id}:${t.level}`} className={t.ready ? 'is-ready' : ''}>
              <CardFace def={t.def} level={t.level} copies={t.count} size="sm" selected={main?.def.id === t.def.id && main.level === t.level} onClick={() => pickCard(t.def.id, t.level)}
                ariaLabel={`${t.def.name} ${plusLevel(t.level)}, ${t.count} thẻ${t.ready ? ', ghép được' : ''}`} />
              {t.ready && <span className="cards-grid__ready" aria-hidden="true">Ghép được</span>}
            </li>
          ))}
        </ul>
      </section>

      {main && <Ladder def={main.def} catalog={catalog} current={main.level} />}

      {history.length > 0 && (
        <section className="card upgrade-history">
          <p className="cards-eyebrow">Vừa rồi</p>
          <ul>
            {history.map((h, i) => <li key={`${h.def.id}-${i}`} className={h.result.success ? 'is-success' : 'is-fail'}><span aria-hidden="true">{h.result.success ? '✨' : h.result.dropped > 0 ? '💥' : '💨'}</span><span>{h.def.name} {plusLevel(h.result.fromLevel)} → {plusLevel(h.result.level)}</span></li>)}
          </ul>
        </section>
      )}

    </Page>
  );
}

function RitualScreen({ ritual, p, onBack, onCommit }: { ritual: Ritual; p: PlayerView; onBack: () => void; onCommit: () => void }) {
  const { def, level, quote, phase, result } = ritual;
  const targetLevel = result?.level ?? quote.nextLevel ?? level;
  const milestone = Math.max(level, targetLevel);
  const milestoneClass = milestone >= 4 ? ` merge-bench--milestone-${Math.min(milestone, 10)}` : '';
  const tone = result ? (result.success ? 'is-success' : result.dropped > 0 ? 'is-drop' : 'is-fail') : '';
  const failureKind = result && !result.success ? (result.dropped > 0 ? 'drop' : 'hold') : null;
  const doneHeading = result?.success ? 'Đã hợp nhất' : result?.dropped ? 'Hụt cấp' : 'Giữ nguyên cấp';
  const resultTag = result?.success ? 'UPGRADE COMPLETE' : result?.dropped ? 'HỤT CẤP' : 'GIỮ CẤP';
  return (
    <Page title="Ép thẻ" subtitle={`${def.name} · ${plusLevel(level)} → ${plusLevel(targetLevel)}`} back="/friends/cards/upgrade" bell={false} className="cards-page cards-page--ritual" actions={<EmberPill ember={p.ember} />}>
      <section className={`upgrade-ritual ritual--${def.theme} ritual--rarity-${def.rarity}${milestoneClass} ${phase === 'merging' ? 'is-merging' : ''} ${phase === 'done' ? 'is-done is-tap-to-return' : ''}${result?.success ? ' is-success' : failureKind ? ` is-failure is-${failureKind}` : ''}`} aria-busy={phase === 'merging'} role={phase === 'done' ? 'button' : undefined} tabIndex={phase === 'done' ? 0 : undefined} aria-label={phase === 'done' ? 'Quay lại bàn ép thẻ' : undefined} onClick={event => { if (phase === 'done' && !(event.target as HTMLElement).closest('button')) onBack(); }} onKeyDown={event => { if (phase === 'done' && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); onBack(); } }}>
        {phase !== 'done' && <button type="button" className="btn btn-sm ritual-back" onClick={onBack} disabled={phase === 'merging'}>← Chọn lại</button>}
        <div className="ritual-heading"><span className="cards-eyebrow">Màn ép thẻ</span><h1>{phase === 'done' ? doneHeading : 'Hai lá · Một sức mạnh'}</h1><p>{phase === 'done' ? `${def.name} ${plusLevel(result?.level ?? level)} · ${levelSummary(def, result?.level ?? level)}` : 'Hai lá sẽ cộng hưởng trước khi bạn xác nhận ép.'}</p></div>
        <div className={`ritual-stage${tone ? ` ${tone}` : ''}`}>
          {def.id === 'c101' ? <img className="ritual-stage__art ritual-stage__art--phoenix" src={RITUAL_ART_URL} alt="" aria-hidden="true" draggable={false} /> : <span className={`ritual-stage__art ritual-stage__art--icon ritual-stage__art--${def.theme}`} style={{ '--ritual-icon': `url(/card-art/${encodeURIComponent(def.art)}.svg)` } as CSSProperties} aria-hidden="true" />}
          <span className="ritual-stage__spotlight" aria-hidden="true" />
          {phase === 'done' ? (
            <div className="ritual-merged-wrap"><span className="ritual-reveal-tag" aria-hidden="true">{resultTag}</span><span className="ritual-spark" aria-hidden="true">✦</span>{result?.success && <><span className="ritual-smoke" aria-hidden="true" /><span className="ritual-success-fx" aria-hidden="true"><i className="ritual-success-fx__burst" /><i className="ritual-success-fx__ring ritual-success-fx__ring--one" /><i className="ritual-success-fx__ring ritual-success-fx__ring--two" />{Array.from({ length: 16 }, (_, i) => <i className="ritual-success-fx__star" key={i} />)}</span></>}{result && !result.success && <span className={`ritual-failure-fx ritual-failure-fx--${failureKind}`} aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <i className="ritual-failure-fx__bolt" key={i} />)}</span>}<CardFace def={def} level={result?.level ?? level} size="lg" className="ritual-card ritual-card--merged" /><strong>{plusLevel(result?.level ?? level)}</strong>{result?.success && <span className="ritual-confetti" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} />)}</span>}</div>
          ) : (
            <>
              <CardFace def={def} level={level} size="lg" className="ritual-card ritual-card--main" />
              <span className="ritual-plus" aria-hidden="true">＋</span>
              <CardFace def={def} level={0} size="lg" className="ritual-card ritual-card--material" />
            </>
          )}
        </div>
        {phase === 'ready' && <button type="button" className="btn btn-lg btn-block ritual-commit" onClick={onCommit}><Icon name="zap" size={20} /> Ép thẻ {plusLevel(level)} → {plusLevel(quote.nextLevel!)}</button>}
        {phase === 'merging' && <p className="ritual-status" role="status"><span className="spinner" aria-hidden="true" /> Đang cộng hưởng…</p>}
      </section>
    </Page>
  );
}

/** What this card looks like at every level and how far a miss can throw it. No odds. */
function Ladder({ def, catalog, current }: { def: CardDef; catalog: Catalog; current: number }) {
  const kind = upgradeKind(def);
  return (
    <section className="card upgrade-table">
      <p className="cards-eyebrow">Thang cấp · {def.name}</p>
      <h2>{levelPerk(def)}</h2>
      <table>
        <thead><tr><th scope="col">Cấp</th><th scope="col">{kind === 'stats' ? 'Công/Máu' : kind === 'numbers' ? 'Hiệu ứng' : 'Mana'}</th><th scope="col">Ép lên cấp kế mà hụt</th></tr></thead>
        <tbody>
          {Array.from({ length: catalog.rules.maxLevel + 1 }, (_, level) => {
            const step = catalog.upgradeSteps[level];
            return (
              <tr key={level} className={level === current ? 'is-current' : level < current ? 'is-done' : ''} aria-current={level === current ? 'step' : undefined}>
                <td><strong>{plusLevel(level)}</strong></td>
                <td>{levelSummary(def, level)}</td>
                <td className={step && step.failFloor < level ? 'text-warning' : ''}>{step ? missShort(level, step) : 'Tối đa'}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-sm text-muted">Mỗi lần ép dùng đúng 1 thẻ +0 cùng tên, không tốn Ember. Lá càng hiếm, mỗi cấp càng mạnh thêm.</p>
    </section>
  );
}
