import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { calculatePayout, formatEmber, formatKickoff, formatOdds } from '../sports/presentation';
import type { SportsBet } from '../sports/types';
import { matchSearch } from './ValorantMatchRow';
import { betOutcome, dayLabel, matchPhase, pickTitle, seriesShortName } from './valorantPresentation';

/** How many days the server keeps tickets in the list when it does not say (it does since the 7-day history). */
export const DEFAULT_HISTORY_DAYS = 7;

type Tone = 'won' | 'lost' | 'refund' | 'open';

export interface TicketTotals {
  count: number;
  waiting: number;
  won: number;
  lost: number;
  /** Ember on tickets still waiting for a result. */
  staked: number;
  /** Profit or loss of finished tickets: payout minus stake (a refund counts as zero). */
  net: number;
}

export function ticketTotals(bets: readonly SportsBet[]): TicketTotals {
  const totals: TicketTotals = { count: bets.length, waiting: 0, won: 0, lost: 0, staked: 0, net: 0 };
  for (const bet of bets) {
    const outcome = betOutcome(bet);
    if (outcome === 'open') { totals.waiting += 1; totals.staked += bet.amount; continue; }
    if (outcome === 'won') totals.won += 1;
    if (outcome === 'lost') totals.lost += 1;
    totals.net += bet.payout - bet.amount;
  }
  return totals;
}

const signed = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatEmber(Math.abs(value))} Ember`;
const when = (iso: string) => `${dayLabel(iso).toLowerCase()} ${formatKickoff(iso)}`;

/** The word on the badge and the money line under it. */
function ticketResult(bet: SportsBet): { tone: Tone; badge: string; money: string } {
  if (bet.status === 'won') return { tone: 'won', badge: 'Thắng', money: `Nhận ${formatEmber(bet.payout)} Ember` };
  if (bet.status === 'lost') return { tone: 'lost', badge: 'Thua', money: `Mất ${formatEmber(bet.amount)} Ember` };
  if (bet.status === 'cancelled') return bet.payout
    ? { tone: 'refund', badge: 'Hoàn vốn', money: `Hoàn ${formatEmber(bet.payout)} Ember` }
    : { tone: 'refund', badge: 'Đã hủy', money: 'Không trừ Ember' };
  return { tone: 'open', badge: bet.status === 'pending' ? 'Đang xử lý' : 'Chờ kết quả', money: `Nếu thắng nhận ${formatEmber(calculatePayout(bet.amount, bet.multiplier))} Ember` };
}

const matchName = (bet: SportsBet) => (bet.match ? `${bet.match.homeTeam} – ${bet.match.awayTeam}` : 'Trận đã dọn lịch');
const pickName = (bet: SportsBet) => (bet.match ? pickTitle({ key: bet.pickKey }, bet.match) : bet.pickKey);

/** Where the match stands, for a ticket: final series score with the maps, the live score, or the start time. */
function matchLine(bet: SportsBet): string | null {
  const match = bet.match;
  if (!match) return null;
  if (match.status === 'closed') {
    if (match.voided) return 'Trận bị hủy';
    const maps = match.esport?.maps?.filter(map => map.state === 'done') ?? [];
    return `Kết quả series ${match.scoreHome ?? '—'}–${match.scoreAway ?? '—'}${maps.length ? ` (${maps.map(map => `${map.name} ${map.home}–${map.away}`).join(', ')})` : ''}`;
  }
  const phase = matchPhase(match);
  if (phase === 'live') return `LIVE · ${match.scoreHome ?? 0}–${match.scoreAway ?? 0}`;
  if (phase === 'ended') return `Kết thúc ${match.scoreHome ?? 0}–${match.scoreAway ?? 0} · chờ kết quả`;
  return `Trận ${when(match.kickoff)}`;
}

/** One ticket in "Phiếu của tôi": the result badge first, then the match, the pick and the money. */
function TicketCard({ bet }: { bet: SportsBet }) {
  const match = bet.match;
  const result = ticketResult(bet);
  const open = result.tone === 'open';
  const competition = match?.esport ? `${match.esport.tournament}${match.esport.series ? ` · ${seriesShortName(match.esport.series)}` : ''}` : null;
  const line = matchLine(bet);
  const body = <>
    <header className="vlr-ticket__top">
      <span className="vlr-ticket__badge">{result.badge}</span>
      <time dateTime={bet.settledAt ?? bet.createdAt}>{bet.settledAt && !open ? `Có kết quả ${when(bet.settledAt)}` : `Đặt ${when(bet.createdAt)}`}</time>
    </header>
    <h3>{matchName(bet)}</h3>
    {competition && <span className="vlr-chip">{competition}</span>}
    <p className="vlr-ticket__pick">{bet.inPlay && <span className="vlr-chip vlr-chip--inplay">LIVE</span>}{pickName(bet)} <b>{formatOdds(bet.multiplier)}</b></p>
    {line && <p className="vlr-ticket__line">{line}</p>}
    <footer className="vlr-ticket__money">
      <span>Cược {formatEmber(bet.amount)} Ember</span>
      <strong className={open ? 'vlr-history__expect' : undefined}>{result.money}</strong>
    </footer>
  </>;
  return <article className="vlr-history__row vlr-ticket" data-status={bet.status} data-tone={result.tone}>
    {open && match ? <Link to={`/friends/sports/valorant${matchSearch(match.id)}`} className="vlr-history__link">{body}</Link> : <div className="vlr-ticket__body">{body}</div>}
  </article>;
}

/** Tickets of the last days at a glance: how many, won, lost, waiting, and the profit or loss. */
function Totals({ bets, days, compact = false }: { bets: readonly SportsBet[]; days: number; compact?: boolean }) {
  const totals = ticketTotals(bets);
  const tone = totals.net > 0 ? 'up' : totals.net < 0 ? 'down' : 'flat';
  return <dl className={`vlr-ledger${compact ? ' vlr-ledger--compact' : ''}`} aria-label={`Tổng kết ${days} ngày`}>
    <div><dt>Thắng</dt><dd data-tone="won">{totals.won}</dd></div>
    <div><dt>Thua</dt><dd data-tone="lost">{totals.lost}</dd></div>
    <div><dt>Chờ</dt><dd>{totals.waiting}</dd></div>
    <div className="vlr-ledger__net"><dt>Lãi/lỗ</dt><dd data-tone={tone}>{signed(totals.net)}</dd></div>
  </dl>;
}

/** "Phiếu của tôi": a week of tickets, waiting ones first, with their results. */
export function BetHistory({ bets, days }: { bets: SportsBet[]; days: number }) {
  if (!bets.length) return <div className="vlr-empty" role="status"><Icon name="list" /><h2>Chưa có phiếu cược Valorant</h2><p>Phiếu bạn đặt sẽ ở đây {days} ngày kể từ khi đặt hoặc có kết quả.</p></div>;
  const waiting = bets.filter(bet => betOutcome(bet) === 'open');
  const done = bets.filter(bet => betOutcome(bet) !== 'open')
    .sort((a, b) => Date.parse(b.settledAt ?? b.createdAt) - Date.parse(a.settledAt ?? a.createdAt));
  const staked = waiting.reduce((total, bet) => total + bet.amount, 0);
  return <div className="vlr-history">
    <section className="vlr-history__summary" aria-labelledby="vlr-history-summary">
      <header><h2 id="vlr-history-summary">{days} ngày qua</h2><span>{bets.length} phiếu</span></header>
      <Totals bets={bets} days={days} />
      <p className="vlr-note">Phiếu được giữ {days} ngày kể từ khi đặt hoặc có kết quả.</p>
    </section>
    {waiting.length > 0 && <section aria-labelledby="vlr-history-waiting">
      <header className="vlr-history__head"><h2 id="vlr-history-waiting">Đang chờ</h2><span>{waiting.length} phiếu · {formatEmber(staked)} Ember</span></header>
      <div className="vlr-history__list">{waiting.map(bet => <TicketCard key={bet.id} bet={bet} />)}</div>
    </section>}
    {done.length > 0 && <section aria-labelledby="vlr-history-done">
      <header className="vlr-history__head"><h2 id="vlr-history-done">Đã xong</h2><span>{done.length} phiếu</span></header>
      <div className="vlr-history__list">{done.map(bet => <TicketCard key={bet.id} bet={bet} />)}</div>
    </section>}
  </div>;
}

/** The newest tickets inside the bet slip column, so a placed bet and its result stay in sight. */
export function SlipHistory({ bets, days, limit = 6, onShowAll }: { bets: readonly SportsBet[]; days: number; limit?: number; onShowAll: () => void }) {
  if (!bets.length) return <p className="vlr-note vlr-slip__hint">Chưa có phiếu nào trong {days} ngày qua. Bấm vào một hệ số để đặt phiếu đầu tiên.</p>;
  // Newest first by placing time, as the server sends them.
  const latest = bets.slice(0, limit);
  return <div className="vlr-slip__history">
    <Totals bets={bets} days={days} compact />
    <ul className="vlr-mini-list" aria-label={`Phiếu ${days} ngày qua`}>
      {latest.map(bet => {
        const result = ticketResult(bet);
        return <li key={bet.id} className="vlr-mini" data-tone={result.tone}>
          <div className="vlr-mini__main">
            <strong>{matchName(bet)}</strong>
            <span>{bet.inPlay ? 'LIVE · ' : ''}{pickName(bet)} · {formatOdds(bet.multiplier)} · {formatEmber(bet.amount)} Ember</span>
          </div>
          <div className="vlr-mini__result">
            <span className="vlr-mini__badge">{result.badge}</span>
            {/* What the ticket moved the balance by once settled: the payout received, the stake lost, the stake back. */}
            {result.tone !== 'open' && <small>{result.tone === 'won' ? `+${formatEmber(bet.payout)}` : result.tone === 'lost' ? `−${formatEmber(bet.amount)}` : bet.payout ? `Hoàn ${formatEmber(bet.payout)}` : ''}</small>}
          </div>
        </li>;
      })}
    </ul>
    <button type="button" className="vlr-btn vlr-btn--ghost vlr-slip__all" onClick={onShowAll}>Xem tất cả {bets.length} phiếu</button>
  </div>;
}
