import { Link } from 'react-router-dom';
import { formatKickoff } from '../sports/presentation';
import type { SportsMatch, SportsOdd } from '../sports/types';
import { OddCell, TeamLogo, useMatchClock, useOddsMoves } from './ValorantParts';
import { bettableOdds, closingSoon, dayLabel, lineLabel, liveMapLabel, mainColumns, marketCount, matchPhase } from './valorantPresentation';

interface ValorantMatchRowProps {
  match: SportsMatch;
  selectedKey: string | null;
  busy: boolean;
  onPick: (match: SportsMatch, odd: SportsOdd, button: HTMLButtonElement) => void;
}

/** Search part of the link that opens a match page, kept on the current league path. */
export const matchSearch = (matchId: string) => `?m=${encodeURIComponent(matchId)}`;

/**
 * One match as a list row, the way 1xBet lists esports: status and teams on the left, then the main prices in fixed
 * columns (1, 2, Tài, Xỉu, Chấp 1, Chấp 2) and "+N" for every market on the match page. Narrow screens keep 1 and 2.
 */
export function ValorantMatchRow({ match, selectedKey, busy, onPick }: ValorantMatchRowProps) {
  useMatchClock(match.kickoff, match.liveOddsAt);
  const phase = matchPhase(match);
  const info = match.esport;
  // Prices on show: in-play ones while the match runs. They lock (but stay visible) when no ticket can be taken.
  const shown = phase === 'live' ? match.liveOdds ?? [] : match.odds;
  const locked = bettableOdds(match).length === 0;
  const columns = mainColumns(shown);
  const moves = useOddsMoves(shown);
  const count = marketCount(shown);
  const soon = closingSoon(match);
  const live = phase === 'live';
  const cell = (odd: SportsOdd | null, label: string, ariaLabel: string, col: string) => <OddCell key={col} col={col} odd={odd} label={label}
    ariaLabel={ariaLabel} pressed={!!odd && selectedKey === odd.key} locked={locked} busy={busy} move={odd ? moves.get(odd.key) : undefined}
    onPick={(picked, button) => onPick(match, picked, button)} />;
  const totalLine = columns.over ? lineLabel(columns.over.key) : '';

  return <article className="vlr-row" data-phase={phase} aria-label={`${match.homeTeam} gặp ${match.awayTeam}`}>
    <Link to={{ search: matchSearch(match.id) }} className="vlr-row__info" aria-label={`${match.homeTeam} gặp ${match.awayTeam}, xem tất cả kèo`}>
      <span className="vlr-row__status">
        {live
          ? <><em className="vlr-live vlr-live--tiny"><i aria-hidden="true" />LIVE</em><span className="vlr-row__map">{liveMapLabel(match)}</span></>
          : <time dateTime={match.kickoff} title="Giờ Việt Nam">{dayLabel(match.kickoff)} {formatKickoff(match.kickoff)}</time>}
        {info?.bestOf ? <span className="vlr-row__format">BO{info.bestOf}</span> : null}
        {soon && <em className="vlr-chip vlr-chip--soon">Sắp khóa</em>}
      </span>
      {(['home', 'away'] as const).map(side => <span className="vlr-row__team" key={side}>
        <TeamLogo name={side === 'home' ? match.homeTeam : match.awayTeam} tag={(side === 'home' ? info?.homeTag : info?.awayTag) ?? ''} logo={(side === 'home' ? info?.homeLogo : info?.awayLogo) ?? ''} />
        <span className="vlr-row__name">{side === 'home' ? match.homeTeam : match.awayTeam}</span>
        {live && <b className="vlr-row__score">{(side === 'home' ? match.scoreHome : match.scoreAway) ?? 0}</b>}
      </span>)}
    </Link>
    <div className="vlr-row__odds" role="group" aria-label="Hệ số chính">
      {cell(columns.home, '1', `${match.homeTeam} thắng series`, 'w1')}
      {cell(columns.away, '2', `${match.awayTeam} thắng series`, 'w2')}
      {cell(columns.over, `Tài ${totalLine}`.trim(), `Tài ${totalLine} map`, 'over')}
      {cell(columns.under, `Xỉu ${totalLine}`.trim(), `Xỉu ${totalLine} map`, 'under')}
      {cell(columns.handicapHome, columns.handicapHome ? lineLabel(columns.handicapHome.key) : 'Chấp 1', `${match.homeTeam} chấp ${columns.handicapHome ? lineLabel(columns.handicapHome.key) : ''}`, 'h1')}
      {cell(columns.handicapAway, columns.handicapAway ? lineLabel(columns.handicapAway.key) : 'Chấp 2', `${match.awayTeam} chấp ${columns.handicapAway ? lineLabel(columns.handicapAway.key) : ''}`, 'h2')}
    </div>
    <Link to={{ search: matchSearch(match.id) }} className="vlr-row__more" aria-label={`Tất cả ${count} kèo của ${match.homeTeam} gặp ${match.awayTeam}`}>+{count}</Link>
  </article>;
}
