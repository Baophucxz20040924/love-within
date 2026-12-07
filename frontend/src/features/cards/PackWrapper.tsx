import type { CSSProperties } from 'react';
import type { PackDef } from './types';

export const GOLDEN_PACK_ID = 'golden-legendary';

/** Display-only fallback for older cached catalogs that do not include randomPack metadata. */
export const GOLDEN_PACK: PackDef = {
  id: GOLDEN_PACK_ID,
  name: 'Pack Hoàng Kim Huyền Thoại',
  tagline: 'Năm lá đặc biệt với ba lá Huyền thoại chắc chắn, chỉ nhận được từ vòng quay.',
  colors: ['#8a5a00', '#f6c453'],
  art: 'sparkles',
  price: 0,
  price10: 0,
  theme: null,
  cardTypes: null,
  slots: [
    { epic: 700, legendary: 300 },
    { epic: 700, legendary: 300 },
    { legendary: 1000 },
    { legendary: 1000 },
    { legendary: 1000 },
  ],
  legendaryPity: 1,
  set: '',
  poolSize: 0,
  randomOnly: true,
};

export function displayPack(packs: PackDef[], id: string, randomPack?: PackDef) {
  return packs.find(item => item.id === id) ?? (randomPack?.id === id ? randomPack : id === GOLDEN_PACK_ID ? GOLDEN_PACK : undefined);
}

/** A sealed pack wrapper used by inventory, shop, preview and the spin result. */
export function PackWrapper({ pack, count, size = 'md' }: { pack: PackDef; count?: number; size?: 'sm' | 'md' }) {
  return (
    <span className={`pack-wrapper pack-wrapper--${size}${pack.id === GOLDEN_PACK_ID ? ' pack-wrapper--golden' : ''}`} style={{ '--pack-a': pack.colors[0], '--pack-b': pack.colors[1], '--pack-icon': `url(/card-art/${pack.art}.svg)` } as CSSProperties} aria-hidden="true">
      <i className="pack-wrapper__icon" />
      <b className="pack-wrapper__name">{pack.name.replace(/^Pack /, '')}</b>
      {count !== undefined && count > 0 && <em className="pack-wrapper__count">×{count}</em>}
    </span>
  );
}
