import { Link } from 'react-router-dom';
import { Page } from '../../components/StatusViews';
import './cards.css';
import './casino.css';

/**
 * The Casino lobby: one small square tile per table game, so many games fit on one screen without scrolling. They
 * all use the same Ember balance; results are random and every round can be checked from its seed.
 */
const GAMES = [
  { id: 'sicbo', name: 'Sicbo Ember', note: 'Tài xỉu có sét', href: '/friends/cards/casino/sicbo', isNew: true, Art: DiceArt },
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
