import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { cardsApi } from './api';
import { CardFace } from './CardFace';
import { EmberPill } from './CardsHubPage';
import { RARITY_ORDER, defaultMainLevel, levelGroups, levelPerk, levelSummary, missShort, plusLevel, upgradeKind, upgradeQuote } from './presentation';
import type { CardDef, Catalog, PlayerView, UpgradeResult } from './types';
import { useCardOps, useCardState, useCatalog } from './useCardGame';
import './cards.css';

const MERGE_MS = 1100;
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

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
interface BenchProps { p: PlayerView; catalog: Catalog; picked: { cardId: string; level: number } | null; onPick: (cardId: string, level: number) => void }

function Bench({ p, catalog, picked, onPick }: BenchProps) {
  const { run } = useCardOps();
  const [merging, setMerging] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [history, setHistory] = useState<Outcome[]>([]);
  const [onlyReady, setOnlyReady] = useState(true);

  // Every (card, level) stack you own is one tile: "Người gác đền +1" and "Người gác đền +0 ×2" are different cards.
  const tiles: Tile[] = catalog.cards
    .filter(c => !c.token && (p.collection[c.id]?.copies ?? 0) > 0)
    .flatMap(def => levelGroups(p.collection[def.id]).map(g => ({ def, level: g.level, count: g.count, ready: upgradeQuote(catalog, def, p.collection[def.id], g.level, p.ember).reason === null })))
    .sort((a, b) => Number(b.ready) - Number(a.ready) || b.level - a.level || RARITY_ORDER.indexOf(b.def.rarity) - RARITY_ORDER.indexOf(a.def.rarity) || a.def.cost - b.def.cost || a.def.name.localeCompare(b.def.name, 'vi'));
  const readyCount = tiles.filter(t => t.ready).length;
  const list = onlyReady && readyCount > 0 ? tiles.filter(t => t.ready) : tiles;

  // Main card: the copy in the URL while you still own it, else the best copy of that card, else the first tile.
  const pickedDef = picked ? catalog.cards.find(c => c.id === picked.cardId && !c.token) : undefined;
  const pickedEntry = pickedDef ? p.collection[pickedDef.id] : undefined;
  const main = pickedDef && pickedEntry?.copies
    ? { def: pickedDef, level: (pickedEntry.byLevel[picked!.level] ?? 0) > 0 ? picked!.level : defaultMainLevel(catalog, pickedDef, pickedEntry) }
    : tiles[0] ? { def: tiles[0].def, level: tiles[0].level } : null;
  const quote = main ? upgradeQuote(catalog, main.def, p.collection[main.def.id], main.level, p.ember) : null;
  const risky = Boolean(main && quote && quote.nextLevel !== null && quote.failFloor < main.level);

  async function merge() {
    if (!main || !quote || quote.reason !== null || merging) return;
    const target = main;
    onPick(target.def.id, target.level);
    setMerging(true);
    try {
      const [res] = await Promise.all([run(op => cardsApi.upgrade(op, target.def.id, target.level)), delay(MERGE_MS)]);
      if (res) {
        const done = { def: target.def, result: res.result };
        setOutcome(done);
        setHistory(h => [done, ...h].slice(0, 6));
        onPick(target.def.id, res.result.level); // follow the main card to wherever it landed
      }
    } catch { /* toasted by the hook */ }
    finally { setMerging(false); }
  }

  return (
    <Page title="Ép thẻ" subtitle={`Ghép 2 thẻ cùng tên để lên cấp · tối đa +${catalog.rules.maxLevel}`} back="/friends/cards" bell={false} className="cards-page" actions={<EmberPill ember={p.ember} />}>
      {!main || !quote ? (
        <section className="card"><p className="text-sm text-muted">Bạn chưa có lá nào. <Link to="/friends/cards/packs">Mở pack</Link> để bắt đầu.</p></section>
      ) : (
        <section className={`card merge-bench${merging ? ' is-merging' : ''}`} aria-labelledby="merge-title" aria-busy={merging}>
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
              <button type="button" className={`btn btn-lg btn-block merge-go ${risky ? 'btn-danger' : 'btn-primary'}`} disabled={merging} onClick={merge}>
                {merging ? <><span className="spinner" aria-hidden="true" /> Đang ghép…</> : <><Icon name="zap" size={18} /> Ép thẻ {plusLevel(main.level)} → {plusLevel(quote.nextLevel)}</>}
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
        {readyCount === 0 && <p className="text-sm text-muted">Chưa có thẻ nào ghép được. Cần 2 thẻ cùng tên, trong đó có 1 thẻ +0 làm nguyên liệu. <Link to="/friends/cards/packs">Mở pack</Link> để có thêm.</p>}
        <ul className="cards-grid" aria-label="Thẻ của bạn theo cấp">
          {list.map(t => (
            <li key={`${t.def.id}:${t.level}`} className={t.ready ? 'is-ready' : ''}>
              <CardFace def={t.def} level={t.level} copies={t.count} size="sm" selected={main?.def.id === t.def.id && main.level === t.level} onClick={() => onPick(t.def.id, t.level)}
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

      {outcome && <MergeResult outcome={outcome} onClose={() => setOutcome(null)} />}
    </Page>
  );
}

/** The roll result in its own dialog, so the bench underneath can already show the next merge. */
function MergeResult({ outcome, onClose }: { outcome: Outcome; onClose: () => void }) {
  const { def, result } = outcome;
  const dropped = !result.success && result.dropped > 0;
  const tone = result.success ? 'is-success' : dropped ? 'is-drop' : 'is-fail';
  return (
    <div className="cards-overlay" role="dialog" aria-modal="true" aria-labelledby="merge-result-title" onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <div className={`cards-overlay__panel merge-result-panel ${tone}`}>
        <CardFace def={def} level={result.level} size="lg" className="merge-result-card" />
        <h2 id="merge-result-title">{result.success ? `Thành công! ${plusLevel(result.level)}` : dropped ? `Hụt! Rớt về ${plusLevel(result.level)}` : `Hụt · giữ ${plusLevel(result.level)}`}</h2>
        <p>{def.name} {plusLevel(result.fromLevel)} → {plusLevel(result.level)} · {levelSummary(def, result.level)}</p>
        <p className="text-sm text-muted">Đã dùng 1 thẻ +0 làm nguyên liệu. Bạn còn {result.copies} thẻ {def.name}.</p>
        <div className="btn-row cards-overlay__actions"><button type="button" className="btn btn-primary" autoFocus onClick={onClose}>Tiếp tục</button></div>
      </div>
    </div>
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
