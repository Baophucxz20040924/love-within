import { useEffect, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { formatOdds } from '../sports/presentation';
import type { SportsMapScore, SportsOdd } from '../sports/types';
import { LIVE_TTL_MS, LOCK_LEAD_MS, oddsMoves, type OddsMove } from './valorantPresentation';

/** Price-change arrows stay on screen this long after a refresh. */
const MOVE_FLASH_MS = 6_000;

export const hasPrice = (odd: SportsOdd) => Number.isFinite(odd.multiplier) && odd.multiplier >= 1.01;

/** Which prices moved on the last refresh, cleared after a few seconds. The book is compared by content. */
export function useOddsMoves(book: readonly SportsOdd[]): Map<string, OddsMove> {
  const [moves, setMoves] = useState<Map<string, OddsMove>>(() => new Map());
  const previous = useRef(book);
  const key = book.map(odd => `${odd.key}=${odd.multiplier}`).join(',');
  useEffect(() => {
    const changed = oddsMoves(previous.current, book);
    previous.current = book;
    if (!changed.size) return;
    setMoves(changed);
    const timer = window.setTimeout(() => setMoves(new Map()), MOVE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return moves;
}

/** Re-render when betting closes, when the match starts, and when in-play prices age past their limit; once a minute for the countdown. */
export function useMatchClock(kickoff: string, liveOddsAt: string | null | undefined): void {
  const [, tick] = useState(0);
  useEffect(() => {
    const start = Date.parse(kickoff);
    const liveExpiry = liveOddsAt ? Date.parse(liveOddsAt) + LIVE_TTL_MS : NaN;
    const waits = [start - LOCK_LEAD_MS - 30 * 60_000, start - LOCK_LEAD_MS, start, liveExpiry].map(at => at - Date.now()).filter(ms => ms > 0 && Number.isFinite(ms));
    const timers = waits.map(ms => window.setTimeout(() => tick(value => value + 1), Math.min(ms + 1, 2 ** 31 - 1)));
    const minute = start > Date.now() ? window.setInterval(() => tick(value => value + 1), 60_000) : null;
    return () => { timers.forEach(window.clearTimeout); if (minute !== null) window.clearInterval(minute); };
  }, [kickoff, liveOddsAt]);
}

export function TeamLogo({ name, tag, logo, size = 'small' }: { name: string; tag: string; logo: string; size?: 'small' | 'large' }) {
  // A logo that fails to load (or is missing) falls back to the short tag, so a row never shows a broken image.
  const [failed, setFailed] = useState(false);
  return <span className={`vlr-logo vlr-logo--${size}`} aria-hidden="true">
    {logo && !failed
      ? <img src={logo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      : <b>{(tag || name.slice(0, 3)).toUpperCase()}</b>}
  </span>;
}

interface OddCellProps {
  odd: SportsOdd | null;
  /** Small text above the price: "1", "Tài 2,5", or the team name on the match page. */
  label?: string;
  ariaLabel: string;
  pressed: boolean;
  /** No ticket can be taken on the match right now. */
  locked: boolean;
  busy: boolean;
  move?: OddsMove;
  onPick: (odd: SportsOdd, button: HTMLButtonElement) => void;
  wide?: boolean;
  /** Column name, so narrow screens can hide the secondary columns of a list row. */
  col?: string;
}

/** One price, 1xBet style: a flat button with the price in the middle, a lock when the market is closed. */
export function OddCell({ odd, label, ariaLabel, pressed, locked, busy, move, onPick, wide, col }: OddCellProps) {
  const className = `vlr-cell${wide ? ' vlr-cell--wide' : ''}`;
  if (!odd || !hasPrice(odd)) return <span className={`${className} vlr-cell--empty`} data-col={col} aria-hidden="true">{label && <small>{label}</small>}<strong>—</strong></span>;
  if (locked) return <span className={`${className} vlr-cell--locked`} data-col={col} role="img" aria-label={`${ariaLabel}, đã khóa`}>{label && <small>{label}</small>}<Icon name="lock" size={14} /></span>;
  return <button type="button" className={className} data-col={col} aria-pressed={pressed} aria-label={`${ariaLabel}, hệ số ${formatOdds(odd.multiplier)}`}
    data-move={move} disabled={busy} onClick={event => onPick(odd, event.currentTarget)}>
    {label && <small>{label}</small>}
    <strong>{formatOdds(odd.multiplier)}{move && <Icon name={move === 'up' ? 'arrowUpRight' : 'arrowDownLeft'} size={12} />}</strong>
  </button>;
}

/** Round score of every map, from vlr.gg: the map in play marked LIVE, finished maps with the winner in bold. */
export function MapScores({ maps, home, away }: { maps: readonly SportsMapScore[]; home: string; away: string }) {
  if (!maps.length) return null;
  return <ol className="vlr-maps" aria-label="Tỉ số round từng map">
    {maps.map((map, index) => <li key={`${index}-${map.name}`} data-state={map.state}
      aria-label={map.state === 'upcoming' ? `Map ${index + 1} ${map.name}, chưa đá` : `Map ${index + 1} ${map.name}, ${home} ${map.home}, ${away} ${map.away}${map.state === 'live' ? ', LIVE' : ''}`}>
      <span className="vlr-maps__name"><b>Map {index + 1}</b> {map.name}</span>
      {map.state === 'upcoming'
        ? <span className="vlr-maps__score vlr-maps__score--muted">—</span>
        : <span className="vlr-maps__score">
          <b className={map.state === 'done' && map.home > map.away ? 'is-won' : undefined}>{map.home}</b>
          <i>–</i>
          <b className={map.state === 'done' && map.away > map.home ? 'is-won' : undefined}>{map.away}</b>
        </span>}
      {map.state === 'live' ? <em className="vlr-live vlr-live--tiny"><i aria-hidden="true" />LIVE</em> : <span aria-hidden="true" />}
    </li>)}
  </ol>;
}
