import { useEffect, useId, useReducer, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { calculatePayout, formatEmber, formatKickoff, formatOdds } from '../sports/presentation';
import type { SportsBet, SportsMatch, SportsOdd } from '../sports/types';
import {
  LOCK_LEAD_MS, closingSoon, countdown, dayLabel, mapPips, marketGroups, matchPhase, oddsMoves, pickTitle, stakePresets, valorantLocked,
  type OddsMove,
} from './valorantPresentation';

interface ValorantMatchCardProps {
  match: SportsMatch;
  selected: SportsOdd | null;
  amount: string;
  ember: number;
  busy: boolean;
  /** The player's tickets on this match that are still waiting for a result. */
  myBets: readonly SportsBet[];
  onSelect: (odd: SportsOdd | null) => void;
  onAmount: (value: string) => void;
  onConfirm: () => void;
}

const MAX_STAKE = 1_000_000;
/** Price-change arrows stay on screen this long after a refresh. */
const MOVE_FLASH_MS = 6_000;
const hasPrice = (odd: SportsOdd) => Number.isFinite(odd.multiplier) && odd.multiplier >= 1.01;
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

export function ValorantMatchCard({ match, selected, amount, ember, busy, myBets, onSelect, onAmount, onConfirm }: ValorantMatchCardProps) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [, recheck] = useReducer((tick: number) => tick + 1, 0);
  const info = match.esport;
  const phase = matchPhase(match);
  const locked = valorantLocked(match);
  const soon = closingSoon(match);
  const groups = marketGroups(match.odds);
  const winner = groups.find(group => group.id === 'winner');
  const extras = groups.filter(group => group.id !== 'winner');
  const extraCount = extras.reduce((total, group) => total + group.rows.length * 2, 0);
  // The series winner is bet from the team blocks; the other markets fold away on phones so a card stays short.
  const [expanded, setExpanded] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches);
  const [moves, setMoves] = useState<Map<string, OddsMove>>(() => new Map());
  const previousOdds = useRef(match.odds);
  const [liveMoves, setLiveMoves] = useState<Map<string, OddsMove>>(() => new Map());
  const previousLive = useRef(match.liveOdds ?? []);
  const liveOdds = match.liveOdds ?? [];
  const liveWinner = phase === 'live' ? liveOdds.filter(odd => odd.key === 'home' || odd.key === 'away') : [];
  const liveExtras = phase === 'live' ? marketGroups(liveOdds).filter(group => group.id !== 'winner') : [];

  // Re-render when the market is about to close, when it closes (five minutes before the start) and when the match starts.
  useEffect(() => {
    const start = Date.parse(match.kickoff);
    const waits = [start - LOCK_LEAD_MS - 30 * 60_000 - Date.now(), start - LOCK_LEAD_MS - Date.now(), start - Date.now()].filter(ms => ms > 0 && Number.isFinite(ms));
    const timers = waits.map(ms => window.setTimeout(recheck, Math.min(ms + 1, 2 ** 31 - 1)));
    // The countdown text changes every minute while the match is upcoming.
    if (start > Date.now()) timers.push(window.setInterval(recheck, 60_000));
    return () => timers.forEach(timer => { window.clearTimeout(timer); window.clearInterval(timer); });
  }, [match.kickoff]);

  // Arrow up or down next to a price that changed on the last refresh.
  useEffect(() => {
    const changed = oddsMoves(previousOdds.current, match.odds);
    previousOdds.current = match.odds;
    if (!changed.size) return;
    setMoves(changed);
    const timer = window.setTimeout(() => setMoves(new Map()), MOVE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [match.odds]);

  // The same for the in-play prices, which move every minute while the match runs.
  useEffect(() => {
    const current = match.liveOdds ?? [];
    const changed = oddsMoves(previousLive.current, current);
    previousLive.current = current;
    if (!changed.size) return;
    setLiveMoves(changed);
    const timer = window.setTimeout(() => setLiveMoves(new Map()), MOVE_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [match.liveOdds]);

  useEffect(() => { if (selected) form.current?.focus(); }, [selected]);
  useEffect(() => { if (locked && selected) onSelect(null); }, [locked, onSelect, selected]);
  // A pick chosen inside the folded markets (for example from a ticket link) must be visible.
  useEffect(() => { if (selected && !['home', 'away'].includes(selected.key)) setExpanded(true); }, [selected]);

  const current = selected && match.odds.find(odd => odd.key === selected.key);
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
    if (valorantLocked(match)) { recheck(); return; }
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

  return <article className="vlr-card" id={cardDomId(match.id)} data-phase={phase} data-mine={myBets.length > 0 || undefined} aria-labelledby={`${id}-teams`}>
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

    {myBets.length > 0 && <ul className="vlr-mine" aria-label="Phiếu của bạn ở trận này">
      {myBets.slice(0, 2).map(bet => <li key={bet.id}><Icon name="check" size={14} />Đã cược {pickTitle({ key: bet.pickKey }, match)} · {formatEmber(bet.amount)} Ember</li>)}
      {myBets.length > 2 && <li>+{myBets.length - 2} phiếu nữa</li>}
    </ul>}

    {phase === 'live' && <p className="vlr-note">Trận đang diễn ra. Cược đã đóng.</p>}
    {phase === 'live' && liveWinner.length > 0 && <section className="vlr-inplay" aria-label="Hệ số trong trận, chỉ tham khảo">
      <header>
        <h3>Hệ số trong trận</h3>
        <span>Tham khảo, không cược{match.liveOddsAt ? ` · ${formatKickoff(match.liveOddsAt)}` : ''}</span>
      </header>
      <div className="vlr-inplay__row">
        {(['home', 'away'] as const).map(side => {
          const odd = liveWinner.find(item => item.key === side);
          const pre = match.odds.find(item => item.key === side);
          return <div className="vlr-inplay__pick" key={side}>
            <span className="vlr-odd__label">{side === 'home' ? match.homeTeam : match.awayTeam}</span>
            {odd ? <Price odd={odd} move={liveMoves.get(side)} /> : <strong className="vlr-odd__price">—</strong>}
            {pre && <small>trước trận ×{formatOdds(pre.multiplier)}</small>}
          </div>;
        })}
      </div>
      {liveExtras.map(group => group.rows.map(row => <div className="vlr-inplay__row vlr-inplay__row--minor" key={row.id} role="group" aria-label={group.title}>
        {row.odds.map(odd => <div className="vlr-inplay__pick" key={odd.key}>
          <span className="vlr-odd__label">{pickTitle(odd, match)}</span>
          <Price odd={odd} move={liveMoves.get(odd.key)} />
        </div>)}
      </div>))}
    </section>}
    {phase === 'upcoming' && locked && <p className="vlr-note">Cược đóng trước giờ đấu 5 phút.</p>}
    {!locked && !groups.length && <p className="vlr-note">Chưa có cửa cược.</p>}

    {!locked && extras.length > 0 && <div className="vlr-markets">
      <button type="button" className="vlr-more" aria-expanded={expanded} aria-controls={`${id}-extras`} onClick={() => setExpanded(value => !value)}>
        <span>{extras.map(group => group.title).join(' · ')}</span>
        <span className="vlr-more__count">{extraCount} cửa</span>
        <Icon name="chevronRight" size={18} />
      </button>
      <div id={`${id}-extras`} className="vlr-extras" hidden={!expanded}>
        {extras.map(group => <section className={`vlr-market vlr-market--${group.id}`} key={group.id} aria-labelledby={`${id}-${group.id}`}>
          <h3 id={`${id}-${group.id}`}>{group.title}</h3>
          {group.rows.map(row => <div className="vlr-market__row" role="group" aria-label={group.title} key={row.id}>{row.odds.map(renderOdd)}</div>)}
        </section>)}
      </div>
    </div>}

    {selected && !locked && <form ref={form} className="vlr-confirm" aria-labelledby={`${id}-confirm`} aria-busy={busy} tabIndex={-1} noValidate
      onSubmit={event => {
        event.preventDefault();
        if (valorantLocked(match)) { recheck(); return; }
        if (ready) onConfirm();
      }}
      onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); cancel(); } }}>
      <div className="vlr-confirm__quote">
        <div>
          <h3 id={`${id}-confirm`}>Xác nhận cược</h3>
          <strong>{pickTitle(selected, match)}</strong>
        </div>
        <span className="vlr-confirm__price">×{formatOdds(selected.multiplier)}</span>
      </div>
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
