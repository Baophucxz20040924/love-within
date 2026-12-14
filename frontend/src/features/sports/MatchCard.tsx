import { useEffect, useId, useReducer, useRef } from "react";
import { Icon } from "../../components/Icon";
import { calculatePayout, formatEmber, formatKickoff, formatOdds, isBetLocked, leagueLabel, pickLabel } from "./presentation";
import type { SportsMatch, SportsOdd } from "./types";
import "./match-card.css";

interface MatchCardProps {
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
const primaryKeys = ["home", "draw", "away"];
const hasPrice = (odd: SportsOdd) => Number.isFinite(odd.multiplier) && odd.multiplier >= 1.01;

export function MatchCard({
  match, selected, amount, ember, busy, onSelect, onAmount, onConfirm,
}: MatchCardProps) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const selectionButton = useRef<HTMLButtonElement | null>(null);
  const [clock, checkKickoff] = useReducer((tick: number) => tick + 1, 0);
  const locked = isBetLocked(match);

  useEffect(() => {
    const remaining = Date.parse(match.kickoff) - Date.now();
    if (remaining <= 0 || !Number.isFinite(remaining)) return;
    const timer = window.setTimeout(checkKickoff, Math.min(remaining + 1, 2 ** 31 - 1));
    return () => window.clearTimeout(timer);
  }, [clock, match.kickoff]);

  useEffect(() => {
    if (selected) form.current?.focus();
  }, [selected]);

  useEffect(() => {
    if (locked && selected) onSelect(null);
  }, [locked, onSelect, selected]);

  const primary = primaryKeys.flatMap(key => match.odds.filter(odd => odd.key === key));
  const secondary = match.odds.filter(odd => !primaryKeys.includes(odd.key));
  const totals = secondary.filter(odd => /^(big|small)\(/.test(odd.key));
  const handicaps = secondary.filter(odd => /^hcp_(home|away)\(/.test(odd.key));
  const other = secondary.filter(odd => !totals.includes(odd) && !handicaps.includes(odd));
  const groups = [
    { label: "Tài / Xỉu", odds: totals },
    { label: "Chấp", odds: handicaps },
    { label: "Cửa cược khác", odds: other },
  ].filter(group => group.odds.length);

  const currentQuote = selected && match.odds.find(odd => odd.key === selected.key);
  const quoteChanged = selected !== null && (!currentQuote || !hasPrice(currentQuote) || currentQuote.multiplier !== selected.multiplier);
  const stake = /^\d+$/.test(amount) ? Number(amount) : 0;
  const validStake = Number.isSafeInteger(stake) && stake >= 1 && stake <= MAX_STAKE;
  const insufficient = validStake && stake > ember;
  const amountError = amount === "" ? null
    : !validStake ? `Nhập số nguyên từ 1 đến ${formatEmber(MAX_STAKE)} Ember.`
    : insufficient ? `Bạn chỉ có ${formatEmber(ember)} Ember.` : null;
  const payout = selected && hasPrice(selected) && validStake ? calculatePayout(stake, selected.multiplier) : null;
  const ready = !busy && !locked && !quoteChanged && validStake && !insufficient;
  const scoreHome = match.scoreHome ?? "—";
  const scoreAway = match.scoreAway ?? "—";
  const waitingForLive = locked && !match.isLive && match.status === "open";

  function cancel() {
    onSelect(null);
    selectionButton.current?.focus();
  }

  function renderOdds(odds: SportsOdd[]) {
    return odds.map(odd => (
      <button
        key={odd.key}
        type="button"
        className="match-card__odd"
        aria-pressed={selected?.key === odd.key && !quoteChanged}
        disabled={busy || locked || !hasPrice(odd)}
        onClick={event => {
          if (isBetLocked(match)) {
            checkKickoff();
            return;
          }
          selectionButton.current = event.currentTarget;
          onSelect(selected?.key === odd.key && !quoteChanged ? null : odd);
        }}
      >
        <span>{pickLabel(odd, match)}</span>
        <strong>{hasPrice(odd) ? `×${formatOdds(odd.multiplier)}` : "—"}</strong>
      </button>
    ));
  }

  return (
    <article className="match-card" aria-labelledby={`${id}-teams`}>
      <header className="match-card__header">
        <div className="match-card__meta">
          <Icon name="calendar" size={15} />
          <time dateTime={match.kickoff}>{formatKickoff(match.kickoff)}</time>
          <span className="match-card__league">{leagueLabel(match.league)}</span>
          {match.stadium && <span className="match-card__stadium" title={match.stadium}>{match.stadium}</span>}
          {match.isLive && <span className="match-card__live" role="status"><i aria-hidden="true" />LIVE</span>}
        </div>
        <h2 className="match-card__teams" id={`${id}-teams`}>
          <span>{match.homeTeam}</span>
          <small>vs</small>
          <span>{match.awayTeam}</span>
        </h2>
        {match.isLive && (
          <>
            <div className="match-card__score" aria-label={`Tỉ số ${scoreHome} ${scoreAway}`}>
              <strong>{scoreHome}</strong><span>–</span><strong>{scoreAway}</strong>
            </div>
            <p className="match-card__lock">Cược đã đóng</p>
          </>
        )}
        {waitingForLive && <p className="match-card__waiting" role="status">Đã khóa cược · đang chờ ESPN xác nhận trận bắt đầu</p>}
      </header>

      {!locked && <div className="match-card__markets">
        {!match.odds.length && <p className="match-card__notice">Chưa có cửa cược.</p>}
        {primary.length > 0 && (
          <div className="match-card__market">
            <h3 id={`${id}-1x2`}>Kết quả trận</h3>
            <div className="match-card__choices match-card__choices--primary" role="group" aria-labelledby={`${id}-1x2`}>
              {renderOdds(primary)}
            </div>
          </div>
        )}
        {!!groups.length && (
          <details className="match-card__more">
            <summary>{groups.map(group => group.label).join(" và ")}</summary>
            <div className="match-card__secondary">
              {groups.map(group => (
                <div className="match-card__market" key={group.label}>
                  <h3>{group.label}</h3>
                  <div className="match-card__choices" role="group" aria-label={group.label}>
                    {renderOdds(group.odds)}
                  </div>
                </div>
              ))}
            </div>
          </details>
        )}
      </div>}

      {selected && !locked && (
        <form
          ref={form}
          className="match-card__confirm"
          aria-labelledby={`${id}-confirm`}
          aria-busy={busy}
          tabIndex={-1}
          noValidate
          onSubmit={event => {
            event.preventDefault();
            if (isBetLocked(match)) {
              checkKickoff();
              return;
            }
            if (ready) onConfirm();
          }}
          onKeyDown={event => {
            if (event.key === "Escape" && !busy) {
              event.stopPropagation();
              cancel();
            }
          }}
        >
          <div className="match-card__quote">
            <div>
              <h3 id={`${id}-confirm`}>Xác nhận cược</h3>
              <strong>{pickLabel(selected, match)}</strong>
            </div>
            <span className="match-card__multiplier">×{formatOdds(selected.multiplier)}</span>
          </div>
          {(locked || quoteChanged) && (
            <p className="match-card__notice" role="status">
              {locked ? "Trận này đã khóa cược." : "Hệ số đã thay đổi hoặc cửa cược đã đóng. Hãy chọn lại."}
            </p>
          )}
          <div className="match-card__stake">
            <div className="match-card__amount">
              <label htmlFor={`${id}-amount`}>Số Ember</label>
              <input
                id={`${id}-amount`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={amount}
                disabled={busy || locked || quoteChanged}
                aria-invalid={!!amountError}
                aria-describedby={amountError ? `${id}-amount-error` : undefined}
                onChange={event => onAmount(event.currentTarget.value)}
              />
              {amountError && <p className="match-card__notice" id={`${id}-amount-error`}>{amountError}</p>}
            </div>
            <div className="match-card__payout">
              <span>Nếu thắng</span>
              <output htmlFor={`${id}-amount`}>{payout === null ? "—" : `${formatEmber(payout)} Ember`}</output>
              <small>Gồm tiền cược</small>
            </div>
          </div>
          <div className="match-card__actions">
            <button type="button" disabled={busy} onClick={cancel}>Hủy</button>
            <button type="submit" disabled={!ready}>{busy ? "Đang đặt cược…" : "Đặt cược"}</button>
          </div>
        </form>
      )}
    </article>
  );
}
