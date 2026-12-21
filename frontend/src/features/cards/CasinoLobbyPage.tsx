import { Link } from 'react-router-dom';
import { Page } from '../../components/StatusViews';
import './cards.css';
import './casino.css';

/**
 * The Casino lobby: Ember Duel's shared-round table games, each a card with its own art. Both use the same Ember
 * balance; results are random and every round can be checked from its seed.
 */
const GAMES = [
  {
    id: 'crazy', name: 'Crazy Ember', href: '/friends/cards/casino/crazy', isNew: true,
    tagline: 'Bánh xe 54 ô, máy nhân thưởng và bốn trò thưởng: Lật Xu Lửa, Săn Rương, Thác Than, Lò Lửa Lớn.',
    meta: 'Vòng chung · không trần trả',
  },
  {
    id: 'derby', name: 'Derby Lửa', href: '/friends/cards/casino/derby', isNew: false,
    tagline: 'Mỗi bên một lá: Nhà hay Khách cao hơn, hay Hòa?',
    meta: 'Vòng chung · 1 ăn 1, Hòa 1 ăn 11',
  },
] as const;

export function CasinoLobbyPage() {
  return <Page title="Casino" back="/friends/cards" bell={false} width="wide" className="casino-page">
    <div className="casino">
      <p className="casino__intro">Chọn bàn. Mọi người cùng chơi một vòng, dùng chung số dư Ember.</p>
      <div className="casino__grid">
        {GAMES.map(game => <Link key={game.id} to={game.href} className={`casino-card casino-card--${game.id}`} aria-label={`Chơi ${game.name}`}>
          <span className="casino-card__art" aria-hidden="true">
            {game.id === 'crazy' ? <WheelArt /> : <DerbyArt />}
            {game.isNew && <span className="casino-card__badge">MỚI</span>}
          </span>
          <span className="casino-card__body">
            <strong>{game.name}</strong>
            <span>{game.tagline}</span>
            <small>{game.meta}</small>
            <span className="casino-card__cta">Vào chơi</span>
          </span>
        </Link>)}
      </div>
      <p className="casino__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </div>
  </Page>;
}

/** Crazy Ember: a colourful prize wheel under stage lights. */
function WheelArt() {
  const colors = ['#4d9dff', '#ffc93d', '#4d9dff', '#ff6fae', '#4d9dff', '#9a6bff', '#ff8a3d', '#22c3a0', '#4d9dff', '#ffc93d', '#e357c9', '#ff4d5e'];
  const slice = 360 / colors.length;
  const point = (degrees: number, r: number) => {
    const rad = (degrees * Math.PI) / 180;
    return `${(160 + r * Math.sin(rad)).toFixed(1)} ${(96 - r * Math.cos(rad)).toFixed(1)}`;
  };
  return <svg viewBox="0 0 320 170" className="casino-card__svg">
    <defs>
      <linearGradient id="cz-art-bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#2a1646" /><stop offset="1" stopColor="#120a22" /></linearGradient>
      <radialGradient id="cz-art-hub" cx=".5" cy=".4" r=".6"><stop offset="0" stopColor="#fff3c4" /><stop offset="1" stopColor="#d9661a" /></radialGradient>
    </defs>
    <rect width="320" height="170" fill="url(#cz-art-bg)" />
    <path d="M40 0 L110 170 H0 V0 Z" fill="rgba(255, 120, 220, .1)" />
    <path d="M280 0 L210 170 H320 V0 Z" fill="rgba(120, 170, 255, .1)" />
    <circle cx="160" cy="96" r="70" fill="#1b1430" stroke="#ffd27a" strokeWidth="4" />
    {colors.map((color, i) => <path key={i} d={`M160 96 L${point(i * slice, 64)} A64 64 0 0 1 ${point((i + 1) * slice, 64)} Z`} fill={color} stroke="#120a22" strokeWidth="1" />)}
    <circle cx="160" cy="96" r="18" fill="url(#cz-art-hub)" />
    <path d="M150 18 h20 l-10 16 Z" fill="#fff3c4" />
    {[30, 70, 250, 290].map((x, i) => <circle key={x} cx={x} cy={30 + (i % 2) * 40} r="3" fill="#ffd27a" opacity=".8" />)}
  </svg>;
}

/** Derby Lửa: a night pitch with two cards face up. */
function DerbyArt() {
  return <svg viewBox="0 0 320 170" className="casino-card__svg">
    <defs>
      <pattern id="db-art-grass" width="40" height="170" patternUnits="userSpaceOnUse"><rect width="20" height="170" fill="#0f3a27" /><rect x="20" width="20" height="170" fill="#134631" /></pattern>
    </defs>
    <rect width="320" height="170" fill="url(#db-art-grass)" />
    <rect x="12" y="12" width="296" height="146" rx="12" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="2" />
    <line x1="160" y1="12" x2="160" y2="158" stroke="rgba(255,255,255,.18)" strokeWidth="2" />
    <circle cx="160" cy="85" r="30" fill="none" stroke="rgba(255,255,255,.18)" strokeWidth="2" />
    <g transform="rotate(-8 105 85)"><rect x="76" y="40" width="58" height="84" rx="8" fill="#fffaf0" /><text x="105" y="94" textAnchor="middle" fontSize="34" fontWeight="800" fill="#c2510f">K</text></g>
    <g transform="rotate(8 215 85)"><rect x="186" y="40" width="58" height="84" rx="8" fill="#fffaf0" /><text x="215" y="94" textAnchor="middle" fontSize="34" fontWeight="800" fill="#1d6fc2">7</text></g>
    <circle cx="20" cy="10" r="40" fill="rgba(255,238,196,.12)" /><circle cx="300" cy="10" r="40" fill="rgba(255,238,196,.12)" />
  </svg>;
}
