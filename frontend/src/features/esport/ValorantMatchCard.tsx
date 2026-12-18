import { useEffect, useId, useReducer, useRef, useState } from 'react';
import { calculatePayout, formatEmber, formatKickoff, formatOdds } from '../sports/presentation';
import type { SportsMatch, SportsOdd } from '../sports/types';
import { LOCK_LEAD_MS, mapPips, marketGroups, matchPhase, pickTitle, valorantLocked } from './valorantPresentation';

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
const hasPrice = (odd: SportsOdd) => Number.isFinite(odd.multiplier) && odd.multiplier >= 1.01;

function TeamBadge({ side, name, tag, logo }: { side: 'home' | 'away'; name: string; tag: string; logo: string }) {
  // A logo that fails to load (or is missing) falls back to the short tag, so a card never shows a broken image.
  const [failed, setFailed] = useState(false);
  return <div className={`vlr-team vlr-team--${side}`}>
    <span className="vlr-team__badge" aria-hidden="true">
      {logo && !failed
        ? <img src={logo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <b>{tag || name.slice(0, 3).toUpperCase()}</b>}
    </span>
    <span className="vlr-team__name">{name}</span>
  </div>;
}

function Pips({ bestOf, won }: { bestOf: number | null; won: number | null }) {
  return <span className="vlr-pips" aria-hidden="true">
    {mapPips(bestOf, won).map((filled, index) => <i key={index} className={filled ? 'is-won' : undefined} />)}
  </span>;
}

export function ValorantMatchCard({ match, selected, amount, ember, busy, onSelect, onAmount, onConfirm }: ValorantMatchCardProps) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [, recheck] = useReducer((tick: number) => tick + 1, 0);
  const info = match.esport;
  const phase = matchPhase(match);
  const locked = valorantLocked(match);

  // Re-render exactly when betting closes (five minutes before the start) and when the match starts.
  useEffect(() => {
    const start = Date.parse(match.kickoff);
    const waits = [start - LOCK_LEAD_MS - Date.now(), start - Date.now()].filter(ms => ms > 0 && Number.isFinite(ms));
    const timers = waits.map(ms => window.setTimeout(recheck, Math.min(ms + 1, 2 ** 31 - 1)));
    return () => timers.forEach(window.clearTimeout);
  }, [match.kickoff]);

  useEffect(() => { if (selected) form.current?.focus(); }, [selected]);
  useEffect(() => { if (locked && selected) onSelect(null); }, [locked, onSelect, selected]);

  const groups = marketGroups(match.odds);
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

  function cancel() {
    onSelect(null);
    trigger.current?.focus();
  }

  function renderOdd(odd: SportsOdd) {
    const pressed = selected?.key === odd.key && !quoteChanged;
    return <button key={odd.key} type="button" className="vlr-odd" aria-pressed={pressed}
      disabled={busy || locked || !hasPrice(odd)}
      onClick={event => {
        if (valorantLocked(match)) { recheck(); return; }
        trigger.current = event.currentTarget;
        onSelect(pressed ? null : odd);
      }}>
      <span className="vlr-odd__label">{pickTitle(odd, match)}</span>
      <strong className="vlr-odd__price">{hasPrice(odd) ? `×${formatOdds(odd.multiplier)}` : '—'}</strong>
    </button>;
  }

  return <article className="vlr-card" data-phase={phase} aria-labelledby={`${id}-teams`}>
    <header className="vlr-card__top">
      <time dateTime={match.kickoff}>{formatKickoff(match.kickoff)}</time>
      {info?.bestOf ? <span className="vlr-chip vlr-chip--strong">BO{info.bestOf}</span> : null}
      {info?.stage ? <span className="vlr-chip">{info.stage}</span> : null}
      {phase === 'live' && <span className="vlr-live" role="status"><i aria-hidden="true" />LIVE</span>}
      {phase === 'final' && <span className="vlr-chip vlr-chip--final">Kết thúc</span>}
    </header>

    <h2 className="vlr-versus" id={`${id}-teams`}>
      <TeamBadge side="home" name={match.homeTeam} tag={info?.homeTag ?? ''} logo={info?.homeLogo ?? ''} />
      <span className="vlr-versus__mid">
        {showScore ? <>
          <span className="vlr-score" aria-label={`Tỉ số map ${match.scoreHome ?? 0} ${match.scoreAway ?? 0}`}>
            <b>{match.scoreHome ?? 0}</b><i>:</i><b>{match.scoreAway ?? 0}</b>
          </span>
          <span className="vlr-versus__pips"><Pips bestOf={info?.bestOf ?? null} won={match.scoreHome} /><Pips bestOf={info?.bestOf ?? null} won={match.scoreAway} /></span>
        </> : <span className="vlr-vs">VS</span>}
      </span>
      <TeamBadge side="away" name={match.awayTeam} tag={info?.awayTag ?? ''} logo={info?.awayLogo ?? ''} />
    </h2>

    {phase === 'live' && <p className="vlr-note">Trận đang diễn ra. Cược đã đóng.</p>}
    {phase === 'upcoming' && locked && <p className="vlr-note">Cược đóng trước giờ đấu 5 phút.</p>}

    {!locked && <div className="vlr-markets">
      {!groups.length && <p className="vlr-note">Chưa có cửa cược.</p>}
      {groups.map(group => <section className={`vlr-market vlr-market--${group.id}`} key={group.id} aria-labelledby={`${id}-${group.id}`}>
        <h3 id={`${id}-${group.id}`}>{group.title}</h3>
        {group.rows.map(row => <div className="vlr-market__row" role="group" aria-label={group.title} key={row.id}>{row.odds.map(renderOdd)}</div>)}
      </section>)}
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
          <small>Gồm tiền cược</small>
        </div>
      </div>
      <div className="vlr-confirm__actions">
        <button type="button" className="vlr-btn vlr-btn--ghost" disabled={busy} onClick={cancel}>Hủy</button>
        <button type="submit" className="vlr-btn" disabled={!ready}>{busy ? 'Đang đặt cược…' : 'Đặt cược'}</button>
      </div>
    </form>}
  </article>;
}
