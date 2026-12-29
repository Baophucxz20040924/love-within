import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { BONUSES, BONUS_ROLLS, NUMBERS, SEGMENT_COLOR, SEGMENT_NAME, SPOTS, SPOT_TONE, formatEmber, isBonus, isNumber, signedEmber, times } from './tycoonLogic';
import { stakeLabel } from './derbyLogic';
import type { ShowSegment } from './ShowWheel';
import type { ChanceCard, TycoonMine, TycoonRoadRow, TycoonSegment, TycoonSpot } from './tycoonTypes';

// ---- dice and icons (our own shapes) ------------------------------------------------------------------------------------

const PIPS: Record<number, [number, number][]> = {
  1: [[12, 12]], 2: [[7.5, 7.5], [16.5, 16.5]], 3: [[7, 7], [12, 12], [17, 17]], 4: [[7.5, 7.5], [16.5, 7.5], [7.5, 16.5], [16.5, 16.5]],
  5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]], 6: [[7.5, 6.5], [16.5, 6.5], [7.5, 12], [16.5, 12], [7.5, 17.5], [16.5, 17.5]],
};

/** One die face; `tumbling` spins it (the face shown then is just for the look). */
export function Die({ value, tumbling = false, size = 34 }: { value: number; tumbling?: boolean; size?: number }) {
  return <svg className={`ty-die${tumbling ? ' is-tumbling' : ''}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <rect x="1" y="1" width="22" height="22" rx="5" fill="#fffdf6" stroke="rgba(60, 30, 10, .45)" strokeWidth="1" />
    {(PIPS[value] ?? PIPS[1]!).map(([cx, cy], index) => <circle key={index} cx={cx} cy={cy} r="2.1" fill={value === 1 ? '#d62f3a' : '#2a1a10'} />)}
  </svg>;
}

export function DiceIcon({ size = 22, rolls }: { size?: number; rolls?: number }) {
  return <span className="ty-diceicon" style={{ width: size * 1.6, height: size }} aria-hidden="true">
    <svg width={size} height={size} viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="5" fill="#fffdf6" /><circle cx="8" cy="8" r="2" fill="#2a1a10" /><circle cx="16" cy="16" r="2" fill="#2a1a10" /><circle cx="12" cy="12" r="2" fill="#2a1a10" /></svg>
    <svg width={size} height={size} viewBox="0 0 24 24"><rect x="2" y="2" width="20" height="20" rx="5" fill="#fffdf6" /><circle cx="8" cy="8" r="2" fill="#2a1a10" /><circle cx="16" cy="8" r="2" fill="#2a1a10" /><circle cx="8" cy="16" r="2" fill="#2a1a10" /><circle cx="16" cy="16" r="2" fill="#2a1a10" /></svg>
    {rolls ? <b>{rolls}</b> : null}
  </span>;
}

/** The flame token that walks the board. */
export function FlameToken({ size = 30 }: { size?: number }) {
  return <svg width={size} height={size * 1.3} viewBox="0 0 30 39" aria-hidden="true" className="ty-token__svg">
    <ellipse cx="15" cy="36" rx="10" ry="2.6" fill="rgba(0,0,0,.35)" />
    <path d="M7 33h16l-2-5H9Z" fill="#c9952a" stroke="#6b4210" strokeWidth="1" />
    <path d="M15 2c-6 7-9 12-9 17.5a9 9 0 0 0 18 0C24 14 21 9 15 2Z" fill="#ff7a1a" stroke="#7a2a06" strokeWidth="1.2" />
    <path d="M15 11c-3 4-4.5 6.8-4.5 9.6a4.5 4.5 0 0 0 9 0c0-2.8-1.5-5.6-4.5-9.6Z" fill="#ffe27a" />
    <circle cx="12.5" cy="20" r="1.2" fill="#3a1300" /><circle cx="17.5" cy="20" r="1.2" fill="#3a1300" />
  </svg>;
}

// ---- the wheel ----------------------------------------------------------------------------------------------------------

export function tycoonSegments(wheel: readonly TycoonSegment[]): ShowSegment[] {
  return wheel.map(segment => {
    if (isNumber(segment)) return { fill: SEGMENT_COLOR[segment], ink: segment === '1' ? '#3a2a10' : '#fff', label: segment };
    const word = segment === 'chance' ? 'CƠ HỘI' : segment === 'roll2' ? '2 LƯỢT' : '4 LƯỢT';
    return { fill: SEGMENT_COLOR[segment], ink: segment === 'roll4' ? '#3a2200' : '#fff', word, hot: segment === 'roll4' };
  });
}

// ---- Cơ Hội card ----------------------------------------------------------------------------------------------------------

/** A Cơ Hội card: its back until it turns over, then the cash prize or the multiplier. */
export function ChanceCardView({ card, flipped, stake }: { card: ChanceCard | null; flipped: boolean; stake: number }) {
  return <div className={`ty-card${flipped ? ' is-flipped' : ''}`} role="img" aria-label={card && flipped ? (card.kind === 'cash' ? `Cơ Hội: tiền thưởng ${times(card.value)} tổng cược` : `Cơ Hội: hệ số ${times(card.value)}, quay lại`) : 'Lá Cơ Hội'}>
    <div className="ty-card__inner">
      <div className="ty-card__back"><span>?</span><strong>CƠ HỘI</strong></div>
      <div className="ty-card__front" data-kind={card?.kind}>
        {card?.kind === 'cash' ? <>
          <small>TIỀN THƯỞNG</small>
          <strong>{times(card.value)}</strong>
          <span>tổng cược</span>
          {stake > 0 && <em>{formatEmber(stake * card.value)} Ember</em>}
        </> : card ? <>
          <small>HỆ SỐ</small>
          <strong>{times(card.value)}</strong>
          <span>Quay lại!</span>
        </> : null}
      </div>
    </div>
  </div>;
}

// ---- the betting board ---------------------------------------------------------------------------------------------------

export interface TycoonSpotProps {
  spot: TycoonSpot;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  note: string | null;
  /** The Cơ Hội multiplier riding on every spot for the respin. */
  multiplier: number;
  outcome: 'win' | 'lose' | null;
  onBet: () => void;
  dropOver?: boolean;
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function TycoonSpotCell({ spot, placed, pending, chip, disabled, note, multiplier, outcome, onBet, dropOver, onStackDown }: TycoonSpotProps) {
  const staked = placed + pending;
  const pays = isNumber(spot) ? `${spot} ăn 1` : `Ít nhất ${BONUS_ROLLS[spot]} lượt`;
  return <button type="button" className={`ty-spot ty-spot--${isNumber(spot) ? 'number' : 'bonus'}`} style={{ '--tone': SPOT_TONE[spot] } as CSSProperties} data-spot={spot}
    data-outcome={outcome ?? undefined} data-lit={multiplier > 1 ? '' : undefined} disabled={disabled} onClick={onBet} data-drop-spot={spot} data-drop-over={dropOver || undefined}
    aria-label={`${SEGMENT_NAME[spot]}, ${pays}${multiplier > 1 ? `, hệ số ${times(multiplier)}` : ''}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}`}>
    {multiplier > 1 && <span className="ty-spot__mult">{times(multiplier)}</span>}
    {isNumber(spot)
      ? <span className="ty-spot__coin" style={{ '--fill': SEGMENT_COLOR[spot] } as CSSProperties}>{spot}</span>
      : <span className="ty-spot__art"><DiceIcon size={20} /><b>{BONUS_ROLLS[spot]} LƯỢT</b></span>}
    <span className="ty-spot__pays">{pays}</span>
    <span className={`ty-spot__stake${onStackDown ? ' dby-grab' : ''}${pending > 0 ? ' is-pending' : ''}`} data-empty={staked === 0 || undefined} onPointerDown={onStackDown}
      title={onStackDown ? 'Kéo sang ô khác để chuyển' : undefined}>
      {staked > 0 ? <><i className="dby-coin" aria-hidden="true" />{stakeLabel(staked)}</> : ' '}
    </span>
  </button>;
}

/** The board: the four numbers across the top, the two board games under them. */
export function TycoonSpots({ cell }: { cell: (spot: TycoonSpot) => ReactNode }) {
  return <div className="ty-board">
    <div className="ty-board__numbers">{NUMBERS.map(cell)}</div>
    <div className="ty-board__bonus">{BONUSES.map(cell)}</div>
  </div>;
}

// ---- road, stats, my rounds -----------------------------------------------------------------------------------------

function SegmentFace({ segment, size = 15 }: { segment: TycoonSegment; size?: number }) {
  if (isNumber(segment)) return <span className="ty-face" style={{ '--fill': SEGMENT_COLOR[segment], width: size + 3, height: size + 3 } as CSSProperties}>{segment}</span>;
  if (segment === 'chance') return <span className="ty-face ty-face--chance" style={{ width: size + 3, height: size + 3 }}>?</span>;
  return <DiceIcon size={size - 3} rolls={BONUS_ROLLS[segment]} />;
}

function roadLabel(row: TycoonRoadRow): string {
  const head = row.first === 'chance' && row.outcome !== 'chance' ? `Cơ Hội ${times(row.multiplier)} rồi ${SEGMENT_NAME[row.outcome]}` : SEGMENT_NAME[row.outcome];
  return `${head}${row.cash !== null ? `, tiền thưởng ${times(row.multiple)} tổng cược` : isBonus(row.outcome) ? `, bàn cờ ${times(row.multiple)}` : row.multiplier > 1 ? `, ${times(row.multiple)}` : ''}`;
}

/** The last results on the stage, newest first. */
export function TycoonStrip({ rows }: { rows: readonly TycoonRoadRow[] }) {
  return <ol className="gs-strip" aria-label="Kết quả gần nhất">
    {rows.slice(0, 9).map(row => <li key={row.id} className="gs-strip__item" style={{ '--tone': SPOT_TONE[row.outcome] } as CSSProperties} title={roadLabel(row)}>
      <SegmentFace segment={row.outcome} size={13} />
      {(isBonus(row.outcome) || row.cash !== null || row.multiplier > 1) && <b>{times(row.multiple)}</b>}
    </li>)}
  </ol>;
}

export function TycoonRoad({ rows, onPick }: { rows: readonly TycoonRoadRow[]; onPick: (id: string) => void }) {
  if (!rows.length) return <p className="dby-muted">Chưa có vòng nào kết thúc.</p>;
  return <ol className="gs-road" aria-label="Kết quả gần nhất, mới trước">
    {rows.map(row => <li key={row.id}>
      <button type="button" className={`gs-road__chip${isNumber(row.outcome) && row.multiplier === 1 ? '' : ' is-bonus'}`} style={{ '--tone': SPOT_TONE[row.outcome] } as CSSProperties}
        aria-label={`${roadLabel(row)}. Xem kiểm chứng`} onClick={() => onPick(row.id)}>
        <SegmentFace segment={row.outcome} size={15} />
        {(isBonus(row.outcome) || row.cash !== null || row.multiplier > 1) && <small>{times(row.multiple)}</small>}
      </button>
    </li>)}
  </ol>;
}

const STAT_SEGMENTS: readonly TycoonSegment[] = ['1', '2', '5', '10', 'chance', 'roll2', 'roll4'];

/** How often each segment came up first in the road's rounds, against how often the wheel would give it. */
export function TycoonStats({ rows, wheel }: { rows: readonly TycoonRoadRow[]; wheel: readonly TycoonSegment[] }) {
  if (!rows.length) return null;
  const best = rows.reduce((top, row) => Math.max(top, row.multiple), 0);
  return <div className="gs-stats">
    <ul className="gs-stats__bars">
      {STAT_SEGMENTS.map(segment => {
        const count = rows.filter(row => row.first === segment).length;
        const share = count / rows.length;
        const expected = wheel.filter(item => item === segment).length / wheel.length;
        return <li key={segment} style={{ '--tone': SPOT_TONE[segment], '--share': share } as CSSProperties}>
          <span className="gs-stats__name"><SegmentFace segment={segment} size={12} />{SEGMENT_NAME[segment]}</span>
          <span className="gs-stats__bar" aria-hidden="true"><i /><em style={{ left: `${expected * 100}%` }} /></span>
          <b>{Math.round(share * 100)}%</b>
        </li>;
      })}
    </ul>
    <p className="dby-muted">{rows.length} vòng gần nhất{best ? ` · lớn nhất ${times(best)}` : ''}. Vạch mảnh là tỷ lệ theo số ô trên bánh xe.</p>
  </div>;
}

export function TycoonMineList({ rows, loading }: { rows: readonly TycoonMine[]; loading: boolean }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi vòng nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      const spots = SPOTS.filter(spot => (row.stakes[spot] ?? 0) > 0);
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{spots.map(spot => `${SEGMENT_NAME[spot]} ${stakeLabel(row.stakes[spot]!)}`).join(' · ')}</strong>
          <span>{new Date(row.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{row.outcome ? ` · ra ${SEGMENT_NAME[row.outcome]}` : ' · đang quay'}</span>
        </div>
        <b>{row.settled ? signedEmber(net) : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}
