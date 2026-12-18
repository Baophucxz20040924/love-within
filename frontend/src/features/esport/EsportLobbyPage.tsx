import { Link } from 'react-router-dom';
import { Page } from '../../components/StatusViews';
import valorantMark from './assets/valorant-mark.svg';
import valorantWordmark from './assets/valorant-wordmark.svg';
import './valorant.css';
import './esport-lobby.css';

/** The Esport lobby: pick football or Valorant. Both rooms share one Ember balance. */
export function EsportLobbyPage() {
  return <Page title="Esport" subtitle="Cược bằng Ember" back="/friends/cards" bell={false} width="wide" className="esport-lobby-page">
    <div className="esport-lobby">
      <p className="esport-lobby__intro">Chọn môn để cược. Hai phòng dùng chung số dư Ember.</p>
      <div className="esport-lobby__grid">
        <Link to="/friends/sports/football" className="esport-card esport-card--football" aria-label="Vào phòng Cược bóng đá">
          <span className="esport-card__art" aria-hidden="true"><span className="esport-card__ball">⚽</span></span>
          <span className="esport-card__body">
            <strong>Cược bóng đá</strong>
            <span>Premier League · La Liga</span>
            <span className="esport-card__cta">Vào phòng</span>
          </span>
        </Link>
        <Link to="/friends/sports/valorant" className="esport-card esport-card--valorant" aria-label="Vào phòng Valorant">
          <span className="esport-card__art" aria-hidden="true"><img src={valorantMark} alt="" /></span>
          <span className="esport-card__body">
            <img className="esport-card__word" src={valorantWordmark} alt="Valorant" height="20" />
            <span>VCT · VCL · Esports World Cup và nhiều giải khác</span>
            <span className="esport-card__cta">Vào phòng</span>
          </span>
        </Link>
      </div>
      <p className="esport-lobby__note">Ember chỉ là tiền trong Ember Duel, không nạp và không quy đổi ra tiền thật.</p>
    </div>
  </Page>;
}
