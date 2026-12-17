import { memo } from 'react';

/**
 * Sương Đen artwork, drawn for Ember Duel: silver relics of a drowned temple for the high symbols, pointed mist
 * crystals for the low ones, the Mắt Sương (scatter) and the Cầu Sương (multiplier orb, one body per value tier),
 * plus Bà Chúa Sương who floats beside the grid. Palette: violet, deep blue, silver. One inline sprite; the grid
 * shows rasterised copies (mistSprites.ts), so the drawings stay simple: a few gradients, no filters.
 */

export const MIST_SYMBOL_KEYS = ['crown', 'hourglass', 'ring', 'chalice', 'ruby', 'amethyst', 'topaz', 'emerald', 'sapphire', 'eye', 'orb'] as const;
export type MistSymbolKey = typeof MIST_SYMBOL_KEYS[number];

export const MIST_SYMBOL_NAMES: Record<MistSymbolKey, string> = {
  crown: 'Vương miện Sương', hourglass: 'Đồng hồ cát Đêm', ring: 'Nhẫn Ấn Tím', chalice: 'Chén Sương',
  ruby: 'Hồng ngọc Sương', amethyst: 'Thạch anh tím', topaz: 'Hoàng ngọc', emerald: 'Lục bảo', sapphire: 'Lam ngọc',
  eye: 'Mắt Sương', orb: 'Cầu Sương',
};

/** Orb value tiers: colour of the body, as in plan/EMBER_GATES.md §3.1. */
export type OrbTier = 'green' | 'blue' | 'violet' | 'red' | 'gold';
export const ORB_TIERS: readonly OrbTier[] = ['green', 'blue', 'violet', 'red', 'gold'];
export function orbTier(value: number): OrbTier {
  if (value <= 5) return 'green';
  if (value <= 12) return 'blue';
  if (value <= 25) return 'violet';
  if (value <= 100) return 'red';
  return 'gold';
}
const ORB_COLORS: Record<OrbTier, { light: string; mid: string; dark: string }> = {
  green: { light: '#b9ffd8', mid: '#39d98a', dark: '#0d6b45' },
  blue: { light: '#bfe9ff', mid: '#3fa9f5', dark: '#0f4a8a' },
  violet: { light: '#ead9ff', mid: '#a66bff', dark: '#4a1f8f' },
  red: { light: '#ffd0d6', mid: '#ff4d6d', dark: '#8a0f2c' },
  gold: { light: '#fff3c4', mid: '#ffc857', dark: '#8a5a0f' },
};

export const mistSymbolKey = (id: number): MistSymbolKey => MIST_SYMBOL_KEYS[id] ?? 'sapphire';
export const mistSymbolHref = (id: number): string => `#mist-sym-${mistSymbolKey(id)}`;
export const orbHref = (tier: OrbTier): string => `#mist-orb-${tier}`;

/** Silver relic on a dark violet medallion. */
function Relic({ id, children }: { id: string; children: React.ReactNode }) {
  return <symbol id={`mist-sym-${id}`} viewBox="0 0 100 100">
    <circle cx="50" cy="50" r="49" fill="url(#m-medal-glow)" />
    <circle cx="50" cy="53" r="43" fill="#03040c" opacity=".55" />
    <circle cx="50" cy="50" r="43" fill="url(#m-medal)" stroke="url(#m-silver)" strokeWidth="3.5" />
    <circle cx="50" cy="50" r="37" fill="none" stroke="#c9a6ff" strokeOpacity=".45" strokeWidth="1.2" />
    <g transform="translate(50 50) scale(1.28) translate(-50 -50)">{children}</g>
  </symbol>;
}

/** Pointed crystal cluster: one tall shard, two leaning shards, with a soft glow of its own colour. */
function Crystal({ id, light, mid, dark }: { id: string; light: string; mid: string; dark: string }) {
  return <symbol id={`mist-sym-${id}`} viewBox="0 0 100 100">
    <defs>
      <linearGradient id={`m-${id}-body`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={light} /><stop offset=".55" stopColor={mid} /><stop offset="1" stopColor={dark} /></linearGradient>
      <linearGradient id={`m-${id}-side`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor={dark} /><stop offset="1" stopColor={mid} /></linearGradient>
      <radialGradient id={`m-${id}-glow`} cx=".5" cy=".6" r=".5"><stop offset="0" stopColor={mid} stopOpacity=".5" /><stop offset="1" stopColor={mid} stopOpacity="0" /></radialGradient>
    </defs>
    <circle cx="50" cy="56" r="44" fill={`url(#m-${id}-glow)`} />
    <path d="M30 86 L22 60 L34 44 L42 62 Z" fill={`url(#m-${id}-side)`} stroke={dark} strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M70 86 L78 62 L66 46 L58 64 Z" fill={`url(#m-${id}-side)`} stroke={dark} strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M50 10 L66 48 L60 86 L40 86 L34 48 Z" fill="#03040c" opacity=".45" transform="translate(2 3)" />
    <path d="M50 10 L66 48 L60 86 L40 86 L34 48 Z" fill={`url(#m-${id}-body)`} stroke={dark} strokeWidth="2" strokeLinejoin="round" />
    <path d="M50 10 L58 48 L54 86 L46 86 L42 48 Z" fill={light} opacity=".35" />
    <path d="M44 22 L50 14 L54 24" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M28 82 H72" stroke="#8d7bff" strokeOpacity=".35" strokeWidth="2" strokeLinecap="round" />
  </symbol>;
}

function Orb({ tier }: { tier: OrbTier }) {
  const c = ORB_COLORS[tier];
  return <symbol id={`mist-orb-${tier}`} viewBox="0 0 100 100">
    <defs>
      <radialGradient id={`m-orb-${tier}-body`} cx=".38" cy=".32" r=".7"><stop offset="0" stopColor={c.light} /><stop offset=".45" stopColor={c.mid} /><stop offset="1" stopColor={c.dark} /></radialGradient>
      <radialGradient id={`m-orb-${tier}-glow`} cx=".5" cy=".5" r=".5"><stop offset=".55" stopColor={c.mid} stopOpacity=".55" /><stop offset="1" stopColor={c.mid} stopOpacity="0" /></radialGradient>
    </defs>
    <circle cx="50" cy="50" r="48" fill={`url(#m-orb-${tier}-glow)`} />
    <circle cx="50" cy="53" r="33" fill="#03040c" opacity=".5" />
    <circle cx="50" cy="50" r="33" fill={`url(#m-orb-${tier}-body)`} stroke={c.dark} strokeWidth="2" />
    <path d="M24 56 C34 46 48 64 60 52 C68 44 74 50 76 58" fill="none" stroke="#fff" strokeOpacity=".28" strokeWidth="3" strokeLinecap="round" />
    <path d="M28 40 C36 32 48 30 58 36" fill="none" stroke="#fff" strokeOpacity=".22" strokeWidth="2.4" strokeLinecap="round" />
    <ellipse cx="38" cy="34" rx="9" ry="6" fill="#fff" opacity=".75" transform="rotate(-25 38 34)" />
    <circle cx="50" cy="50" r="38" fill="none" stroke={c.light} strokeOpacity=".5" strokeWidth="1.5" />
  </symbol>;
}

export const MistSymbolSprite = memo(function MistSymbolSprite() {
  return <svg className="mist-sprite" aria-hidden="true" focusable="false" width="0" height="0" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
    <defs>
      <linearGradient id="m-medal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#4a3f8a" /><stop offset=".55" stopColor="#241b4d" /><stop offset="1" stopColor="#120f2a" /></linearGradient>`n      <radialGradient id="m-medal-glow" cx=".5" cy=".5" r=".5"><stop offset=".7" stopColor="#8d7bff" stopOpacity=".35" /><stop offset="1" stopColor="#8d7bff" stopOpacity="0" /></radialGradient>
      <linearGradient id="m-silver" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f4f1ff" /><stop offset=".35" stopColor="#a9a6c9" /><stop offset=".6" stopColor="#e8e6ff" /><stop offset="1" stopColor="#6d6a8f" /></linearGradient>
      <linearGradient id="m-silver-dark" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9c6e6" /><stop offset="1" stopColor="#55527a" /></linearGradient>
      <linearGradient id="m-violet" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#c9a6ff" /><stop offset="1" stopColor="#5b2bb5" /></linearGradient>
      <radialGradient id="m-mist-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#c9a6ff" stopOpacity=".55" /><stop offset=".6" stopColor="#7b4dff" stopOpacity=".3" /><stop offset="1" stopColor="#7b4dff" stopOpacity="0" /></radialGradient>
      <radialGradient id="m-iris" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#f3e9ff" /><stop offset=".3" stopColor="#b47cff" /><stop offset=".75" stopColor="#4a1f8f" /><stop offset="1" stopColor="#1a0b3a" /></radialGradient>
      <linearGradient id="m-robe" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3b2a7a" /><stop offset="1" stopColor="#0c0a24" stopOpacity=".95" /></linearGradient>
      <linearGradient id="m-skin" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#efe9ff" /><stop offset="1" stopColor="#b9afe0" /></linearGradient>
    </defs>

    <Relic id="crown">
      <path d="M26 66 L22 34 L36 48 L50 26 L64 48 L78 34 L74 66 Z" fill="#03040c" opacity=".5" transform="translate(1 3)" />
      <path d="M26 66 L22 34 L36 48 L50 26 L64 48 L78 34 L74 66 Z" fill="url(#m-silver)" stroke="#55527a" strokeWidth="2" strokeLinejoin="round" />
      <rect x="25" y="62" width="50" height="10" rx="2" fill="url(#m-silver-dark)" stroke="#55527a" strokeWidth="1.5" />
      <circle cx="50" cy="40" r="4.5" fill="url(#m-violet)" /><circle cx="36" cy="56" r="3" fill="url(#m-violet)" /><circle cx="64" cy="56" r="3" fill="url(#m-violet)" />
      <circle cx="22" cy="34" r="3" fill="#f4f1ff" /><circle cx="50" cy="26" r="3.2" fill="#f4f1ff" /><circle cx="78" cy="34" r="3" fill="#f4f1ff" />
    </Relic>

    <Relic id="hourglass">
      <rect x="30" y="20" width="40" height="6" rx="2" fill="url(#m-silver)" /><rect x="30" y="74" width="40" height="6" rx="2" fill="url(#m-silver)" />
      <path d="M34 26 H66 L52 50 L66 74 H34 L48 50 Z" fill="#0c0a24" fillOpacity=".8" stroke="url(#m-silver-dark)" strokeWidth="2" strokeLinejoin="round" />
      <path d="M38 30 H62 L50 48 Z" fill="url(#m-violet)" opacity=".85" />
      <path d="M40 72 H60 L58 62 L50 54 L42 62 Z" fill="url(#m-violet)" />
      <path d="M50 48 V58" stroke="#c9a6ff" strokeWidth="1.5" strokeDasharray="1.5 2" />
      <path d="M32 24 V76 M68 24 V76" stroke="url(#m-silver)" strokeWidth="2.5" strokeLinecap="round" />
    </Relic>

    <Relic id="ring">
      <circle cx="50" cy="56" r="22" fill="none" stroke="#03040c" strokeOpacity=".5" strokeWidth="9" transform="translate(1 3)" />
      <circle cx="50" cy="56" r="22" fill="none" stroke="url(#m-silver)" strokeWidth="9" />
      <circle cx="50" cy="56" r="22" fill="none" stroke="#55527a" strokeOpacity=".6" strokeWidth="1" />
      <path d="M38 30 L50 20 L62 30 L58 40 L42 40 Z" fill="url(#m-silver-dark)" stroke="#55527a" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M42 30 L50 24 L58 30 L55 37 L45 37 Z" fill="url(#m-violet)" />
      <path d="M45 27 L50 24.5 L55 27" fill="none" stroke="#fff" strokeOpacity=".9" strokeWidth="1.5" strokeLinecap="round" />
    </Relic>

    <Relic id="chalice">
      <path d="M30 26 H70 C70 46 62 56 54 58 V68 H46 V58 C38 56 30 46 30 26 Z" fill="#03040c" opacity=".5" transform="translate(1 3)" />
      <path d="M30 26 H70 C70 46 62 56 54 58 V68 H46 V58 C38 56 30 46 30 26 Z" fill="url(#m-silver)" stroke="#55527a" strokeWidth="2" strokeLinejoin="round" />
      <ellipse cx="50" cy="26" rx="20" ry="4.5" fill="#1a0b3a" stroke="url(#m-silver-dark)" strokeWidth="1.5" />
      <ellipse cx="50" cy="26" rx="16" ry="3" fill="url(#m-mist-glow)" />
      <path d="M36 18 C42 12 58 12 64 18" fill="none" stroke="#c9a6ff" strokeOpacity=".7" strokeWidth="2" strokeLinecap="round" />
      <rect x="36" y="68" width="28" height="8" rx="2" fill="url(#m-silver-dark)" stroke="#55527a" strokeWidth="1.5" />
      <circle cx="50" cy="44" r="3" fill="url(#m-violet)" />
    </Relic>

    <Crystal id="ruby" light="#ffd0d6" mid="#ff4d6d" dark="#8a0f2c" />
    <Crystal id="amethyst" light="#ead9ff" mid="#b36bff" dark="#4a1f8f" />
    <Crystal id="topaz" light="#fff3c4" mid="#ffc857" dark="#8a5a0f" />
    <Crystal id="emerald" light="#c8ffe0" mid="#4ade80" dark="#0d6b45" />
    <Crystal id="sapphire" light="#d2f3ff" mid="#4cc9f0" dark="#0f4a8a" />

    <symbol id="mist-sym-eye" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="48" fill="url(#m-mist-glow)" />
      <path d="M10 50 C26 26 74 26 90 50 C74 74 26 74 10 50 Z" fill="#03040c" opacity=".6" transform="translate(1 3)" />
      <path d="M10 50 C26 26 74 26 90 50 C74 74 26 74 10 50 Z" fill="#efe9ff" stroke="url(#m-silver)" strokeWidth="3" strokeLinejoin="round" />
      <circle cx="50" cy="50" r="17" fill="url(#m-iris)" stroke="#1a0b3a" strokeWidth="1.5" />
      <circle cx="50" cy="50" r="7" fill="#05030f" />
      <circle cx="44" cy="44" r="3.5" fill="#fff" opacity=".9" />
      <path d="M18 48 C30 40 42 36 50 36 C58 36 70 40 82 48" fill="none" stroke="#7b4dff" strokeOpacity=".5" strokeWidth="1.5" />
      <path d="M22 30 L26 36 M78 30 L74 36 M50 22 V28" stroke="#c9a6ff" strokeWidth="2" strokeLinecap="round" />
    </symbol>

    {ORB_TIERS.map(tier => <Orb key={tier} tier={tier} />)}

    {/* Bà Chúa Sương: hooded figure floating in her own mist, right hand ready to cast. */}
    <symbol id="mist-queen" viewBox="0 0 120 200">
      <ellipse cx="60" cy="178" rx="44" ry="14" fill="url(#m-mist-glow)" />
      <path d="M60 46 C32 56 24 110 22 170 C40 184 80 184 98 170 C96 110 88 56 60 46 Z" fill="#03040c" opacity=".5" transform="translate(2 4)" />
      <path d="M60 46 C32 56 24 110 22 170 C40 184 80 184 98 170 C96 110 88 56 60 46 Z" fill="url(#m-robe)" stroke="#6d5bd1" strokeOpacity=".6" strokeWidth="1.5" />
      <path d="M34 96 C44 120 46 140 44 166 M86 96 C76 120 74 140 76 166" fill="none" stroke="#c9a6ff" strokeOpacity=".25" strokeWidth="1.5" />
      <path d="M60 14 C44 14 36 30 38 48 C44 58 76 58 82 48 C84 30 76 14 60 14 Z" fill="#1a1140" stroke="#6d5bd1" strokeWidth="1.5" />
      <path d="M46 44 C50 34 70 34 74 44 C70 50 50 50 46 44 Z" fill="url(#m-skin)" />
      <path d="M52 42 L56 40 M64 40 L68 42" stroke="#4a1f8f" strokeWidth="1.5" strokeLinecap="round" />
      <path d="M50 46 C54 52 66 52 70 46" fill="none" stroke="#c9a6ff" strokeOpacity=".6" strokeWidth="1" />
      <path d="M38 24 L60 6 L82 24" fill="none" stroke="url(#m-silver)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="60" cy="8" r="3.5" fill="#c9a6ff" />
      {/* Right arm, raised when casting (the arm group is rotated by CSS on the host). */}
      <g className="mist-queen__arm">
        <path d="M84 80 C98 70 108 62 112 50" fill="none" stroke="url(#m-robe)" strokeWidth="12" strokeLinecap="round" />
        <circle cx="112" cy="48" r="6" fill="url(#m-skin)" />
        <circle cx="112" cy="48" r="11" fill="url(#m-mist-glow)" />
      </g>
      <path d="M36 80 C26 90 22 104 24 118" fill="none" stroke="url(#m-robe)" strokeWidth="12" strokeLinecap="round" />
      <path d="M44 70 C52 78 68 78 76 70" fill="none" stroke="url(#m-silver)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="60" cy="76" r="4" fill="url(#m-violet)" />
    </symbol>
  </svg>;
});
