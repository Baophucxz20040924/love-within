import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { BONUS_NAME, BONUS_SPOTS, LETTER_ROWS, SPOT_COLOR, WHEEL_LABEL, formatEmber, isBonus, isLetter, signedEmber, spotName, times } from './funkyLogic';
import { stakeLabel } from './derbyLogic';
import type { WheelSegment } from './CrazyParts';
import type { FunkyBonus, FunkyMine, FunkyRoadRow, FunkySpot, Light } from './funkyTypes';

/** Drawn icons for the four bonus games (our own shapes). */
export function FunkyIcon({ spot, size = 22 }: { spot: FunkyBonus; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (spot === 'bar') return <svg {...common}><path d="M5 4h14l-7 8Z" fill="currentColor" fillOpacity=".25" /><path d="M12 12v7M8 20h8" /><circle cx="16.5" cy="5.5" r="1.6" fill="currentColor" /></svg>;
  if (spot === 'ladder') return <svg {...common}><path d="M7 3v18M17 3v18M7 7h10M7 11h10M7 15h10M7 19h10" /></svg>;
  const ball = <><circle cx="12" cy="13" r="6.5" fill="currentColor" fillOpacity=".2" /><path d="M5.5 13h13M12 6.5v13M7.4 8.4c2.7 2 6.5 2 9.2 0M7.4 17.6c2.7-2 6.5-2 9.2 0" strokeOpacity=".7" /></>;
  if (spot === 'disco') return <svg {...common}><path d="M12 1.5v5" />{ball}</svg>;
  return <svg {...common}>{ball}<path d="m7 5 2 2 3-4 3 4 2-2-1 3H8Z" fill="currentColor" stroke="none" /></svg>;
}

/** The 64 wheel segments; a lit segment shows its multiplier in gold. */
export function funkySegments(wheel: readonly FunkySpot[], lights: readonly Light[] | null): WheelSegment[] {
  return wheel.map((spot, index) => {
    const light = lights?.find(item => item.segment === index);
    if (light) return { label: `×${light.multiplier}`, color: '#ffe27a', ink: '#3a1300', small: true };
    if (isBonus(spot)) return { label: WHEEL_LABEL[spot], color: SPOT_COLOR[spot], ink: spot === 'vip' ? '#3a2500' : '#fff', small: true };
    return { label: spot, color: SPOT_COLOR[spot], ink: '#14101f' };
  });
}

/** The stage lights of this spin, one after another: which spot each segment belongs to, and its multiplier. */
export function LightStrip({ lights, shown, wheel }: { lights: readonly Light[]; shown: number; wheel: readonly FunkySpot[] }) {
  return <ol className="fk-lights" aria-label="Đèn sân khấu vòng này">
    {lights.slice(0, shown).map(light => {
      const spot = wheel[light.segment]!;
      return <li key={light.segment} className="fk-light" style={{ '--tone': SPOT_COLOR[spot] } as CSSProperties}>
        <span className="fk-light__beam" aria-hidden="true" />
        <span>{spot === '1' ? 'Ô 1' : isBonus(spot) ? BONUS_NAME[spot] : `Chữ ${spot}`}</span><b>{times(light.multiplier)}</b>
      </li>;
    })}
  </ol>;
}

export interface FunkySpotProps {
  spot: FunkySpot;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  note: string | null;
  /** The biggest stage light on this spot's segments this spin, once it has dropped. */
  light: number | null;
  outcome: 'win' | 'lose' | null;
  onBet: () => void;
  dropOver?: boolean;
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function FunkySpotCell({ spot, placed, pending, chip, disabled, note, light, outcome, onBet, dropOver, onStackDown }: FunkySpotProps) {
  const staked = placed + pending;
  const kind = spot === '1' ? 'one' : isLetter(spot) ? 'letter' : 'bonus';
  const pays = spot === '1' ? '1 ăn 1' : isLetter(spot) ? '25 ăn 1' : 'Trò thưởng';
  return <button type="button" className={`fk-spot fk-spot--${kind}`} style={{ '--tone': SPOT_COLOR[spot] } as CSSProperties} data-spot={spot}
    data-outcome={outcome ?? undefined} data-lit={light ? '' : undefined} disabled={disabled} onClick={onBet} data-drop-spot={spot} data-drop-over={dropOver || undefined}
    aria-label={`${spotName(spot)}, ${pays}${light ? `, đèn ${times(light)}` : ''}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}`}>
    {light && <span className="fk-spot__light">{times(light)}</span>}
    <span className="fk-spot__face">{isBonus(spot) ? <FunkyIcon spot={spot} size={22} /> : spot}</span>
    <span className="fk-spot__name">{isBonus(spot) ? BONUS_NAME[spot] : pays}</span>
    <span className={`fk-spot__stake${onStackDown ? ' dby-grab' : ''}${pending > 0 ? ' is-pending' : ''}`} data-empty={staked === 0 || undefined} onPointerDown={onStackDown}
      title={onStackDown ? 'Kéo sang ô khác để chuyển' : undefined}>
      {staked > 0 ? <><i className="dby-coin" aria-hidden="true" />{stakeLabel(staked)}</> : ' '}
    </span>
  </button>;
}

/** The board: 1 across the top, the letters as FUNK / BEAT / GLOW, the four bonus games along the bottom. */
export function FunkyBoard({ cell }: { cell: (spot: FunkySpot) => ReactNode }) {
  return <div className="fk-board">
    <div className="fk-board__one">{cell('1')}</div>
    {LETTER_ROWS.map(row => <div key={row.join('')} className="fk-board__letters">{row.map(cell)}</div>)}
    <div className="fk-board__bonus">{BONUS_SPOTS.map(cell)}</div>
  </div>;
}

/** The last results, newest first: the stop, its light, and for a bonus game the best it offered. */
export function FunkyRoad({ rows, onPick }: { rows: readonly FunkyRoadRow[]; onPick: (id: string) => void }) {
  if (!rows.length) return <p className="dby-muted">Chưa có vòng nào kết thúc.</p>;
  const counts = { one: 0, letter: 0, bonus: 0 };
  for (const row of rows) counts[row.outcome === '1' ? 'one' : isLetter(row.outcome) ? 'letter' : 'bonus'] += 1;
  return <div className="fk-road">
    <ol className="fk-road__list" aria-label="Kết quả gần nhất, mới trước">
      {rows.map(row => <li key={row.id}>
        <button type="button" className={`fk-chip${isBonus(row.outcome) ? ' fk-chip--bonus' : ''}`} style={{ '--tone': SPOT_COLOR[row.outcome] } as CSSProperties}
          aria-label={`${spotName(row.outcome)}${row.light > 1 ? `, đèn ${times(row.light)}` : ''}${isBonus(row.outcome) ? `, cao nhất ${times(row.best)}` : ''}. Xem kiểm chứng`} onClick={() => onPick(row.id)}>
          {isBonus(row.outcome) ? <FunkyIcon spot={row.outcome} size={15} /> : row.outcome}
          {isBonus(row.outcome) ? <small>{times(row.best)}</small> : row.light > 1 ? <small>{times(row.light)}</small> : null}
        </button>
      </li>)}
    </ol>
    <p className="fk-road__counts">
      <span><i style={{ background: SPOT_COLOR[1] }} />Ô 1: <b>{counts.one}</b></span>
      <span><i style={{ background: 'linear-gradient(90deg, #ff6b6b, #60a5fa, #c084fc)' }} />Chữ: <b>{counts.letter}</b></span>
      <span><i style={{ background: SPOT_COLOR.bar }} />Trò thưởng: <b>{counts.bonus}</b></span>
    </p>
  </div>;
}

export function FunkyMineList({ rows, loading }: { rows: readonly FunkyMine[]; loading: boolean }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi vòng nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      const spots = (Object.keys(row.stakes) as FunkySpot[]).filter(spot => (row.stakes[spot] ?? 0) > 0);
      const text = spots.slice(0, 4).map(spot => `${isBonus(spot) ? BONUS_NAME[spot] : spot} ${stakeLabel(row.stakes[spot]!)}`).join(' · ') + (spots.length > 4 ? ` · +${spots.length - 4} ô` : '');
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{text}</strong>
          <span>{new Date(row.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{row.outcome ? ` · ra ${spotName(row.outcome)}` : ' · đang quay'}</span>
        </div>
        <b>{row.settled ? signedEmber(net) : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}
