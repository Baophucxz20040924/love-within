import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from '../../components/Icon';
import { calculatePayout, formatEmber, formatOdds } from '../sports/presentation';
import type { SportsMatch, SportsOdd } from '../sports/types';
import { hasPrice } from './ValorantParts';
import { bettableOdds, marketName, matchPhase, outcomeLabel, stakePresets } from './valorantPresentation';

export const MAX_STAKE = 1_000_000;

interface ValorantBetSlipProps {
  match: SportsMatch | null;
  odd: SportsOdd | null;
  stake: string;
  ember: number;
  busy: boolean;
  onStake: (value: string) => void;
  onClear: () => void;
  /** Swap the selection for the same pick at a new price. */
  onReprice: (odd: SportsOdd) => void;
  onConfirm: () => void;
}

/**
 * The bet slip ("Phiếu cược"): one pick at a time, since tickets are single bets. A sticky column on wide screens, a
 * sheet over the bottom of the screen on phones while a pick is selected.
 */
export function ValorantBetSlip({ match, odd, stake, ember, busy, onStake, onClear, onReprice, onConfirm }: ValorantBetSlipProps) {
  const id = useId();
  const panel = useRef<HTMLElement>(null);
  const [repriced, setRepriced] = useState<{ from: number; to: number } | null>(null);
  const selected = match && odd ? { match, odd } : null;
  const phase = match ? matchPhase(match) : 'upcoming';
  const current = selected ? bettableOdds(selected.match).find(item => item.key === selected.odd.key) ?? null : null;

  // In play the price moves every minute: follow it in the slip and say so. Before the start, ask first.
  useEffect(() => {
    if (!selected || phase !== 'live' || !current || current.multiplier === selected.odd.multiplier) return;
    setRepriced({ from: selected.odd.multiplier, to: current.multiplier });
    onReprice(current);
  }, [selected, phase, current, onReprice]);
  const selectedKey = selected ? `${selected.match.id}:${selected.odd.key}` : '';
  useEffect(() => {
    setRepriced(null);
    if (selectedKey) panel.current?.focus({ preventScroll: true });
  }, [selectedKey]);

  if (!selected) {
    return <aside className="vlr-slip" data-empty="true" aria-label="Phiếu cược">
      <header className="vlr-slip__head"><h2>Phiếu cược</h2><span className="vlr-slip__count">0</span></header>
      <p className="vlr-note">Bấm vào một hệ số để thêm vào phiếu.</p>
    </aside>;
  }

  const closed = !current;
  const changed = !closed && current.multiplier !== selected.odd.multiplier;
  const amount = /^\d+$/.test(stake) ? Number(stake) : 0;
  const validStake = Number.isSafeInteger(amount) && amount >= 1 && amount <= MAX_STAKE;
  const insufficient = validStake && amount > ember;
  const stakeError = stake === '' ? null
    : !validStake ? `Nhập số nguyên từ 1 đến ${formatEmber(MAX_STAKE)} Ember.`
    : insufficient ? `Bạn chỉ có ${formatEmber(ember)} Ember.` : null;
  const payout = hasPrice(selected.odd) && validStake ? calculatePayout(amount, selected.odd.multiplier) : null;
  const ready = !busy && !closed && !changed && validStake && !insufficient;

  return <aside ref={panel} className="vlr-slip" data-empty="false" aria-labelledby={`${id}-title`} tabIndex={-1}
    onKeyDown={event => { if (event.key === 'Escape' && !busy) { event.stopPropagation(); onClear(); } }}>
    <header className="vlr-slip__head">
      <h2 id={`${id}-title`}>Phiếu cược</h2>
      <span className="vlr-slip__count">1</span>
      <button type="button" className="vlr-slip__close" aria-label="Xóa phiếu cược" disabled={busy} onClick={onClear}><Icon name="x" size={18} /></button>
    </header>
    <form className="vlr-slip__body" noValidate aria-busy={busy} onSubmit={event => { event.preventDefault(); if (ready) onConfirm(); }}>
      <div className="vlr-slip__pick">
        <p className="vlr-slip__match">
          {phase === 'live' && <em className="vlr-live vlr-live--tiny"><i aria-hidden="true" />LIVE</em>}
          {selected.match.homeTeam} – {selected.match.awayTeam}
        </p>
        <div className="vlr-slip__line">
          <div>
            <small>{marketName(selected.odd.key)}</small>
            <strong>{outcomeLabel(selected.odd, selected.match)}</strong>
          </div>
          <span className="vlr-slip__price" aria-label={`Hệ số ${formatOdds(selected.odd.multiplier)}`}>{formatOdds(selected.odd.multiplier)}</span>
        </div>
        {repriced && <p className="vlr-note vlr-note--warn" role="status">Hệ số vừa cập nhật {formatOdds(repriced.from)} → {formatOdds(repriced.to)}.</p>}
        {closed && <p className="vlr-note vlr-note--warn" role="status">Cửa cược này đã đóng.</p>}
        {changed && <div className="vlr-slip__changed" role="status">
          <span>Hệ số đã đổi: {formatOdds(selected.odd.multiplier)} → {formatOdds(current.multiplier)}</span>
          <button type="button" onClick={() => onReprice(current)}>Dùng hệ số mới</button>
        </div>}
      </div>
      <label className="vlr-slip__label" htmlFor={`${id}-stake`}>Tiền cược (Ember)</label>
      <input id={`${id}-stake`} className="vlr-slip__input" type="text" inputMode="numeric" autoComplete="off" placeholder="0" value={stake}
        disabled={busy || closed} aria-invalid={!!stakeError} aria-describedby={stakeError ? `${id}-error` : undefined}
        onChange={event => onStake(event.currentTarget.value)} />
      {stakeError && <p className="vlr-note vlr-note--warn" id={`${id}-error`}>{stakeError}</p>}
      <div className="vlr-presets" role="group" aria-label="Chọn nhanh mức cược">
        {stakePresets(ember, MAX_STAKE).map(preset => <button type="button" key={preset.label} disabled={busy || closed} aria-pressed={amount === preset.value}
          onClick={() => onStake(String(preset.value))}>{preset.label}</button>)}
      </div>
      <dl className="vlr-slip__sum">
        <div><dt>Số dư sau cược</dt><dd>{validStake && !insufficient ? `${formatEmber(ember - amount)} Ember` : `${formatEmber(ember)} Ember`}</dd></div>
        <div className="vlr-slip__win"><dt>Tiền thắng dự kiến</dt><dd><output htmlFor={`${id}-stake`} data-empty={payout === null || undefined}>{payout === null ? '0 Ember' : `${formatEmber(payout)} Ember`}</output></dd></div>
      </dl>
      <button type="submit" className="vlr-btn vlr-slip__submit" disabled={!ready}>{busy ? 'Đang đặt cược…' : 'Đặt cược'}</button>
    </form>
  </aside>;
}
