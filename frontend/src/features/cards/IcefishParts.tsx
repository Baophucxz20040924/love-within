import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { FISH, LEAVES, SEGMENT_FILL, SPOTS, SPOT_COLOR, SPOT_NAME, formatEmber, isFish, isLeaf, signedEmber, times } from './icefishLogic';
import { stakeLabel } from './derbyLogic';
import type { ShowSegment } from './ShowWheel';
import type { FishBoost, IcefishFish, IcefishLeaf, IcefishMine, IcefishRoadRow, IcefishSpot, LeafBoost } from './icefishTypes';

// ---- drawn icons (our own shapes) --------------------------------------------------------------------------------------

const FISH_PATH = 'M2.5 12c2.6-4.6 8.6-6.1 13-3.2L21 5.2v13.6l-5.5-3.6c-4.4 2.9-10.4 1.4-13-3.2Z';
const LEAF_PATH = 'M12 2.2c5.4 3.2 8.4 7.4 8.4 11.3A8.4 8.4 0 0 1 12 21.8a8.4 8.4 0 0 1-8.4-8.3C3.6 9.6 6.6 5.4 12 2.2Z';

export function FishIcon({ fish, size = 22 }: { fish: IcefishFish; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={FISH_PATH} fill={SPOT_COLOR[fish]} stroke="rgba(6, 16, 36, .6)" strokeWidth="1" strokeLinejoin="round" />
    <path d="M9.6 8.6c1.4 1.8 1.4 5 0 6.8" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.1" strokeLinecap="round" />
    <circle cx="6.4" cy="11" r="1.25" fill="#0b1630" /><circle cx="6.1" cy="10.7" r=".4" fill="#fff" />
  </svg>;
}

export function LeafIcon({ leaf, size = 22 }: { leaf: IcefishLeaf; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path d={LEAF_PATH} fill={SPOT_COLOR[leaf]} stroke="rgba(6, 30, 36, .55)" strokeWidth="1" />
    <path d="M12 6.5v14M12 11l-3.6-2.4M12 11l3.6-2.4M12 15l-4.4-2.6M12 15l4.4-2.6" fill="none" stroke="rgba(6, 40, 46, .45)" strokeWidth="1" strokeLinecap="round" />
  </svg>;
}

export function SpotIcon({ spot, size = 22 }: { spot: IcefishSpot; size?: number }) {
  return isFish(spot) ? <FishIcon fish={spot} size={size} /> : <LeafIcon leaf={spot} size={size} />;
}

/** Symbols for the wheel's segments. */
export function IcefishDefs() {
  return <>
    <symbol id="if-leaf1" viewBox="0 0 24 24"><path d={LEAF_PATH} fill="#1f8fb8" /><path d="M12 6.5v14" stroke="#d8f2ff" strokeWidth="1.2" /></symbol>
    <symbol id="if-leaf2" viewBox="0 0 24 24"><path d={LEAF_PATH} fill="#0f5d3a" /><path d="M12 6.5v14" stroke="#5fd49b" strokeWidth="1.2" /></symbol>
    {FISH.map(fish => <symbol key={fish} id={`if-fish-${fish}`} viewBox="0 0 24 24">
      <path d={FISH_PATH} fill="#fff" stroke="rgba(6, 16, 36, .7)" strokeWidth="1.1" strokeLinejoin="round" />
      <path d={FISH_PATH} fill={SPOT_COLOR[fish]} opacity=".35" />
      <circle cx="6.4" cy="11" r="1.4" fill="#0b1630" />
    </symbol>)}
  </>;
}

/** The 53 wheel segments; the boosted leaf segment shows its tag, a boosted fish glows on all its segments. */
export function icefishSegments(wheel: readonly IcefishSpot[], leafBoost: LeafBoost | null, fishBoost: FishBoost | null): ShowSegment[] {
  return wheel.map((spot, index) => {
    if (isLeaf(spot)) {
      return { fill: SEGMENT_FILL[spot], ink: spot === 'leaf1' ? '#0d4f6b' : '#08331f', icon: `if-${spot}`, label: spot === 'leaf1' ? '1' : '2', badge: leafBoost?.segment === index ? times(leafBoost.multiplier) : null };
    }
    const boosted = fishBoost?.fish === spot;
    return { fill: SEGMENT_FILL[spot], ink: '#fff', icon: `if-fish-${spot}`, badge: boosted ? times(fishBoost.multiplier) : null, hot: boosted };
  });
}

// ---- the board ---------------------------------------------------------------------------------------------------------

export interface IcefishSpotProps {
  spot: IcefishSpot;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  note: string | null;
  /** The boost this spot carries this spin, once it has landed. */
  boost: number | null;
  range: readonly [number, number] | null;
  outcome: 'win' | 'lose' | null;
  onBet: () => void;
  dropOver?: boolean;
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function IcefishSpotCell({ spot, placed, pending, chip, disabled, note, boost, range, outcome, onBet, dropOver, onStackDown }: IcefishSpotProps) {
  const staked = placed + pending;
  const pays = isLeaf(spot) ? '1 ăn 1' : range ? `${times(range[0])} – ${times(range[1])}` : 'Câu cá';
  return <button type="button" className={`if-spot if-spot--${isLeaf(spot) ? 'leaf' : 'fish'}`} style={{ '--tone': SPOT_COLOR[spot] } as CSSProperties} data-spot={spot}
    data-outcome={outcome ?? undefined} data-boost={boost ? '' : undefined} disabled={disabled} onClick={onBet} data-drop-spot={spot} data-drop-over={dropOver || undefined}
    aria-label={`${SPOT_NAME[spot]}, ${pays}${boost ? `, tăng lực ${times(boost)}` : ''}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}`}>
    {boost && <span className="if-spot__boost">{isLeaf(spot) ? `1 ô ${times(boost)}` : times(boost)}</span>}
    <span className="if-spot__art"><SpotIcon spot={spot} size={isLeaf(spot) ? 30 : 34} /></span>
    <span className="if-spot__name">{SPOT_NAME[spot]}</span>
    <span className="if-spot__pays">{pays}</span>
    <span className={`if-spot__stake${onStackDown ? ' dby-grab' : ''}${pending > 0 ? ' is-pending' : ''}`} data-empty={staked === 0 || undefined} onPointerDown={onStackDown}
      title={onStackDown ? 'Kéo sang ô khác để chuyển' : undefined}>
      {staked > 0 ? <><i className="dby-coin" aria-hidden="true" />{stakeLabel(staked)}</> : ' '}
    </span>
  </button>;
}

/** The board: the two leaves across the top, the three fish under them. */
export function IcefishBoard({ cell }: { cell: (spot: IcefishSpot) => ReactNode }) {
  return <div className="if-board">
    <div className="if-board__leaves">{LEAVES.map(cell)}</div>
    <div className="if-board__fish">{FISH.map(cell)}</div>
  </div>;
}

// ---- road, stats, my rounds -----------------------------------------------------------------------------------------

function roadLabel(row: IcefishRoadRow): string {
  return `${SPOT_NAME[row.outcome]}${row.boost > 1 ? `, tăng lực ${times(row.boost)}` : ''}${isFish(row.outcome) ? `, cá ${times(row.multiple)}` : ''}`;
}

/** The last results on the stage, newest first. */
export function IcefishStrip({ rows }: { rows: readonly IcefishRoadRow[] }) {
  return <ol className="gs-strip" aria-label="Kết quả gần nhất">
    {rows.slice(0, 9).map(row => <li key={row.id} className="gs-strip__item" style={{ '--tone': SPOT_COLOR[row.outcome] } as CSSProperties} title={roadLabel(row)}>
      <SpotIcon spot={row.outcome} size={15} />
      {(isFish(row.outcome) || row.boost > 1) && <b>{times(row.multiple)}</b>}
    </li>)}
  </ol>;
}

export function IcefishRoad({ rows, onPick }: { rows: readonly IcefishRoadRow[]; onPick: (id: string) => void }) {
  if (!rows.length) return <p className="dby-muted">Chưa có vòng nào kết thúc.</p>;
  return <ol className="gs-road" aria-label="Kết quả gần nhất, mới trước">
    {rows.map(row => <li key={row.id}>
      <button type="button" className={`gs-road__chip${isFish(row.outcome) ? ' is-bonus' : ''}`} style={{ '--tone': SPOT_COLOR[row.outcome] } as CSSProperties}
        aria-label={`${roadLabel(row)}. Xem kiểm chứng`} onClick={() => onPick(row.id)}>
        <SpotIcon spot={row.outcome} size={16} />
        {isLeaf(row.outcome) ? <span>{row.outcome === 'leaf1' ? '1' : '2'}</span> : null}
        {(isFish(row.outcome) || row.boost > 1) && <small>{times(row.multiple)}</small>}
      </button>
    </li>)}
  </ol>;
}

/** How often each spot came up in the road's rounds, against how often the wheel would give it. */
export function IcefishStats({ rows, wheel }: { rows: readonly IcefishRoadRow[]; wheel: readonly IcefishSpot[] }) {
  if (!rows.length) return null;
  const best = rows.filter(row => isFish(row.outcome)).reduce((top, row) => Math.max(top, row.multiple), 0);
  return <div className="gs-stats">
    <ul className="gs-stats__bars">
      {SPOTS.map(spot => {
        const count = rows.filter(row => row.outcome === spot).length;
        const share = count / rows.length;
        const expected = wheel.filter(item => item === spot).length / wheel.length;
        return <li key={spot} style={{ '--tone': SPOT_COLOR[spot], '--share': share } as CSSProperties}>
          <span className="gs-stats__name"><SpotIcon spot={spot} size={14} />{SPOT_NAME[spot]}</span>
          <span className="gs-stats__bar" aria-hidden="true"><i /><em style={{ left: `${expected * 100}%` }} /></span>
          <b>{Math.round(share * 100)}%</b>
        </li>;
      })}
    </ul>
    <p className="dby-muted">{rows.length} vòng gần nhất{best ? ` · cá lớn nhất ${times(best)}` : ''}. Vạch mảnh là tỷ lệ theo số ô trên bánh xe.</p>
  </div>;
}

export function IcefishMineList({ rows, loading }: { rows: readonly IcefishMine[]; loading: boolean }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi vòng nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      const spots = SPOTS.filter(spot => (row.stakes[spot] ?? 0) > 0);
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{spots.map(spot => `${SPOT_NAME[spot]} ${stakeLabel(row.stakes[spot]!)}`).join(' · ')}</strong>
          <span>{new Date(row.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{row.outcome ? ` · ra ${SPOT_NAME[row.outcome]}` : ' · đang quay'}</span>
        </div>
        <b>{row.settled ? signedEmber(net) : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}
