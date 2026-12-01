import { Link } from 'react-router-dom';
import { BottomSheet } from '../../components/BottomSheet';
import { Icon } from '../../components/Icon';
import { CardFace } from './CardFace';
import { KEYWORD_HELP, KEYWORD_LABEL, RARITY_LABEL, RULE_TERMS, THEME_LABEL, bestLevel, canMerge, cardCost, cardText, decksUsing, defaultMainLevel, levelGroups, levelLabel, levelPerk, plusLevel, upgradeQuote, visibleKeywords } from './presentation';
import type { CardDef, Catalog, PlayerView } from './types';

interface Props {
  def: CardDef | null;
  state: PlayerView;
  catalog: Catalog;
  onClose: () => void;
  /** Deck builder passes this to offer "add to deck" from the sheet. */
  footerAction?: { label: string; onClick: () => void; disabled?: boolean };
}

/**
 * Card details: rules text, keywords, the copies you own by level and what a level gives. Merging happens only on the
 * bench (/friends/cards/upgrade); the sheet links there with the right copy preselected so there is one place to learn it.
 */
export function CardDetailSheet({ def, state, catalog, onClose, footerAction }: Props) {
  if (!def) return <BottomSheet open={false} title="" onClose={onClose} />;
  const entry = state.collection[def.id];
  const best = bestLevel(entry);
  const groups = levelGroups(entry);
  const inDecks = decksUsing(state.decks, def.id);
  const ready = canMerge(catalog, def, entry, state.ember);
  const main = defaultMainLevel(catalog, def, entry);
  const quote = upgradeQuote(catalog, def, entry, main, state.ember);
  const cost = cardCost(def, best);
  const title = `${def.name}${best ? ` ${levelLabel(best)}` : ''}`;
  return (
    <BottomSheet open title={title} onClose={onClose}>
      <div className="card-detail">
        <div className="card-detail__hero">
          <CardFace def={def} level={best} size="lg" />
          <div className="card-detail__meta">
            <span className="card-detail__chips"><span className={`chip cards-rarity cards-rarity--${def.rarity}`}>{RARITY_LABEL[def.rarity]}</span><span className={`chip cards-theme cards-theme--${def.theme}`}>{THEME_LABEL[def.theme]}</span></span>
            <p className="text-sm">{def.type === 'minion' ? 'Sinh vật' : def.type === 'trap' ? 'Bẫy (úp sấp, kích hoạt trong lượt địch)' : 'Phép'} · {cost < def.cost ? <><s>{def.cost}</s> {cost}</> : def.cost} mana</p>
            {def.type === 'trap' && def.trigger && <p className="text-sm text-muted">{catalog.trapTriggers[def.trigger]?.label}</p>}
            <p className="text-sm text-muted">{entry?.copies ? `Bạn có ${entry.copies} thẻ${inDecks ? ` · có trong ${inDecks} bộ bài` : ''} · trong bộ đấu ở ${plusLevel(best)}` : 'Chưa sở hữu'}</p>
          </div>
        </div>
        <p className="card-detail__text">{cardText(def)}</p>
        {(visibleKeywords(def.keywords).length || def.type === 'trap' || RULE_TERMS.some(t => t.match.test(cardText(def)))) ? <ul className="card-detail__keywords">
          {visibleKeywords(def.keywords).map(k => <li key={k}><strong>{KEYWORD_LABEL[k]}</strong><span>{KEYWORD_HELP[k]}</span></li>)}
          {RULE_TERMS.filter(t => t.match.test(cardText(def))).map(t => <li key={t.label}><strong>{t.label}</strong><span>{t.help}</span></li>)}
          {def.type === 'trap' && def.trigger && catalog.trapTriggers[def.trigger] && <li><strong>{catalog.trapTriggers[def.trigger].label}</strong><span>{catalog.trapTriggers[def.trigger].help}</span></li>}
        </ul> : null}

        <section className="card-upgrade" aria-labelledby="card-upgrade-title">
          <h3 id="card-upgrade-title">Ép thẻ</h3>
          {groups.length > 0 && (
            <ul className="card-upgrade__copies" aria-label="Thẻ bạn có theo cấp">
              {groups.map(g => <li key={g.level} className={g.level > 0 ? 'is-up' : ''}><strong>{plusLevel(g.level)}</strong> ×{g.count}</li>)}
            </ul>
          )}
          <p className="text-sm"><strong>{levelPerk(def)}</strong> (lá {RARITY_LABEL[def.rarity].toLowerCase()}).</p>
          <p className="text-sm text-muted">Ghép thẻ chính với 1 thẻ +0 cùng tên để lên 1 cấp (tối đa +{catalog.rules.maxLevel}). Hụt thì mất thẻ +0 và thẻ chính có thể rớt cấp.</p>
          {entry?.copies ? (
            <Link to={`/friends/cards/upgrade?card=${def.id}&level=${main}`} className={`btn btn-block ${ready ? 'btn-primary' : 'btn-secondary'}`} onClick={onClose}>
              <Icon name="zap" size={18} /> {ready ? `Ép thẻ ${plusLevel(main)} → ${plusLevel(main + 1)}` : 'Mở bàn ghép thẻ'}
            </Link>
          ) : null}
          {entry?.copies && !ready && quote.reason ? <p className="text-sm text-muted">{quote.reason}</p> : null}
        </section>
        {footerAction && <button type="button" className="btn btn-secondary btn-block" disabled={footerAction.disabled} onClick={footerAction.onClick}>{footerAction.label}</button>}
      </div>
    </BottomSheet>
  );
}
