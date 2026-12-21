import { Link } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { formatKickoff } from '../sports/presentation';
import type { SportsMatch, SportsOdd } from '../sports/types';
import { MapScores, OddCell, TeamLogo, useMatchClock, useOddsMoves } from './ValorantParts';
import { bettableOdds, countdown, dayLabel, detailSections, liveMapLabel, matchPhase, outcomeLabel, seriesShortName } from './valorantPresentation';

interface ValorantMatchDetailProps {
  match: SportsMatch;
  selectedKey: string | null;
  busy: boolean;
  onPick: (match: SportsMatch, odd: SportsOdd, button: HTMLButtonElement) => void;
}

const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** One match with every market, the page behind "+N": a scoreboard, then one block per market. */
export function ValorantMatchDetail({ match, selectedKey, busy, onPick }: ValorantMatchDetailProps) {
  useMatchClock(match.kickoff, match.liveOddsAt);
  const phase = matchPhase(match);
  const info = match.esport;
  // Markets on show: in-play ones while the match runs, pre-match ones before; none once it has ended.
  const shown = phase === 'live' ? match.liveOdds ?? [] : phase === 'upcoming' ? match.odds : [];
  const locked = bettableOdds(match).length === 0;
  const sections = detailSections(shown);
  const moves = useOddsMoves(shown);
  const meta = [info?.tournament, info?.series ? seriesShortName(info.series) : '', info?.stage, info?.bestOf ? `BO${info.bestOf}` : ''].filter(Boolean).join(' · ');

  return <section className="vlr-detail" aria-labelledby="vlr-detail-title">
    <Link to={{ search: '' }} className="vlr-detail__back"><Icon name="chevronLeft" size={18} />Tất cả trận</Link>
    <header className="vlr-scoreboard" data-phase={phase}>
      <p className="vlr-scoreboard__meta">{meta}</p>
      <h2 className="vlr-scoreboard__teams" id="vlr-detail-title">
        <span className="vlr-scoreboard__team">
          <TeamLogo name={match.homeTeam} tag={info?.homeTag ?? ''} logo={info?.homeLogo ?? ''} size="large" />
          <span>{match.homeTeam}</span>
        </span>
        <span className="vlr-scoreboard__mid">
          {phase === 'upcoming'
            ? <><time dateTime={match.kickoff}>{formatKickoff(match.kickoff)}</time><small>{dayLabel(match.kickoff)}{countdown(match.kickoff) ? ` · ${countdown(match.kickoff)}` : ''}</small></>
            : <><span className="vlr-score" aria-label={`Tỉ số map ${match.scoreHome ?? 0} ${match.scoreAway ?? 0}`}><b>{match.scoreHome ?? 0}</b><i>:</i><b>{match.scoreAway ?? 0}</b></span>
              {phase === 'live' ? <small><em className="vlr-live vlr-live--tiny"><i aria-hidden="true" />LIVE</em> {liveMapLabel(match)}</small> : <small>{phase === 'ended' ? 'Kết thúc · chờ kết quả' : 'Kết thúc'}</small>}</>}
        </span>
        <span className="vlr-scoreboard__team">
          <TeamLogo name={match.awayTeam} tag={info?.awayTag ?? ''} logo={info?.awayLogo ?? ''} size="large" />
          <span>{match.awayTeam}</span>
        </span>
      </h2>
      {phase !== 'upcoming' && <MapScores maps={info?.maps ?? []} home={match.homeTeam} away={match.awayTeam} />}
      {phase === 'live' && !locked && match.liveOddsAt && <p className="vlr-note vlr-note--live"><i aria-hidden="true" />Cược trong trận · hệ số lúc {clock.format(new Date(match.liveOddsAt))}</p>}
      {locked && <p className="vlr-note">{phase === 'live' ? 'Đang chờ hệ số trong trận.' : phase === 'upcoming' ? 'Cược đóng trước giờ đấu 5 phút, mở lại khi trận bắt đầu.' : phase === 'ended' ? 'Trận đã kết thúc. Phiếu được quyết toán khi Polymarket chốt kết quả.' : 'Trận đã kết thúc.'}</p>}
    </header>

    {sections.length === 0 && phase !== 'ended' && phase !== 'final' && <p className="vlr-empty vlr-empty--slim">Chưa có kèo cho trận này.</p>}
    {sections.map(section => <section className="vlr-market-block" key={section.id} aria-labelledby={`vlr-market-${section.id}`}>
      <h3 id={`vlr-market-${section.id}`}>{section.title}</h3>
      {section.rows.map(row => <div className="vlr-market-block__row" role="group" aria-label={section.title} key={row.id}>
        {row.odds.map(odd => <OddCell key={odd.key} wide odd={odd} label={outcomeLabel(odd, match)} ariaLabel={`${section.title}: ${outcomeLabel(odd, match)}`}
          pressed={selectedKey === odd.key} locked={locked} busy={busy} move={moves.get(odd.key)} onPick={(picked, button) => onPick(match, picked, button)} />)}
      </div>)}
    </section>)}
  </section>;
}
