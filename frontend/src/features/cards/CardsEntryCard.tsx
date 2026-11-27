import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import '../scam/scam-entry.css';

/** Discovery card for the Me tab. Game state and requests stay in the lazy routes. */
export function CardsEntryCard() {
  return <Link to="/friends/cards" className="scam-entry">
    <span className="scam-entry__art" aria-hidden="true">🔥</span>
    <span className="scam-entry__body">
      <span className="scam-entry__eyebrow">Góc giải trí · Đấu bài</span>
      <strong>Ember Duel</strong>
      <span className="scam-entry__description">Sưu tập, mở pack, nâng cấp lá bài · Đấu theo lượt với AI</span>
      <span className="scam-entry__cta">Chơi ngay <Icon name="chevronRight" size={16} /></span>
    </span>
    <span className="scam-entry__decoration" aria-hidden="true">🃏</span>
  </Link>;
}
