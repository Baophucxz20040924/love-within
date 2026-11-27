import type { CSSProperties } from 'react';
import type { CardDef, Theme } from './types';

/**
 * Card artwork: a themed, procedurally shaded backdrop plus a game-icons.net silhouette (CC BY 3.0) tinted via CSS mask.
 * One small SVG per icon lives in /card-art and is fetched lazily by the browser; nothing is bundled.
 */
export function CardArt({ def, size = 'md', className = '' }: { def: Pick<CardDef, 'art' | 'theme' | 'type' | 'rarity'>; size?: 'xs' | 'sm' | 'md' | 'lg'; className?: string }) {
  const style = { '--card-icon': `url(/card-art/${def.art}.svg)` } as CSSProperties;
  return (
    <span className={`card-art card-art--${def.theme} card-art--${size} card-art--${def.type}${def.rarity === 'legendary' ? ' card-art--legendary' : ''} ${className}`.trim()} style={style} aria-hidden="true">
      <i className="card-art__shadow" />
      <i className="card-art__glyph" />
    </span>
  );
}
export const THEME_ACCENT: Record<Theme, string> = { harbor: '#9be7ff', alley: '#d3b8ff', lantern: '#ffe7a8', ember: '#ffcf8a', mist: '#dff5ff' };
