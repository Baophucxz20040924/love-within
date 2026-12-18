import { useEffect, useId, useReducer, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { calculatePayout, formatEmber, formatKickoff, formatOdds } from '../sports/presentation';
import type { SportsMapScore, SportsMatch, SportsOdd } from '../sports/types';
import {
  LIVE_TTL_MS, LOCK_LEAD_MS, bettableOdds, closingSoon, countdown, dayLabel, mapPips, marketGroups, matchPhase, oddsMoves, pickTitle,
  stakePresets, type OddsMove,
} from './valorantPresentation';

interface ValorantMatchCardProps {
  match: SportsMatch;
  selected: SportsOdd | null;
  amount: string;
  ember: number;
  busy: boolean;
  onSelect: (odd: SportsOdd | null) => void;
  onAmount: (value: string) => void;
  onConfirm: () => void;
}

const MAX_STAKE = 1_000_000;
/** Price-change arrows stay on screen this long after a refresh. */
const MOVE_FLASH_MS = 6_000;
const hasPrice = (odd: SportsOdd) => Number.isFinite(odd.multiplier) && odd.multiplier >= 1.01;
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const cardDomId = (matchId: string) => `vlr-match-${matchId}`;

function Logo({ name, tag, logo }: { name: string; tag: string; logo: string }) {
  // A logo that fails to load (or is missing) falls back to the short tag, so a card never shows a broken image.
  const [failed, setFailed] = useState(false);
  return <span className="vlr-team__badge" aria-hidden="true">
    {logo && !failed
      ? <img src={logo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      : <b>{tag || name.slice(0, 3).toUpperCase()}</b>}
  </span>;
}

function Pips({ bestOf, won }: { bestOf: number | null; won: number | null }) {
  return <span className="vlr-pips" aria-hidden="true">
    {mapPips(bestOf, won).map((filled, index) => <i key={index} className={filled ? 'is-won' : undefined} />)}
  </span>;
}

function Price({ odd, move }: { odd: SportsOdd; move: OddsMove | undefined }) {
  return <strong className="vlr-odd__price" data-move={move}>
    {hasPrice(odd) ? `×${formatOdds(odd.multiplier)}` : '—'}
    {move && <Icon name={move === 'up' ? 'arrowUpRight' : 'arrowDownLeft'} size={14} />}
  </strong>;
}

/** Round score of every map, from vlr.gg: the map in play first in red, finished maps with the winner in bold. */
function MapScores({ maps, home, away }: { maps: readonly SportsMapScore[]; home: string; away: string }) {
  if (!maps.length) return null;
  return <ol className="vlr-maps" aria-label="Tỉ số round từng map">
    {maps.map((map, index) => <li key={`${index}-${map.name}`} data-state={map.state}
      aria-label={map.state === 'upcoming' ? `Map ${index + 1} ${map.name}, chưa đá` : `Map ${index + 1} ${map.name}, ${home} ${map.home}, ${away} ${map.away}${map.state === 'live' ? ', đang đá' : ''}`}>
      <span className="vlr-maps__name"><b>Map {index + 1}</b> {map.name}</span>
      {map.state === 'upcoming'
        ? <span className="vlr-maps__score vlr-maps__score--muted">—</span>
        : <span className="vlr-maps__score">
          <b className={map.state === 'done' && map.home > map.away ? 'is-won' : undefined}>{map.home}</b>
          <i>–</i>
          <b className={map.state === 'done' && map.away > map.home ? 'is-won' : undefined}>{map.away}</b>
        </span>}
      {map.state === 'live' && <em className="vlr-maps__live">Đang đá</em>}
    </li>)}
  </ol>;
}

export function ValorantMatchCard({ match, selected, amount, ember, busy, onSelect, onAmount, onConfirm }: ValorantMatchCardProps) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [, recheck] = useReducer((tick: number) => tick + 1, 0);
  const info = match.esport;
  const phase = matchPhase(match);
  // The prices this card takes tickets on right now: pre-match before the lock, in-play while the match runs.
  const book = bettableOdds(match);
  const locked = book.length === 0;
  const soon = closingSoon(match);
  const groups = marketGroups(book);
  const winner = groups.find(group => group.id === 'winner');
  const extras = groups.filter(group => group.id !== 'winner');
  const extraCount = extras.reduce((total, group) => total + group.rows.length * 2, 0);
  // The series winner is bet from the team blocks; the other markets fold away on phones so a card stays short.
  const [expanded, setExpanded] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches);
  const [moves, setMoves] = useState<Map<string, OddsMove>>(() => new Map());
  const previousBook = useRef(book);
  const [repriced, setRepriced] = useState<{ from: number; to: number } | null>(null);

  // Re-render when the market is about to close, when it closes (five minutes before the start), when the match
  // starts, and when in-play prices age past their limit.
  useEffect(() => {
    const start = Date.parse(match.kickoff);
    const liveExpiry = match.liveOddsAt ? Date.parse(match.liveOddsAt) + LIVE_TTL_MS : NaN;
    const waits = [start - LOCK_LEAD_MS - 30 * 60_000, start - LOCK_LEAD_MS, start, liveExpiry].map(at => at - Date.now()).filter(ms => ms > 0 && Number.isFinite(ms));
    const timers = waits.map(ms => window.setTimeout(recheck, Math.min(ms + 1, 2 ** 31 - 1)));
    // The countdown text changes every minute while the match is upcoming.
    if (start > Date.now()) timers.push(window.setInterval(recheck, 60_000));
    return () => timers.forEach(timer => { window.clearTimeout(timer); window.clearInterval(timer); });
  }, [match.kickoff, match.liveOddsAt]);

  // Arrow up or down next to a price that changed on the last refresh. The book is rebuilt on every render, so the
  // effect runs on its content.
  const bookKey = book.map(odd => `${odd.key}=${odd.multiplier}`).join(',');
  useEffect(() => {
    const changed = oddsMoves(previousBook.current, book);
    previousBook.current = book;
    if (!changed.size) return;
    setMoves(changed);
    const timer = window.setTimeout(() => setMoves(new Map()), MOVE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [bookKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = selected && book.find(odd => odd.key === selected.key);
  // In play the price moves every minute: follow it in the open form and say so, instead of closing the form.
  useEffect(() => {
    if (phase !== 'live' || !selected || !current || current.multiplier === selected.multiplier) return;
    setRepriced({ from: selected.multiplier, to: current.multiplier });
    onSelect(current);
  }, [phase, selected, current, onSelect]);
  const selectedKey = selected?.key ?? null;
  useEffect(() => { if (!selectedKey) setRepriced(null); else form.current?.focus(); }, [selectedKey]);
  useEffect(() => { if (locked && selected) onSelect(null); }, [locked, onSelect, selected]);
  // A pick chosen inside the folded markets must be visible.
  useEffect(() => { if (selected && !['home', 'away'].includes(selected.key)) setExpanded(true); }, [selected]);

  const quoteChanged = selected !== null && (!current || !hasPrice(current) || current.multiplier !== selected.multiplier);
  const stake = /^\d+$/.test(amount) ? Number(amount) : 0;
  const validStake = Number.isSafeInteger(stake) && stake >= 1 && stake <= MAX_STAKE;
  const insufficient = validStake && stake > ember;
  const amountError = amount === '' ? null
    : !validStake ? `Nhập số nguyên từ 1 đến ${formatEmber(MAX_STAKE)} Ember.`
    : insufficient ? `Bạn chỉ có ${formatEmber(ember)} Ember.` : null;
  const payout = selected && hasPrice(selected) && validStake ? calculatePayout(stake, selected.multiplier) : null;
  const ready = !busy && !locked && !quoteChanged && validStake && !insufficient;
  const showScore = phase !== 'upcoming';
  const presets = stakePresets(ember, MAX_STAKE);

  function cancel() {
    onSelect(null);
    trigger.current?.focus();
  }

  function choose(odd: SportsOdd, pressed: boolean, button: HTMLButtonElement) {
    if (!bettableOdds(match).some(item => item.key === odd.key)) { recheck(); return; }
    trigger.current = button;
    onSelect(pressed ? null : odd);
  }

  function renderOdd(odd: SportsOdd) {
    const pressed = selected?.key === odd.key && !quoteChanged;
    return <button key={odd.key} type="button" className="vlr-odd" aria-pressed={pressed}
      disabled={busy || locked || !hasPrice(odd)} onClick={event => choose(odd, pressed, event.currentTarget)}>
      <span className="vlr-odd__label">{pickTitle(odd, match)}</span>
      <Price odd={odd} move={moves.get(odd.key)} />
    </button>;
  }

  /** A team block. With an open winner market it is the button that backs that team to win the series. */
  function renderTeam(side: 'home' | 'away') {
    const name = side === 'home' ? match.homeTeam : match.awayTeam;
    const tag = side === 'home' ? info?.homeTag : info?.awayTag;
    const logo = side === 'home' ? info?.homeLogo : info?.awayLogo;
    const won = side === 'home' ? match.scoreHome : match.scoreAway;
    const odd = winner?.rows[0]?.odds.find(item => item.key === side);
    const body = <>
      <Logo name={name} tag={tag ?? ''} logo={logo ?? ''} />
      <span className="vlr-team__name">{name}</span>
      {showScore && <Pips bestOf={info?.bestOf ?? null} won={won} />}
    </>;
    if (!odd || locked) return <div className={`vlr-team vlr-team--${side}`}>{body}</div>;
    const pressed = selected?.key === odd.key && !quoteChanged;
    return <button type="button" className={`vlr-team vlr-team--${side} vlr-team--pick`} aria-pressed={pressed}
      aria-label={`${name}, thắng series, hệ số ${formatOdds(odd.multiplier)}`}
      disabled={busy || !hasPrice(odd)} onClick={event => choose(odd, pressed, event.currentTarget)}>
      {body}
      <Price odd={odd} move={moves.get(odd.key)} />
    </button>;
  }

  return <article className="vlr-card" id={cardDomId(match.id)} data-phase={phase} aria-labelledby={`${id}-teams`}>
    <header className="vlr-card__top">
      <time dateTime={match.kickoff} title="Giờ Việt Nam">{formatKickoff(match.kickoff)}</time>
      {phase === 'upcoming' && <span className="vlr-card__when">{dayLabel(match.kickoff)}{countdown(match.kickoff) ? ` · ${countdown(match.kickoff)}` : ''}</span>}
      <span className="vlr-card__tags">
        {info?.bestOf ? <span className="vlr-chip vlr-chip--strong">BO{info.bestOf}</span> : null}
        {info?.stage ? <span className="vlr-chip">{info.stage}</span> : null}
        {phase === 'live' && <span className="vlr-live" role="status"><i aria-hidden="true" />LIVE</span>}
        {phase === 'final' && <span className="vlr-chip vlr-chip--final">Kết thúc</span>}
        {soon && <span className="vlr-chip vlr-chip--soon" role="status">Sắp khóa cược</span>}
      </span>
    </header>

    <h2 className="vlr-versus" id={`${id}-teams`}>
      <span className="vlr-sr">{match.homeTeam} gặp {match.awayTeam}</span>
      {renderTeam('home')}
      <span className="vlr-versus__mid" aria-hidden={!showScore}>
        {showScore
          ? <span className="vlr-score" aria-label={`Tỉ số map ${match.scoreHome ?? 0} ${match.scoreAway ?? 0}`}><b>{match.scoreHome ?? 0}</b><i>:</i><b>{match.scoreAway ?? 0}</b></span>
          : <span className="vlr-vs">VS</span>}
        {!locked && winner && <span className="vlr-versus__hint">Thắng series</span>}
      </span>
      {renderTeam('away')}
    </h2>

    {showScore && <MapScores maps={info?.maps ?? []} home={match.homeTeam} away={match.awayTeam} />}

    {phase === 'live' && !locked && match.liveOddsAt && <p className="vlr-note vlr-note--live">
      <i aria-hidden="true" />Cược trong trận · hệ số lúc {clock.format(new Date(match.liveOddsAt))}
    </p>}
    {phase === 'live' && locked && <p className="vlr-note">Đang chờ hệ số trong trận.</p>}
    {phase === 'upcoming' && locked && <p className="vlr-note">Cược đóng trước giờ đấu 5 phút, mở lại khi trận bắt đầu.</p>}

    {!locked && extras.length > 0 && <div className="vlr-markets">
      <button type="button" className="vlr-more" aria-expanded={expanded} aria-controls={`${id}-extras`} onClick={() => setExpanded(value => !value)}>
        <span>{extras.map(group => group.title).join(' · ')}</span>
        <span className="vlr-more__count">{extraCount} cửa</span>
        <Icon name="chevronRight" size={18} />
      </button>
      <div id={`${id}-extras`} className="vlr-extras" hidden={!expanded}>
        {extras.map(group => <section className={`vlr-market vlr-market--${group.id}`} key={group.id} aria-labelledby={`${id}-${group.id}`}>
          <h3 id={`${id}-${group.id}`}>{group.title}</h3>
          {group.rows.map(row => <div className="vlr-market__row" role="group" aria-label={row.label ? `${group.title} ${row.label}` : group.title} key={row.id}>
            {row.odds.map(odd => renderOdd(odd))}
          </div>)}
        </section>)}
      </div>
    </div>}

    {selected && !locked && <form ref={form} className="vlr-confirm" aria-labelledby={`${id}-confirm`} aria-busy={busy} tabIndex={-1} noValidate
      onSubmit={event => {
        event.preventDefault();
        if (!bettableOdds(match).length) { recheck(); return; }
        if (ready) onConfirm();
      }}
      onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); cancel(); } }}>
      <div className="vlr-confirm__quote">
        <div>
          <h3 id={`${id}-confirm`}>{phase === 'live' ? 'Xác nhận cược trong trận' : 'Xác nhận cược'}</h3>
          <strong>{pickTitle(selected, match)}</strong>
        </div>
        <span className="vlr-confirm__price">×{formatOdds(selected.multiplier)}</span>
      </div>
      {repriced && <p className="vlr-note vlr-note--warn" role="status">Hệ số vừa cập nhật ×{formatOdds(repriced.from)} → ×{formatOdds(repriced.to)}.</p>}
      {quoteChanged && <p className="vlr-note vlr-note--warn" role="status">Hệ số đã thay đổi hoặc cửa cược đã đóng. Hãy chọn lại.</p>}
      <div className="vlr-confirm__stake">
        <div className="vlr-field">
          <label htmlFor={`${id}-amount`}>Số Ember</label>
          <input id={`${id}-amount`} type="text" inputMode="numeric" autoComplete="off" value={amount}
            disabled={busy || quoteChanged} aria-invalid={!!amountError} aria-describedby={amountError ? `${id}-amount-error` : undefined}
            onChange={event => onAmount(event.currentTarget.value)} />
          {amountError && <p className="vlr-note vlr-note--warn" id={`${id}-amount-error`}>{amountError}</p>}
        </div>
        <div className="vlr-confirm__payout">
          <span>Nếu thắng</span>
          <output htmlFor={`${id}-amount`}>{payout === null ? '—' : `${formatEmber(payout)} Ember`}</output>
          <small>{validStake && !insufficient ? `Còn lại ${formatEmber(ember - stake)} Ember` : 'Gồm tiền cược'}</small>
        </div>
      </div>
      {presets.length > 0 && <div className="vlr-presets" role="group" aria-label="Chọn nhanh mức cược">
        {presets.map(preset => <button type="button" key={preset.label} disabled={busy || quoteChanged} aria-pressed={stake === preset.value}
          onClick={() => onAmount(String(preset.value))}>{preset.label}</button>)}
      </div>}
      <div className="vlr-confirm__actions">
        <button type="button" className="vlr-btn vlr-btn--ghost" disabled={busy} onClick={cancel}>Hủy</button>
        <button type="submit" className="vlr-btn" disabled={!ready}>{busy ? 'Đang đặt cược…' : 'Đặt cược'}</button>
      </div>
    </form>}
  </article>;
}
