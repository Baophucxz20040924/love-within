import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import type { SlotLobbyGame } from './mistTypes';
import { formatEmber, timeLabel } from './slotShared';
import './cards.css';
import './slot.css';
import './mist.css';

/**
 * The Ember Slot lobby (plan/EMBER_GATES.md §5): one card per game with its art, a line of description, RTP, cap,
 * free spin odds and the player's last spin. Lò Rèn keeps its forge look, Sương Đen its night mist.
 */

const lobbyKey = ['friends', 'cards', 'slot', 'lobby'] as const;
const pct = (value: number, digits = 1) => `${(value * 100).toLocaleString('vi-VN', { maximumFractionDigits: digits })}%`;

export function SlotLobbyPage() {
  const query = useQuery({ queryKey: lobbyKey, queryFn: ({ signal }) => cardsApi.slotLobby(signal), staleTime: 30_000 });
  const data = query.data;

  if (query.isError && !data) {
    return <Page title="Ember Slot" back="/friends/cards" bell={false} className="slot-page slot-lobby-page">
      <div className="slot-error" role="alert">
        <p>{query.error instanceof ApiRequestError ? query.error.message : 'Không tải được sảnh Ember Slot. Hãy thử lại.'}</p>
        <button type="button" className="slot-btn slot-btn--ghost" onClick={() => void query.refetch()}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data) return <Page title="Ember Slot" back="/friends/cards" bell={false} width="wide" className="slot-page slot-lobby-page"><Skeleton height={260} count={2} /></Page>;

  return <Page title="Ember Slot" back="/friends/cards" bell={false} width="wide" className="slot-page slot-lobby-page">
    <div className="slot-lobby">
      <p className="slot-lobby__intro">Chọn máy. Hai máy dùng chung số dư Ember và một dòng seed công bằng; mỗi máy có luật và bảng trả riêng.</p>
      <div className="slot-lobby__grid">
        {data.games.map(game => <LobbyCard key={game.id} game={game} />)}
      </div>
      <p className="slot-lobby__balance"><Icon name="coins" size={16} /> Số dư <strong className="slot-tabular">{formatEmber(data.ember)}</strong> Ember</p>
      <p className="slot-dialog__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </div>
  </Page>;
}

function LobbyCard({ game }: { game: SlotLobbyGame }) {
  const href = `/friends/cards/slot/${game.id}`;
  const facts = [
    ['RTP', pct(game.card.rtp, 2)],
    ['Trần', `${game.card.maxWinMultiplier.toLocaleString('vi-VN')}×`],
    ['Vào vòng', `1/${game.card.freeSpinOneIn}`],
    ['Trúng', pct(game.card.hitRate)],
  ];
  const inner = <>
    <div className={`slot-lobby__art slot-lobby__art--${game.id}`} aria-hidden="true">
      {game.id === 'forge' ? <ForgeArt /> : <MistArt />}
      {game.card.isNew && <span className="slot-lobby__badge">MỚI</span>}
      {!game.enabled && <span className="slot-lobby__badge slot-lobby__badge--off">Tạm dừng</span>}
    </div>
    <div className="slot-lobby__body">
      <h2>{game.name}</h2>
      <p>{game.tagline}</p>
      <dl className="slot-lobby__facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd className="slot-tabular">{value}</dd></div>)}</dl>
      <p className="slot-lobby__meta">
        Cược {formatEmber(game.betLevels[0])}–{formatEmber(game.betLevels[game.betLevels.length - 1])} Ember
        {game.modes.includes('ante') && ' · Ante'}
        {game.modes.includes('buy') && ' · Mua vòng'}
        {game.card.volatility === 'very high' ? ' · biến động rất cao' : ' · biến động cao'}
      </p>
      {game.last && <p className="slot-lobby__last">Lượt gần nhất {timeLabel(game.last.createdAt)}: trừ {formatEmber(game.last.stake)}, nhận <strong className={game.last.payout > 0 ? 'is-win' : ''}>{formatEmber(game.last.payout)}</strong>{game.last.freeSpins > 0 ? ` · ${game.last.freeSpins} lượt miễn phí` : ''}</p>}
      <span className="slot-btn slot-btn--primary slot-lobby__cta">{game.enabled ? 'Chơi' : 'Đang tạm dừng'}</span>
    </div>
  </>;
  return game.enabled
    ? <Link to={href} className={`slot-lobby__card slot-lobby__card--${game.id}`} aria-label={`Chơi ${game.name}`}>{inner}</Link>
    : <div className={`slot-lobby__card slot-lobby__card--${game.id} is-off`} aria-disabled="true">{inner}</div>;
}

/** Lò Rèn: a glowing forge mouth under a bronze arch, embers rising. */
function ForgeArt() {
  return <svg viewBox="0 0 320 160" className="slot-lobby__svg" aria-hidden="true">
    <defs>
      <linearGradient id="lb-forge-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1a0f0a" /><stop offset="1" stopColor="#3a1a08" /></linearGradient>
      <radialGradient id="lb-forge-fire" cx=".5" cy=".9" r=".6"><stop offset="0" stopColor="#ffd27a" /><stop offset=".4" stopColor="#ff7a1a" /><stop offset="1" stopColor="#ff7a1a" stopOpacity="0" /></radialGradient>
      <linearGradient id="lb-bronze" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f3c877" /><stop offset=".5" stopColor="#9c6422" /><stop offset="1" stopColor="#5a3610" /></linearGradient>
    </defs>
    <rect width="320" height="160" fill="url(#lb-forge-sky)" />
    <ellipse cx="160" cy="150" rx="150" ry="70" fill="url(#lb-forge-fire)" />
    <path d="M60 160 V80 Q60 30 160 30 Q260 30 260 80 V160" fill="none" stroke="url(#lb-bronze)" strokeWidth="12" />
    <path d="M90 160 V90 Q90 55 160 55 Q230 55 230 90 V160" fill="#120804" />
    <ellipse cx="160" cy="150" rx="60" ry="26" fill="url(#lb-forge-fire)" />
    {[0, 1, 2, 3, 4, 5, 6].map(i => <circle key={i} cx={110 + i * 17} cy={120 - (i % 3) * 22} r={2 + (i % 2)} fill="#ffb347" opacity=".9" />)}
    <circle cx="270" cy="36" r="14" fill="#f6e7c1" /><circle cx="264" cy="32" r="12" fill="#1a0f0a" />
  </svg>;
}

/** Sương Đen: a mossy stone gate in night mist under a violet moon, an eye glowing within. */
function MistArt() {
  return <svg viewBox="0 0 320 160" className="slot-lobby__svg" aria-hidden="true">
    <defs>
      <linearGradient id="lb-mist-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#070616" /><stop offset="1" stopColor="#1b1540" /></linearGradient>
      <radialGradient id="lb-mist-moon" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#efe4ff" /><stop offset=".6" stopColor="#b48cff" /><stop offset="1" stopColor="#b48cff" stopOpacity="0" /></radialGradient>
      <linearGradient id="lb-stone" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#6d6a8f" /><stop offset=".5" stopColor="#2e2b4d" /><stop offset="1" stopColor="#15132b" /></linearGradient>
      <linearGradient id="lb-fog" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#8d7bff" stopOpacity="0" /><stop offset=".5" stopColor="#8d7bff" stopOpacity=".35" /><stop offset="1" stopColor="#8d7bff" stopOpacity="0" /></linearGradient>
      <radialGradient id="lb-iris" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#f3e9ff" /><stop offset=".4" stopColor="#b47cff" /><stop offset="1" stopColor="#2a0f5f" /></radialGradient>
    </defs>
    <rect width="320" height="160" fill="url(#lb-mist-sky)" />
    <circle cx="250" cy="40" r="34" fill="url(#lb-mist-moon)" />
    <path d="M40 160 V70 Q40 34 110 34 H210 Q280 34 280 70 V160" fill="none" stroke="url(#lb-stone)" strokeWidth="16" />
    <path d="M62 160 V78 Q62 52 110 52 H210 Q258 52 258 78 V160" fill="#0a0820" />
    <path d="M62 160 V78 Q62 52 110 52 H210 Q258 52 258 78 V160" fill="url(#lb-fog)" />
    <path d="M160 100 C180 80 200 80 220 100 C200 120 180 120 160 100 Z" fill="#efe9ff" transform="translate(-30 0)" />
    <circle cx="160" cy="100" r="11" fill="url(#lb-iris)" /><circle cx="160" cy="100" r="4.5" fill="#05030f" />
    <rect x="0" y="118" width="320" height="42" fill="url(#lb-fog)" />
    <path d="M44 60 Q50 44 60 52 M276 64 Q270 48 260 56" stroke="#4ade80" strokeOpacity=".6" strokeWidth="3" fill="none" strokeLinecap="round" />
    {[0, 1, 2, 3, 4].map(i => <circle key={i} cx={70 + i * 46} cy={140 - (i % 2) * 14} r={2} fill="#c9a6ff" opacity=".8" />)}
  </svg>;
}
