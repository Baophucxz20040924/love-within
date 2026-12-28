import { Link } from 'react-router-dom';
import { Page } from '../../components/StatusViews';
import './cards.css';
import './casino.css';

/**
 * The Casino lobby: one small square tile per table game, so many games fit on one screen without scrolling. They
 * all use the same Ember balance; results are random and every round can be checked from its seed.
 */
const GAMES = [
  { id: 'avia', name: 'Aviator Ember 2', note: 'Bay qua biển, đáp đảo', href: '/friends/cards/casino/avia', isNew: true, Art: AviaArt },
  { id: 'tycoon', name: 'Tỷ Phú Ember', note: 'Vòng quay và bàn cờ', href: '/friends/cards/casino/tycoon', isNew: true, Art: TycoonArt },
  { id: 'icefish', name: 'Câu Cá Băng', note: 'Câu cá trên hồ băng', href: '/friends/cards/casino/icefish', isNew: true, Art: IcefishArt },
  { id: 'funky', name: 'Funky Ember', note: 'Vòng quay vũ trường', href: '/friends/cards/casino/funky', isNew: true, Art: FunkyArt },
  { id: 'stock', name: 'Sàn Ember', note: 'Lên hay xuống?', href: '/friends/cards/casino/stock', isNew: true, Art: StockArt },
  { id: 'sicbo', name: 'Sicbo Ember', note: 'Tài xỉu có sét', href: '/friends/cards/casino/sicbo', isNew: true, Art: DiceArt },
  { id: 'baccarat', name: 'Baccarat Lightning', note: 'Bài sét nhân thưởng', href: '/friends/cards/casino/baccarat', isNew: true, Art: BaccaratArt },
  { id: 'blackjack', name: 'Ember Blackjack', note: 'Bàn chung 6 ô', href: '/friends/cards/casino/blackjack', isNew: true, Art: BlackjackArt },
  { id: 'crazy', name: 'Crazy Ember', note: 'Bánh xe 4 trò thưởng', href: '/friends/cards/casino/crazy', isNew: false, Art: WheelArt },
  { id: 'derby', name: 'Derby Lửa', note: 'Lá nào cao hơn?', href: '/friends/cards/casino/derby', isNew: false, Art: DerbyArt },
] as const;

export function CasinoLobbyPage() {
  return <Page title="Casino" back="/friends/cards" bell={false} width="wide" className="casino-page">
    <div className="casino">
      <p className="casino__intro">Chọn trò. Dùng chung số dư Ember, mọi ván kiểm chứng được từ seed.</p>
      <ul className="casino__grid" aria-label="Trò chơi">
        {GAMES.map(({ Art, ...game }) => <li key={game.id}>
          <Link to={game.href} className={`casino-card casino-card--${game.id}`} aria-label={`Chơi ${game.name}`}>
            <span className="casino-card__art" aria-hidden="true"><Art /></span>
            {game.isNew && <span className="casino-card__badge" aria-hidden="true">MỚI</span>}
            <span className="casino-card__label">
              <strong>{game.name}</strong>
              <small>{game.note}</small>
            </span>
          </Link>
        </li>)}
      </ul>
      <p className="casino__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </div>
  </Page>;
}

/** Aviator Ember 2: an orange biplane over the Harbor sea, a x5 bubble ahead and a small island runway. */
function AviaArt() {
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="av-tile-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2f86d6" /><stop offset=".62" stopColor="#ffb27a" /><stop offset="1" stopColor="#ffd9a8" /></linearGradient>
      <linearGradient id="av-tile-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2f8fd0" /><stop offset="1" stopColor="#0e3f78" /></linearGradient>
      <radialGradient id="av-tile-mul" cx=".35" cy=".35" r=".8"><stop offset="0" stopColor="#fff3b8" /><stop offset="1" stopColor="#e09a12" /></radialGradient>
    </defs>
    <rect width="100" height="100" fill="url(#av-tile-sky)" />
    <circle cx="80" cy="22" r="9" fill="#fff0b4" />
    <path d="M6 30c4-5 12-5 15 0 4-3 10-1 10 3H4c0-2 1-3 2-3Z" fill="#fff" opacity=".85" />
    <rect y="70" width="100" height="30" fill="url(#av-tile-sea)" />
    {[76, 84, 92].map(y => <path key={y} d={`M0 ${y} q6 -3 12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0 t12 0`} stroke="rgba(255,255,255,.35)" strokeWidth=".8" fill="none" />)}
    <ellipse cx="82" cy="72" rx="22" ry="5" fill="#f1d58f" />
    <rect x="66" y="66" width="30" height="2.5" fill="#a8743f" />
    <path d="M90 70c0-6 1-10-1-14" stroke="#7a5a2e" strokeWidth="1.6" fill="none" />
    <path d="M89 56c-5-1-8 1-9 3M89 56c4-2 8-1 9 2M89 56c-2-3-1-6 2-7" stroke="#3fa05a" strokeWidth="2.4" fill="none" strokeLinecap="round" />
    <circle cx="70" cy="40" r="7" fill="url(#av-tile-mul)" stroke="#fff" strokeWidth="1" />
    <text x="70" y="42.6" textAnchor="middle" fontSize="7" fontWeight="900" fill="#4a2a00">×5</text>
    <g transform="translate(50 28) rotate(8)">
      <rect x="-6" y="-2" width="12" height="4" rx="2" fill="#e8e8ee" /><path d="M-6 -2l-4 2 4 2Z" fill="#e23b3b" /><path d="M6 -1.4l5 1.4-5 1.4Z" fill="#ffb02a" />
    </g>
    <g transform="translate(36 48) rotate(-10)">
      <path d="M-18 -2c8-4 22-5 30-3 5 1 6 4 6 5 0 3-3 5-9 5H-14Z" fill="#ff8a2a" stroke="#7a2a06" strokeWidth=".8" />
      <path d="M-18 -2l-5-8h6l4 7Z" fill="#c2410c" />
      <rect x="-8" y="-10" width="22" height="3.4" rx="1.7" fill="#ffb35a" />
      <rect x="-7" y="3" width="20" height="3" rx="1.5" fill="#c2410c" />
      <path d="M-4 -7v10M10 -7v10" stroke="#7a2a06" strokeWidth=".9" />
      <ellipse cx="19.5" cy="1" rx="1.4" ry="8" fill="rgba(40,40,40,.7)" />
      <circle cx="1" cy="-8" r="2.6" fill="#3a2516" />
    </g>
    <path d="M6 50c6 1 10 0 14-1" stroke="rgba(255,255,255,.75)" strokeWidth="1.4" strokeLinecap="round" fill="none" />
  </svg>;
}

/** Tỷ Phú Ember: a gold-rimmed wheel above a corner of the board, two dice and a flame token. */
function TycoonArt() {
  const colors = ['#e0b02a', '#ece6d6', '#33b864', '#ece6d6', '#e8434a', '#ece6d6', '#3577e0', '#9b4dca', '#ece6d6', '#33b864', '#ff9f1c', '#ece6d6'];
  const slice = (index: number) => {
    const a0 = (index / colors.length) * Math.PI * 2;
    const a1 = ((index + 1) / colors.length) * Math.PI * 2;
    const p = (a: number) => `${(50 + 27 * Math.sin(a)).toFixed(2)} ${(38 - 27 * Math.cos(a)).toFixed(2)}`;
    return `M50 38 L${p(a0)} A27 27 0 0 1 ${p(a1)} Z`;
  };
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="ty-tile-bg" cx=".5" cy=".25" r=".95"><stop offset="0" stopColor="#6a1a22" /><stop offset=".6" stopColor="#2c0b14" /><stop offset="1" stopColor="#14060b" /></radialGradient>
      <linearGradient id="ty-tile-board" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3ecd6" /><stop offset="1" stopColor="#d7c9a4" /></linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#ty-tile-bg)" />
    <path d="M10 100 L22 66 L78 66 L90 100 Z" fill="url(#ty-tile-board)" />
    {[0, 1, 2, 3, 4, 5].map(index => <rect key={index} x={23.5 + index * 9} y="67" width="8" height="3" fill={['#2dd4bf', '#a3e635', '#38bdf8', '#818cf8', '#e879f9', '#fb923c'][index]} />)}
    <path d="M22 66 L78 66" stroke="#8a6a2a" strokeWidth=".8" />
    <circle cx="50" cy="38" r="31" fill="#5a3208" stroke="#ffd27a" strokeWidth="2.5" />
    {colors.map((color, index) => <path key={index} d={slice(index)} fill={color} stroke="#3a1c06" strokeWidth=".5" />)}
    <circle cx="50" cy="38" r="8" fill="#ffbf4d" stroke="#7a3008" strokeWidth="1.2" />
    <path d="M45 3 h10 l-5 9 Z" fill="#ff4b4b" stroke="#4a0808" strokeWidth=".8" />
    <g transform="translate(30 78) rotate(-12)"><rect x="-6" y="-6" width="12" height="12" rx="2.5" fill="#fffdf6" /><circle cx="-2.5" cy="-2.5" r="1.3" fill="#2a1a10" /><circle cx="2.5" cy="2.5" r="1.3" fill="#2a1a10" /></g>
    <g transform="translate(44 82) rotate(10)"><rect x="-6" y="-6" width="12" height="12" rx="2.5" fill="#fffdf6" /><circle cx="0" cy="0" r="1.6" fill="#d62f3a" /></g>
    <g transform="translate(66 72)">
      <path d="M-6 14h12l-1.5-4h-9Z" fill="#c9952a" />
      <path d="M0 -6c-5 5.5-7 9.5-7 13.5a7 7 0 0 0 14 0C7 3.5 5 -.5 0 -6Z" fill="#ff7a1a" stroke="#7a2a06" strokeWidth=".8" />
      <path d="M0 1c-2.3 3-3.4 5.2-3.4 7.4a3.4 3.4 0 0 0 6.8 0C3.4 6.2 2.3 4 0 1Z" fill="#ffe27a" />
    </g>
  </svg>;
}

/** Câu Cá Băng: an arctic night, aurora, and a red fish leaping out of a hole in the ice on a line. */
function IcefishArt() {
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="if-tile-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#061633" /><stop offset=".62" stopColor="#11466a" /><stop offset="1" stopColor="#1d6a86" /></linearGradient>
      <linearGradient id="if-tile-aurora" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#3dffc0" stopOpacity="0" /><stop offset=".45" stopColor="#3dffc0" stopOpacity=".55" /><stop offset="1" stopColor="#9a7dff" stopOpacity="0" /></linearGradient>
      <linearGradient id="if-tile-ice" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e3f6ff" /><stop offset="1" stopColor="#7fbedd" /></linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#if-tile-sky)" />
    <path d="M-5 26 C20 12 38 34 58 18 S88 8 105 20 L105 30 C84 18 68 40 52 30 S18 26 -5 38 Z" fill="url(#if-tile-aurora)" />
    {[[14, 10], [30, 18], [74, 8], [88, 26], [50, 6]].map(([x, y]) => <circle key={x} cx={x} cy={y} r=".9" fill="#e8f6ff" />)}
    <path d="M0 64 L18 56 L30 62 L46 52 L62 60 L78 50 L100 58 L100 66 L0 66 Z" fill="#0d3352" />
    <rect x="0" y="64" width="100" height="36" fill="url(#if-tile-ice)" />
    <ellipse cx="50" cy="78" rx="18" ry="5.5" fill="#f2fbff" /><ellipse cx="50" cy="77.5" rx="15" ry="4.2" fill="#08233a" />
    <path d="M100 0 Q78 6 66 18" stroke="#3a2412" strokeWidth="2" fill="none" strokeLinecap="round" />
    <path d="M66 18 Q60 34 52 44" stroke="#eaf6ff" strokeWidth=".7" fill="none" />
    <g transform="translate(50 56) rotate(-62) scale(1.45)">
      <path d="M-9.5 0c2.6-4.6 8.6-6.1 13-3.2L9 -6.8v13.6l-5.5-3.6c-4.4 2.9-10.4 1.4-13-3.2Z" fill="#ff4b5c" stroke="#5a0d18" strokeWidth=".7" />
      <circle cx="-5.6" cy="-1" r="1" fill="#14060a" />
    </g>
    {[[38, 70], [62, 69], [44, 64], [57, 63]].map(([x, y], index) => <circle key={index} cx={x} cy={y} r={index > 1 ? 1.2 : 1.7} fill="#dff4ff" />)}
    <rect x="58" y="34" width="22" height="10" rx="5" fill="#ffd27a" /><text x="69" y="41.6" textAnchor="middle" fontSize="7" fontWeight="900" fill="#3a1300">×500</text>
  </svg>;
}

/** Funky Ember: a disco ball over a neon wheel with letters, stage lights sweeping down. */
function FunkyArt() {
  const colors = ['#ff6b6b', '#ff9f43', '#ffd93d', '#a3e635', '#34d399', '#22d3ee', '#60a5fa', '#818cf8', '#c084fc', '#f472b6', '#ff4fa3', '#ffcf33'];
  const slice = (index: number) => {
    const a0 = (index / colors.length) * Math.PI * 2;
    const a1 = ((index + 1) / colors.length) * Math.PI * 2;
    const p = (a: number) => `${(50 + 34 * Math.sin(a)).toFixed(2)} ${(66 - 34 * Math.cos(a)).toFixed(2)}`;
    return `M50 66 L${p(a0)} A34 34 0 0 1 ${p(a1)} Z`;
  };
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="fk-tile-bg" cx=".5" cy=".2" r="1"><stop offset="0" stopColor="#3a1663" /><stop offset=".6" stopColor="#1b0a33" /><stop offset="1" stopColor="#0c0519" /></radialGradient>
      <radialGradient id="fk-tile-ball" cx=".35" cy=".35" r=".8"><stop offset="0" stopColor="#ffffff" /><stop offset=".45" stopColor="#c9c4e8" /><stop offset="1" stopColor="#5b5680" /></radialGradient>
    </defs>
    <rect width="100" height="100" fill="url(#fk-tile-bg)" />
    <path d="M38 14 18 80h14Z" fill="rgba(255,79,216,.18)" /><path d="M62 14 82 80H68Z" fill="rgba(62,224,255,.16)" />
    {colors.map((color, index) => <path key={color} d={slice(index)} fill={color} stroke="#1b0a33" strokeWidth=".6" />)}
    <circle cx="50" cy="66" r="11" fill="#ffb13d" stroke="#7a3008" strokeWidth="1.5" />
    <path d="M50 58c-3 3.5-4 6-4 8.5a4 4 0 0 0 8 0c0-2.5-1-5-4-8.5Z" fill="#fff6d6" />
    <path d="M47 30 50 24 53 30Z" fill="#ffd27a" />
    <line x1="50" y1="0" x2="50" y2="8" stroke="#c9c4e8" strokeWidth="1" />
    <circle cx="50" cy="15" r="8" fill="url(#fk-tile-ball)" />
    <path d="M42 15h16M50 7v16M44 10.5c4 2 8 2 12 0M44 19.5c4-2 8-2 12 0" stroke="rgba(60,50,100,.5)" strokeWidth=".6" fill="none" />
  </svg>;
}

/** Sàn Ember: a night-blue trading screen, a price line climbing past the open, green and red candles. */
function StockArt() {
  const candles: [number, number, number, number, number][] = [[18, 70, 62, 74, 58], [30, 62, 66, 70, 56], [42, 66, 54, 68, 50], [54, 54, 46, 58, 42], [66, 46, 50, 54, 40], [78, 50, 34, 52, 30]];
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="sk-tile-bg" cx=".3" cy=".2" r="1"><stop offset="0" stopColor="#1d2b52" /><stop offset=".6" stopColor="#0d1530" /><stop offset="1" stopColor="#060a18" /></radialGradient>
      <linearGradient id="sk-tile-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3fd98c" stopOpacity=".45" /><stop offset="1" stopColor="#3fd98c" stopOpacity="0" /></linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#sk-tile-bg)" />
    {[30, 50, 70].map(row => <line key={row} x1="8" x2="92" y1={row} y2={row} stroke="rgba(255,255,255,.07)" />)}
    <line x1="8" x2="92" y1="60" y2="60" stroke="rgba(230,236,255,.4)" strokeDasharray="3 3" />
    {candles.map(([x, open, close, low, high]) => <g key={x}>
      <line x1={x} x2={x} y1={high} y2={low} stroke={close < open ? '#3fd98c' : '#ff6170'} strokeWidth="1.2" />
      <rect x={x - 3} width="6" y={Math.min(open, close)} height={Math.max(2, Math.abs(open - close))} rx="1" fill={close < open ? '#3fd98c' : '#ff6170'} />
    </g>)}
    <path d="M8 66 L22 63 L34 68 L46 57 L58 60 L70 44 L84 36 L92 26 L92 80 L8 80 Z" fill="url(#sk-tile-area)" />
    <path d="M8 66 L22 63 L34 68 L46 57 L58 60 L70 44 L84 36 L92 26" fill="none" stroke="#3fd98c" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round" />
    <circle cx="92" cy="26" r="3.2" fill="#3fd98c" stroke="#06110b" strokeWidth="1.2" />
    <path d="M78 10 l6 -6 6 6" fill="none" stroke="#ffd95a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

/** Sicbo Ember: three dice under a glass dome, a bolt of lightning. */
function DiceArt() {
  const pips: Record<number, [number, number][]> = { 1: [[50, 50]], 4: [[30, 30], [70, 30], [30, 70], [70, 70]], 6: [[30, 26], [70, 26], [30, 50], [70, 50], [30, 74], [70, 74]] };
  const die = (x: number, y: number, rotate: number, value: number) => <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(.2)`}>
    <rect x="-50" y="-50" width="100" height="100" rx="22" fill="#fffaf2" />
    {pips[value]!.map(([cx, cy], index) => <circle key={index} cx={cx - 50} cy={cy - 50} r={value === 1 ? 14 : 9.5} fill={value === 1 || value === 4 ? '#d8263b' : '#1d1a24'} />)}
  </g>;
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="sb-tile-bg" cx=".5" cy=".3" r=".9"><stop offset="0" stopColor="#5a1a1a" /><stop offset=".65" stopColor="#2a0b10" /><stop offset="1" stopColor="#14060a" /></radialGradient>
      <radialGradient id="sb-tile-dome" cx=".4" cy=".3" r=".8"><stop offset="0" stopColor="rgba(255,255,255,.35)" /><stop offset=".6" stopColor="rgba(255,255,255,.06)" /><stop offset="1" stopColor="rgba(255,255,255,.14)" /></radialGradient>
    </defs>
    <rect width="100" height="100" fill="url(#sb-tile-bg)" />
    <ellipse cx="50" cy="62" rx="34" ry="7" fill="#7a1c16" />
    {die(36, 56, -12, 4)}{die(56, 58, 8, 1)}{die(47, 42, 18, 6)}
    <path d="M16 62 A34 34 0 0 1 84 62 Z" fill="url(#sb-tile-dome)" stroke="rgba(255,236,200,.45)" strokeWidth="1" />
    <path d="M74 6 62 28h8l-6 16 16-22h-8l6-16z" fill="#ffd95a" stroke="#fff6c9" strokeWidth=".8" />
  </svg>;
}

/** Ember Blackjack: charcoal-red felt, an ace and a king. */
function BlackjackArt() {
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs><radialGradient id="bj-tile-felt" cx=".5" cy=".15" r=".95"><stop offset="0" stopColor="#9a2a19" /><stop offset=".7" stopColor="#4a0f12" /><stop offset="1" stopColor="#24080c" /></radialGradient></defs>
    <rect width="100" height="100" fill="url(#bj-tile-felt)" />
    <path d="M6 10 Q50 74 94 10" fill="none" stroke="rgba(255,210,122,.45)" strokeWidth="1.2" />
    <g transform="rotate(-10 40 46)"><rect x="25" y="24" width="28" height="40" rx="4" fill="#fffaf0" /><text x="30" y="35" fontSize="9" fontWeight="800" fill="#1d1d2b">A</text><text x="39" y="52" fontSize="15" textAnchor="middle" fill="#1d1d2b">♠</text></g>
    <g transform="rotate(10 60 46)"><rect x="46" y="24" width="28" height="40" rx="4" fill="#fffaf0" /><text x="51" y="35" fontSize="9" fontWeight="800" fill="#c3202f">K</text><text x="60" y="52" fontSize="15" textAnchor="middle" fill="#c3202f">♥</text></g>
  </svg>;
}

function BaccaratArt() {
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="bc-tile" cx=".5" cy=".28" r=".8"><stop stopColor="#943c43" /><stop offset="1" stopColor="#28161e" /></radialGradient>
      <linearGradient id="bc-foil" x2=".7" y2="1"><stop stopColor="#fff4ba" /><stop offset=".55" stopColor="#e9b76e" /><stop offset="1" stopColor="#986035" /></linearGradient>
    </defs>
    <rect width="100" height="100" fill="url(#bc-tile)" />
    <g fill="none" stroke="#eabd7c" opacity=".5" strokeWidth=".65">
      <path d="M3 74V16L16 3H84L97 16V74 M6 74V18L18 6H82L94 18V74" />
      <circle cx="50" cy="39" r="28" /><circle cx="50" cy="39" r="25.5" />
      <path d="M6 38H20m60 0h14M9 41h11m60 0h11" />
    </g>
    <g transform="rotate(-17 38 42)">
      <rect x="25" y="22" width="27" height="39" rx="3" fill="#fff1cf" />
      <text x="28" y="33" fill="#a82e41" fontSize="10" fontFamily="Georgia,serif">A</text>
      <path d="m38 35 6 8-6 8-6-8z" fill="#a82e41" />
    </g>
    <g transform="rotate(13 60 41)">
      <rect x="47" y="20" width="27" height="39" rx="3" fill="#281c27" stroke="#edc583" />
      <rect x="49" y="22" width="23" height="35" rx="2" fill="none" stroke="#a68458" strokeWidth=".6" />
      <path d="M64 25 53 41h6l-3 12 13-19h-7z" fill="url(#bc-foil)" />
    </g>
  </svg>;
}

/** Crazy Ember: a colourful prize wheel. */
function WheelArt() {
  const colors = ['#4d9dff', '#ffc93d', '#4d9dff', '#ff6fae', '#4d9dff', '#9a6bff', '#ff8a3d', '#22c3a0', '#4d9dff', '#ffc93d', '#e357c9', '#ff4d5e'];
  const slice = 360 / colors.length;
  const point = (degrees: number, r: number) => {
    const rad = (degrees * Math.PI) / 180;
    return `${(50 + r * Math.sin(rad)).toFixed(1)} ${(44 - r * Math.cos(rad)).toFixed(1)}`;
  };
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <linearGradient id="cz-tile-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a1646" /><stop offset="1" stopColor="#120a22" /></linearGradient>
      <radialGradient id="cz-tile-hub" cx=".5" cy=".4" r=".6"><stop offset="0" stopColor="#fff3c4" /><stop offset="1" stopColor="#d9661a" /></radialGradient>
    </defs>
    <rect width="100" height="100" fill="url(#cz-tile-bg)" />
    <circle cx="50" cy="44" r="31" fill="#1b1430" stroke="#ffd27a" strokeWidth="2.5" />
    {colors.map((color, i) => <path key={i} d={`M50 44 L${point(i * slice, 28)} A28 28 0 0 1 ${point((i + 1) * slice, 28)} Z`} fill={color} stroke="#120a22" strokeWidth=".6" />)}
    <circle cx="50" cy="44" r="8" fill="url(#cz-tile-hub)" />
    <path d="M45 8 h10 l-5 8 Z" fill="#fff3c4" />
  </svg>;
}

/** Derby Lửa: a night pitch with two cards face up. */
function DerbyArt() {
  return <svg viewBox="0 0 100 100" className="casino-card__svg" preserveAspectRatio="xMidYMid slice">
    <defs>
      <pattern id="db-tile-grass" width="20" height="100" patternUnits="userSpaceOnUse"><rect width="10" height="100" fill="#0f3a27" /><rect x="10" width="10" height="100" fill="#134631" /></pattern>
    </defs>
    <rect width="100" height="100" fill="url(#db-tile-grass)" />
    <line x1="50" y1="0" x2="50" y2="100" stroke="rgba(255,255,255,.16)" strokeWidth="1" />
    <circle cx="50" cy="44" r="16" fill="none" stroke="rgba(255,255,255,.16)" strokeWidth="1" />
    <g transform="rotate(-8 34 44)"><rect x="21" y="25" width="26" height="38" rx="4" fill="#fffaf0" /><text x="34" y="51" textAnchor="middle" fontSize="17" fontWeight="800" fill="#c2510f">K</text></g>
    <g transform="rotate(8 66 44)"><rect x="53" y="25" width="26" height="38" rx="4" fill="#fffaf0" /><text x="66" y="51" textAnchor="middle" fontSize="17" fontWeight="800" fill="#1d6fc2">7</text></g>
  </svg>;
}
