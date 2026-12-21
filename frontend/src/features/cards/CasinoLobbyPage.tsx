import { Link } from 'react-router-dom';
import { Page } from '../../components/StatusViews';
import './cards.css';
import './casino.css';

/**
 * The Casino lobby: one small square tile per table game, so many games fit on one screen without scrolling. They
 * all use the same Ember balance; results are random and every round can be checked from its seed.
 */
const GAMES = [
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
