import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page } from '../../components/StatusViews';
import { sportsApi, sportsKey } from '../sports/api';
import { formatEmber } from '../sports/presentation';
import type { SportsMatch, SportsState } from '../sports/types';
import stadium from '../sports/stadium.webp';
import { matchPhase } from './valorantPresentation';
import valorantMark from './assets/valorant-mark.svg';
import valorantWordmark from './assets/valorant-wordmark.svg';
import './valorant.css';
import './esport-lobby.css';

/** Open and live counts of one room, from the same state the room itself reads, so the cache is warm on entry. */
function summary(state: SportsState | undefined) {
  if (!state) return null;
  // An ended match waiting for its result is neither open nor live any more.
  const phase = (match: SportsMatch) => matchPhase(match);
  return { open: state.matches.filter(match => phase(match) === 'upcoming').length, live: state.matches.filter(match => phase(match) === 'live').length, waiting: state.bets.filter(bet => bet.status === 'open' || bet.status === 'pending').length };
}

function Counts({ data, loading }: { data: ReturnType<typeof summary>; loading: boolean }) {
  if (!data) return <span className="esport-card__counts" aria-hidden="true">{loading ? '…' : ''}</span>;
  return <span className="esport-card__counts">
    <span>{data.open} trận mở cược</span>
    {data.live > 0 && <em className="vlr-live vlr-live--inline"><i aria-hidden="true" />{data.live} LIVE</em>}
    {data.waiting > 0 && <span className="esport-card__mine"><Icon name="check" size={12} />{data.waiting} phiếu chờ</span>}
  </span>;
}

/** The Esport lobby: pick football or Valorant. Both rooms share one Ember balance. */
export function EsportLobbyPage() {
  // The same query keys as the two rooms: whichever room the player opens next starts from this data.
  const football = useQuery({ queryKey: sportsKey, queryFn: ({ signal }) => sportsApi.state(signal, 'all'), staleTime: 15_000 });
  const valorant = useQuery({ queryKey: [...sportsKey, 'valorant'], queryFn: ({ signal }) => sportsApi.state(signal, 'valorant'), staleTime: 15_000 });
  const ember = valorant.data?.ember ?? football.data?.ember;
  const balance = ember !== undefined
    ? <div className="vlr-balance" aria-label={`Số dư ${formatEmber(ember)} Ember`}><Icon name="coins" size={17} /><strong>{formatEmber(ember)}</strong><span>Ember</span></div>
    : undefined;
  return <Page title="Esport" subtitle="Cược bằng Ember" back="/friends/cards" bell={false} width="wide" className="esport-lobby-page" actions={balance}>
    <div className="esport-lobby">
      <p className="esport-lobby__intro">Chọn môn để cược. Hai phòng dùng chung số dư Ember.</p>
      <div className="esport-lobby__grid">
        <Link to="/friends/sports/football" className="esport-card esport-card--football" aria-label="Vào phòng Cược bóng đá">
          <span className="esport-card__art" aria-hidden="true"><img src={stadium} alt="" decoding="async" /></span>
          <span className="esport-card__body">
            <strong>Cược bóng đá</strong>
            <span>Premier League · La Liga</span>
            <Counts data={summary(football.data)} loading={football.isLoading} />
            <span className="esport-card__cta">Vào phòng</span>
          </span>
        </Link>
        <Link to="/friends/sports/valorant" className="esport-card esport-card--valorant" aria-label="Vào phòng Valorant">
          <span className="esport-card__art" aria-hidden="true"><img src={valorantMark} alt="" /></span>
          <span className="esport-card__body">
            <img className="esport-card__word" src={valorantWordmark} alt="Valorant" height="20" />
            <span>VCT · VCL · Esports World Cup và nhiều giải khác</span>
            <Counts data={summary(valorant.data)} loading={valorant.isLoading} />
            <span className="esport-card__cta">Vào phòng</span>
          </span>
        </Link>
      </div>
      <p className="esport-lobby__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </div>
  </Page>;
}
