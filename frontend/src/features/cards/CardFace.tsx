import type { CSSProperties, MouseEvent } from 'react';
import { CardArt } from './CardArt';
import { KEYWORD_LABEL, MAX_LEVEL, RARITY_LABEL, THEME_LABEL, cardCost, cardText, levelLabel, scaledStats, spellBonus, upgradeKind, visibleKeywords } from './presentation';
import type { CardDef } from './types';

interface Props {
  def: CardDef;
  level?: number;
  size?: 'sm' | 'md' | 'lg';
  copies?: number;
  /** Shown as a small fraction, e.g. 1/2 in the deck builder. */
  inDeck?: { count: number; max: number };
  dim?: boolean;
  selected?: boolean;
  /** Quiet ring (deck builder): the card is in the deck. No lift, unlike `selected`. */
  marked?: boolean;
  highlight?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

/** The one visual for a card everywhere: themed artwork, frame colour = rarity, badges for level and copies. */
export function CardFace({ def, level = 0, size = 'sm', copies, inDeck, dim, selected, marked, highlight, onClick, ariaLabel, className = '', style }: Props) {
  const stats = def.type === 'minion' ? scaledStats(def, level) : null;
  const bonus = upgradeKind(def) === 'numbers' ? spellBonus(level, def.rarity) : 0;
  const cost = cardCost(def, level);
  const classes = ['cardface', `cardface--${size}`, `cardface--${def.rarity}`, `cardface--theme-${def.theme}`, `cardface--type-${def.type}`, dim ? 'is-dim' : '', selected ? 'is-selected' : '', marked ? 'is-marked' : '', highlight ? 'is-highlight' : '', level >= MAX_LEVEL ? 'is-awakened' : '', className].filter(Boolean).join(' ');
  const label = ariaLabel ?? `${def.name}${level ? ` ${levelLabel(level)}` : ''}, ${RARITY_LABEL[def.rarity]}, ${THEME_LABEL[def.theme]}, ${cost} mana${stats ? `, ${stats.attack} công ${stats.health} máu` : ', phép'}`;
  const body = <>
    <span className={`cardface__cost${cost < def.cost ? ' is-cheaper' : ''}`} aria-hidden="true">{cost}</span>
    {level > 0 && <span className="cardface__level" aria-hidden="true">{levelLabel(level)}</span>}
    {copies !== undefined && copies > 0 && <span className="cardface__copies" aria-hidden="true">×{copies}</span>}
    {inDeck && inDeck.count > 0 && <span className="cardface__indeck" aria-hidden="true">{inDeck.count}/{inDeck.max}</span>}
    <CardArt def={def} size={size === 'lg' ? 'lg' : size === 'md' ? 'md' : 'sm'} className="cardface__art" />
    <span className="cardface__name">{def.name}</span>
    {size !== 'sm' && <span className="cardface__text">{cardText(def)}{bonus > 0 ? ` (+${bonus} vào các số)` : ''}</span>}
    {size === 'sm' && visibleKeywords(def.keywords).length ? <span className="cardface__kw">{visibleKeywords(def.keywords).map(k => KEYWORD_LABEL[k]).join(' · ')}</span> : null}
    {stats ? <span className="cardface__stats" aria-hidden="true"><b className="cardface__atk">{stats.attack}</b><b className="cardface__hp">{stats.health}</b></span>
      : <span className={`cardface__spell${def.type === 'trap' ? ' cardface__spell--trap' : ''}`} aria-hidden="true">{def.type === 'trap' ? 'Bẫy' : 'Phép'}</span>}
  </>;
  if (onClick) return <button type="button" className={classes} style={style} onClick={onClick} aria-label={label} aria-pressed={selected}>{body}</button>;
  return <div className={classes} style={style} role="img" aria-label={label}>{body}</div>;
}
