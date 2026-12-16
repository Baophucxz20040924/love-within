import { memo } from 'react';

/**
 * Ember Slot artwork, second pass: poster-style badges in the manner of a bounty board, drawn for Ember Duel.
 * High symbols are faction plaques (forge, lantern, dock, alley), low symbols are gems set in bronze bezels, the
 * Wild is the Ấn Ember wax seal, the Scatter the Moon of Dark Within. One inline sprite; cells reference it with
 * <use>, so changing a symbol is one attribute write.
 */

export const SYMBOL_KEYS = ['fireBowl', 'lantern', 'anchor', 'rat', 'gemRed', 'gemOrange', 'gemPurple', 'gemBlue', 'wild', 'scatter'] as const;
export type SymbolKey = typeof SYMBOL_KEYS[number];

export const SYMBOL_NAMES: Record<SymbolKey, string> = {
  fireBowl: 'Lò rèn Than hồng', lantern: 'Đèn lồng Phố đêm', anchor: 'Bánh lái Bến tàu', rat: 'Chuột Hẻm tối',
  gemRed: 'Ngọc than đỏ', gemOrange: 'Ngọc than cam', gemPurple: 'Ngọc than tím', gemBlue: 'Ngọc than lam',
  wild: 'Ấn Ember', scatter: 'Trăng Dark Within',
};

export const symbolKey = (id: number): SymbolKey => SYMBOL_KEYS[id] ?? 'gemBlue';
export const symbolHref = (id: number): string => `#slot-sym-${symbolKey(id)}`;

/** Iron plaque with a bronze rim and a coloured banner band; the faction emblem sits on top. */
function Plaque({ id, band, children }: { id: string; band: string; children: React.ReactNode }) {
  return <symbol id={`slot-sym-${id}`} viewBox="0 0 100 100">
    <defs>
      <linearGradient id={`g-${id}-band`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={band} stopOpacity=".95" /><stop offset="1" stopColor={band} stopOpacity=".55" /></linearGradient>
    </defs>
    <path d="M14 8 H86 Q92 8 92 14 V84 Q92 92 84 92 H16 Q8 92 8 84 V14 Q8 8 14 8 Z" fill="#05060c" opacity=".6" transform="translate(2 4)" />
    <path d="M14 8 H86 Q92 8 92 14 V84 Q92 92 84 92 H16 Q8 92 8 84 V14 Q8 8 14 8 Z" fill="url(#g-iron)" stroke="url(#g-bronze-rim)" strokeWidth="3" />
    <path d="M16 12 H84 Q88 12 88 16 V82 Q88 88 82 88 H18 Q12 88 12 82 V16 Q12 12 16 12 Z" fill="none" stroke="#000" strokeOpacity=".45" strokeWidth="1.5" />
    <rect x="12" y="12" width="76" height="22" rx="4" fill={`url(#g-${id}-band)`} />
    <path d="M12 34 H88" stroke="#ffd27a" strokeOpacity=".5" strokeWidth="1" />
    <circle cx="16" cy="16" r="2.2" fill="url(#g-rivet)" /><circle cx="84" cy="16" r="2.2" fill="url(#g-rivet)" />
    <circle cx="16" cy="84" r="2.2" fill="url(#g-rivet)" /><circle cx="84" cy="84" r="2.2" fill="url(#g-rivet)" />
    {children}
  </symbol>;
}

/** Faceted gem in a bronze bezel. */
function Gem({ id, light, mid, dark, shape }: { id: string; light: string; mid: string; dark: string; shape: 'diamond' | 'hex' | 'round' | 'drop' }) {
  const path = shape === 'diamond' ? 'M50 22 L74 46 L50 80 L26 46 Z'
    : shape === 'hex' ? 'M50 22 L74 36 L74 64 L50 78 L26 64 L26 36 Z'
      : shape === 'round' ? 'M50 22 C66 22 78 34 78 50 C78 66 66 78 50 78 C34 78 22 66 22 50 C22 34 34 22 50 22 Z'
        : 'M50 20 C56 32 76 46 76 60 C76 74 64 82 50 82 C36 82 24 74 24 60 C24 46 44 32 50 20 Z';
  const table = shape === 'diamond' ? 'M50 36 L62 46 L50 64 L38 46 Z'
    : shape === 'hex' ? 'M50 36 L62 43 L62 57 L50 64 L38 57 L38 43 Z'
      : shape === 'round' ? 'M50 34 C59 34 66 41 66 50 C66 59 59 66 50 66 C41 66 34 59 34 50 C34 41 41 34 50 34 Z'
        : 'M50 36 C54 44 64 50 64 60 C64 68 58 72 50 72 C42 72 36 68 36 60 C36 50 46 44 50 36 Z';
  return <symbol id={`slot-sym-${id}`} viewBox="0 0 100 100">
    <defs>
      <linearGradient id={`g-${id}-body`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={light} /><stop offset=".5" stopColor={mid} /><stop offset="1" stopColor={dark} /></linearGradient>
      <linearGradient id={`g-${id}-table`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".9" /><stop offset=".5" stopColor={light} stopOpacity=".5" /><stop offset="1" stopColor={mid} stopOpacity=".3" /></linearGradient>
      <radialGradient id={`g-${id}-glow`} cx=".5" cy=".5" r=".5"><stop offset="0" stopColor={mid} stopOpacity=".55" /><stop offset="1" stopColor={mid} stopOpacity="0" /></radialGradient>
    </defs>
    <circle cx="50" cy="52" r="44" fill={`url(#g-${id}-glow)`} />
    <circle cx="50" cy="52" r="36" fill="#05060c" opacity=".55" transform="translate(2 3)" />
    <circle cx="50" cy="50" r="36" fill="url(#g-iron)" stroke="url(#g-bronze-rim)" strokeWidth="3" />
    <circle cx="50" cy="50" r="31" fill="none" stroke="#000" strokeOpacity=".5" strokeWidth="1.5" />
    <circle cx="50" cy="50" r="29" fill="none" stroke="#ffd27a" strokeOpacity=".35" strokeWidth="1" strokeDasharray="3 4" />
    <path d={path} fill="#000" opacity=".5" transform="translate(1.5 3)" />
    <path d={path} fill={`url(#g-${id}-body)`} stroke={dark} strokeWidth="2.5" strokeLinejoin="round" />
    <path d={table} fill={`url(#g-${id}-table)`} />
    <path d={shape === 'round' ? 'M34 38 C40 30 50 28 58 30' : 'M38 36 L50 26 L62 36'} fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2.5" strokeLinecap="round" />
  </symbol>;
}

export const SlotSymbolSprite = memo(function SlotSymbolSprite() {
  return <svg className="slot-sprite" aria-hidden="true" focusable="false" width="0" height="0" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
    <defs>
      <linearGradient id="g-iron" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3a4260" /><stop offset=".5" stopColor="#1b2138" /><stop offset="1" stopColor="#0d1120" /></linearGradient>
      <linearGradient id="g-bronze-rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffe3a1" /><stop offset=".3" stopColor="#c98a3a" /><stop offset=".6" stopColor="#7a4a16" /><stop offset="1" stopColor="#e2b065" /></linearGradient>
      <radialGradient id="g-rivet" cx=".35" cy=".35" r=".7"><stop offset="0" stopColor="#fff1c8" /><stop offset=".5" stopColor="#c98a3a" /><stop offset="1" stopColor="#4a2a0c" /></radialGradient>
      <linearGradient id="g-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff6d2" /><stop offset=".35" stopColor="#ffc24a" /><stop offset=".7" stopColor="#c47a12" /><stop offset="1" stopColor="#ffdf8a" /></linearGradient>
      <linearGradient id="g-flame" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ff3d12" /><stop offset=".4" stopColor="#ff8a2a" /><stop offset=".75" stopColor="#ffd45a" /><stop offset="1" stopColor="#fff7d6" /></linearGradient>
      <radialGradient id="g-ember-glow" cx=".5" cy=".55" r=".5"><stop offset="0" stopColor="#ffd27a" stopOpacity=".95" /><stop offset=".5" stopColor="#ff7a1a" stopOpacity=".5" /><stop offset="1" stopColor="#ff7a1a" stopOpacity="0" /></radialGradient>
      <linearGradient id="g-coal" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3a2420" /><stop offset="1" stopColor="#120a08" /></linearGradient>
      <linearGradient id="g-lantern" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#8f1407" /><stop offset=".4" stopColor="#ff5a24" /><stop offset=".6" stopColor="#ff9a4a" /><stop offset="1" stopColor="#8f1407" /></linearGradient>
      <linearGradient id="g-wood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#a86a3a" /><stop offset=".5" stopColor="#6b3d1c" /><stop offset="1" stopColor="#3b2010" /></linearGradient>
      <linearGradient id="g-steel" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#e6eeff" /><stop offset=".5" stopColor="#8294bb" /><stop offset="1" stopColor="#2b3a5c" /></linearGradient>
      <linearGradient id="g-fur" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#7d879f" /><stop offset=".6" stopColor="#3b4460" /><stop offset="1" stopColor="#171c2e" /></linearGradient>
      <linearGradient id="g-moon" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset=".5" stopColor="#d6ddff" /><stop offset="1" stopColor="#8f9dff" /></linearGradient>
      <radialGradient id="g-moon-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#b7a6ff" stopOpacity=".9" /><stop offset=".6" stopColor="#7c5cff" stopOpacity=".35" /><stop offset="1" stopColor="#7c5cff" stopOpacity="0" /></radialGradient>
      <radialGradient id="g-night" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#2a1f5a" /><stop offset="1" stopColor="#0b0a1e" /></radialGradient>
      <radialGradient id="g-wax" cx=".4" cy=".35" r=".7"><stop offset="0" stopColor="#ff8a5a" /><stop offset=".55" stopColor="#c8321a" /><stop offset="1" stopColor="#5a0f08" /></radialGradient>
      <radialGradient id="g-frame" cx=".5" cy=".5" r=".7"><stop offset=".55" stopColor="#ff7a1a" stopOpacity="0" /><stop offset=".8" stopColor="#ff7a1a" stopOpacity=".3" /><stop offset="1" stopColor="#ffd27a" stopOpacity=".8" /></radialGradient>
    </defs>

    {/* Lò rèn Than hồng: iron brazier on a tripod, coals and a tall flame. */}
    <Plaque id="fireBowl" band="#8a2a0a">
      <ellipse cx="50" cy="56" rx="26" ry="20" fill="url(#g-ember-glow)" />
      <path d="M50 26 C57 36 66 40 65 52 C64 60 58 63 55 68 C54 61 50 59 48 54 C43 59 38 62 39 52 C40 45 46 41 45 34 C49 38 51 31 50 26 Z" fill="url(#g-flame)" stroke="#6a1604" strokeWidth="2.2" strokeLinejoin="round" />
      <path d="M50 40 C53 46 58 48 57 55 C56 59 52 61 50 64 C48 61 44 59 43 55 C42 50 48 46 50 40 Z" fill="#fff6d0" opacity=".9" />
      <path d="M28 62 H72 L68 74 C66 80 34 80 32 74 Z" fill="url(#g-coal)" stroke="#000" strokeOpacity=".6" strokeWidth="2" strokeLinejoin="round" />
      <path d="M30 62 H70" stroke="url(#g-bronze-rim)" strokeWidth="3.5" strokeLinecap="round" />
      <circle cx="40" cy="67" r="2" fill="#ff9a4a" opacity=".9" /><circle cx="52" cy="70" r="1.8" fill="#ffd27a" opacity=".9" /><circle cx="60" cy="66" r="1.6" fill="#ff7a1a" opacity=".9" />
      <path d="M36 78 L30 88 M64 78 L70 88 M50 80 V88" stroke="#1b2138" strokeWidth="4" strokeLinecap="round" />
      <path d="M36 78 L30 88 M64 78 L70 88 M50 80 V88" stroke="url(#g-bronze-rim)" strokeWidth="2" strokeLinecap="round" />
    </Plaque>

    {/* Đèn lồng Phố đêm: ribbed red lantern, gold caps, tassel, warm inner glow. */}
    <Plaque id="lantern" band="#a8520c">
      <ellipse cx="50" cy="56" rx="24" ry="22" fill="url(#g-ember-glow)" opacity=".75" />
      <rect x="40" y="26" width="20" height="7" rx="2.5" fill="url(#g-gold)" stroke="#5a3a0a" strokeWidth="1.5" />
      <path d="M50 20 V26" stroke="#ffc24a" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M32 40 C32 30 68 30 68 40 L70 66 C70 76 30 76 30 66 Z" fill="url(#g-lantern)" stroke="#4a0a04" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M41 34 C39 48 39 60 41 73 M50 32 V75 M59 34 C61 48 61 60 59 73" fill="none" stroke="#4a0a04" strokeOpacity=".8" strokeWidth="1.8" />
      <ellipse cx="50" cy="54" rx="9" ry="14" fill="#ffe08a" opacity=".6" />
      <path d="M44 50 C47 46 53 46 56 50" fill="none" stroke="#ffd27a" strokeOpacity=".8" strokeWidth="1.5" strokeLinecap="round" />
      <rect x="39" y="73" width="22" height="7" rx="2.5" fill="url(#g-gold)" stroke="#5a3a0a" strokeWidth="1.5" />
      <path d="M50 80 V86 M46 86 L45 93 M50 86 V94 M54 86 L55 93" stroke="#ffc24a" strokeWidth="2" strokeLinecap="round" />
    </Plaque>

    {/* Bánh lái Bến tàu: ship's wheel with an anchor at its hub. */}
    <Plaque id="anchor" band="#1f4a7a">
      <circle cx="50" cy="56" r="24" fill="url(#g-wood)" stroke="#2a1608" strokeWidth="2.5" />
      <circle cx="50" cy="56" r="17" fill="url(#g-iron)" stroke="#2a1608" strokeWidth="2" />
      <g stroke="#2a1608" strokeWidth="5" strokeLinecap="round"><path d="M50 26 V34 M50 78 V86 M20 56 H28 M72 56 H80 M29 35 L35 41 M71 35 L65 41 M29 77 L35 71 M71 77 L65 71" /></g>
      <g stroke="url(#g-wood)" strokeWidth="3" strokeLinecap="round"><path d="M50 26 V34 M50 78 V86 M20 56 H28 M72 56 H80 M29 35 L35 41 M71 35 L65 41 M29 77 L35 71 M71 77 L65 71" /></g>
      <circle cx="50" cy="56" r="24" fill="none" stroke="#ffd27a" strokeOpacity=".5" strokeWidth="1" />
      <circle cx="50" cy="43" r="3" fill="none" stroke="url(#g-steel)" strokeWidth="2.5" />
      <path d="M50 46 V68" stroke="url(#g-steel)" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M42 51 H58" stroke="url(#g-steel)" strokeWidth="3" strokeLinecap="round" />
      <path d="M38 60 C40 68 45 71 50 71 C55 71 60 68 62 60 L58 62 C57 66 54 68 50 68 C46 68 43 66 42 62 Z" fill="url(#g-steel)" stroke="#1b2138" strokeWidth="1" />
    </Plaque>

    {/* Chuột Hẻm tối: masked rat with ember eyes and a dagger. */}
    <Plaque id="rat" band="#3e2a66">
      <ellipse cx="50" cy="62" rx="26" ry="16" fill="#000" opacity=".45" />
      <path d="M30 60 C30 44 44 36 56 38 C68 40 76 48 76 58 C76 68 68 74 58 74 C48 74 38 76 30 70 Z" fill="url(#g-fur)" stroke="#0b0f1d" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M58 42 C60 32 70 32 72 40 C73 46 66 48 62 46" fill="#3b4460" stroke="#0b0f1d" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M64 38 C66 35 69 35 70 38" fill="none" stroke="#ff9a4a" strokeOpacity=".8" strokeWidth="1.8" />
      <path d="M34 56 L60 50 L62 56 L36 62 Z" fill="#1a0f1f" stroke="#0b0f1d" strokeWidth="1.5" />
      <circle cx="42" cy="58" r="3.6" fill="#ffb347" /><circle cx="42" cy="58" r="1.7" fill="#fff4c2" /><circle cx="42" cy="58" r="6.5" fill="#ff7a1a" opacity=".25" />
      <circle cx="54" cy="55" r="3" fill="#ffb347" /><circle cx="54" cy="55" r="1.4" fill="#fff4c2" />
      <path d="M30 64 L22 60 M30 67 L21 68 M30 70 L23 75" stroke="#c7cfe8" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M76 58 C86 54 88 44 82 38" fill="none" stroke="#0b0f1d" strokeWidth="5" strokeLinecap="round" />
      <path d="M76 58 C86 54 88 44 82 38" fill="none" stroke="#7d879f" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M26 86 L44 68" stroke="#1b2138" strokeWidth="5" strokeLinecap="round" />
      <path d="M26 86 L44 68" stroke="url(#g-steel)" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M40 74 L46 80" stroke="url(#g-gold)" strokeWidth="3" strokeLinecap="round" />
    </Plaque>

    <Gem id="gemRed" shape="diamond" light="#ffc1c7" mid="#ff4d5e" dark="#8a1020" />
    <Gem id="gemOrange" shape="hex" light="#ffe0b0" mid="#ff9a3c" dark="#9a4a0a" />
    <Gem id="gemPurple" shape="round" light="#ebe2ff" mid="#b48cff" dark="#5b32b8" />
    <Gem id="gemBlue" shape="drop" light="#d8ebff" mid="#5fb0ff" dark="#1f5fb8" />

    {/* Ấn Ember (Wild): red wax seal with a gold flame crest and a WILD ribbon. */}
    <symbol id="slot-sym-wild" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="47" fill="url(#g-ember-glow)" />
      <path d="M50 10 C58 8 62 14 70 13 C76 12 80 18 86 22 C90 28 86 34 90 42 C92 50 88 56 90 64 C88 72 80 74 76 80 C70 86 62 84 56 90 C50 92 44 88 38 90 C30 88 28 80 22 76 C16 70 18 62 14 56 C10 48 14 42 12 34 C14 26 20 24 24 18 C30 12 38 14 44 12 Z" fill="url(#g-wax)" stroke="#3a0804" strokeWidth="2" />
      <circle cx="50" cy="50" r="30" fill="none" stroke="#ffd27a" strokeOpacity=".55" strokeWidth="1.5" strokeDasharray="3 4" />
      <circle cx="50" cy="50" r="33" fill="none" stroke="#5a0f08" strokeOpacity=".8" strokeWidth="2" />
      <path d="M50 24 C57 34 66 38 65 50 C64 58 58 61 55 66 C54 59 50 57 48 53 C43 58 38 61 39 51 C40 44 46 40 45 33 C49 37 51 29 50 24 Z" fill="url(#g-gold)" stroke="#5a2a05" strokeWidth="2" strokeLinejoin="round" />
      <path d="M50 38 C53 44 58 46 57 52 C56 56 52 58 50 60 C48 58 44 56 43 52 C42 47 48 44 50 38 Z" fill="#fff6d2" opacity=".9" />
      <path d="M22 72 H78 L74 84 H26 Z" fill="url(#g-gold)" stroke="#5a2a05" strokeWidth="2" strokeLinejoin="round" />
      <path d="M22 72 L16 78 L22 84 M78 72 L84 78 L78 84" fill="url(#g-gold)" stroke="#5a2a05" strokeWidth="2" strokeLinejoin="round" />
      <text x="50" y="81.5" textAnchor="middle" fontFamily="'Be Vietnam Pro', system-ui, sans-serif" fontWeight="900" fontSize="10.5" fill="#3a1205" letterSpacing="1.5">WILD</text>
    </symbol>

    {/* Trăng Dark Within (Scatter): night medallion with a crescent and stars. */}
    <symbol id="slot-sym-scatter" viewBox="0 0 100 100">
      <circle cx="50" cy="50" r="47" fill="url(#g-moon-glow)" />
      <circle cx="50" cy="50" r="37" fill="url(#g-night)" stroke="url(#g-bronze-rim)" strokeWidth="3" />
      <circle cx="50" cy="50" r="32" fill="none" stroke="#9b8cff" strokeOpacity=".5" strokeWidth="1" strokeDasharray="2 5" />
      <path d="M60 22 C40 26 28 42 30 60 C32 76 46 86 64 84 C50 78 42 66 44 52 C45 38 52 28 60 22 Z" fill="url(#g-moon)" stroke="#3b2a8a" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M56 30 C48 38 45 48 46 58" fill="none" stroke="#fff" strokeOpacity=".85" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="49" cy="66" r="2.6" fill="#8a9bff" opacity=".6" /><circle cx="53" cy="42" r="2" fill="#8a9bff" opacity=".6" />
      <path d="M70 34 L72 40 L78 42 L72 44 L70 50 L68 44 L62 42 L68 40 Z" fill="#fff" />
      <path d="M72 62 L73 66 L77 67 L73 68 L72 72 L71 68 L67 67 L71 66 Z" fill="#dfe4ff" />
      <circle cx="30" cy="36" r="1.6" fill="#fff" opacity=".8" /><circle cx="36" cy="74" r="1.3" fill="#fff" opacity=".7" />
    </symbol>

    {/* Fire frame overlay: gold frame with flaming corners, shown over a framed symbol. */}
    <symbol id="slot-frame" viewBox="0 0 100 100">
      <rect x="3" y="3" width="94" height="94" rx="14" fill="url(#g-frame)" />
      <rect x="4" y="4" width="92" height="92" rx="13" fill="none" stroke="url(#g-gold)" strokeWidth="4" />
      <rect x="4" y="4" width="92" height="92" rx="13" fill="none" stroke="#fff1b8" strokeOpacity=".9" strokeWidth="1.2" strokeDasharray="8 12" className="slot-frame__flow" />
      <g fill="url(#g-flame)" stroke="#7a1d05" strokeWidth="1.2">
        <path d="M10 22 C6 14 10 8 16 6 C14 12 18 14 16 20 Z" /><path d="M90 22 C94 14 90 8 84 6 C86 12 82 14 84 20 Z" />
        <path d="M10 78 C6 86 10 92 16 94 C14 88 18 86 16 80 Z" /><path d="M90 78 C94 86 90 92 84 94 C86 88 82 86 84 80 Z" />
      </g>
    </symbol>

    {/* Frame ornament for the reel housing corners. */}
    <symbol id="slot-ornament" viewBox="0 0 100 100">
      <path d="M4 96 C4 50 30 20 96 4 C70 30 54 50 50 96 Z" fill="url(#g-bronze-rim)" stroke="#3a1e08" strokeWidth="2" strokeLinejoin="round" />
      <path d="M14 86 C18 56 40 34 80 16" fill="none" stroke="#ffe9b8" strokeOpacity=".7" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="22" cy="78" r="4" fill="url(#g-rivet)" /><circle cx="56" cy="40" r="3" fill="url(#g-rivet)" />
      <path d="M72 30 C74 22 82 20 86 24 C84 30 76 32 72 30 Z" fill="url(#g-flame)" stroke="#7a1d05" strokeWidth="1" />
    </symbol>

    {/* Hanging lantern used in the empty corners of the diamond and on the scene. */}
    <symbol id="slot-lamp" viewBox="0 0 100 100">
      <path d="M50 4 V22" stroke="#6b4a1e" strokeWidth="3" strokeLinecap="round" />
      <circle cx="50" cy="56" r="34" fill="url(#g-ember-glow)" opacity=".8" />
      <rect x="40" y="22" width="20" height="6" rx="2" fill="url(#g-gold)" />
      <path d="M36 30 C36 26 64 26 64 30 L66 68 C66 74 34 74 34 68 Z" fill="url(#g-lantern)" stroke="#4a0a04" strokeWidth="2" />
      <ellipse cx="50" cy="50" rx="8" ry="13" fill="#ffe08a" opacity=".7" />
      <path d="M43 32 C42 44 42 56 43 68 M50 30 V70 M57 32 C58 44 58 56 57 68" fill="none" stroke="#4a0a04" strokeOpacity=".7" strokeWidth="1.5" />
      <rect x="39" y="70" width="22" height="6" rx="2" fill="url(#g-gold)" />
      <path d="M50 76 V84 M46 84 L45 92 M50 84 V93 M54 84 L55 92" stroke="#ffc24a" strokeWidth="1.8" strokeLinecap="round" />
    </symbol>
  </svg>;
});
