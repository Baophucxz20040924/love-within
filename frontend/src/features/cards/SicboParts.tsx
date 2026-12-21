import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  PAIRS, TOTALS, baseOdds, diceTotal, formatEmber, isTriple, kindOf, signedEmber, spotFaces, spotName, verdict,
} from './sicboLogic';
import type { Dice, SicboMine, SicboRoadRow, SicboSpot, Strike } from './sicboTypes';

/** Where the pips sit on a 100×100 face. Asian dice: the 1 and the 4 are red. */
const PIPS: Record<number, [number, number][]> = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[27, 27], [50, 50], [73, 73]],
  4: [[29, 29], [71, 29], [29, 71], [71, 71]],
  5: [[27, 27], [73, 27], [50, 50], [27, 73], [73, 73]],
  6: [[29, 24], [71, 24], [29, 50], [71, 50], [29, 76], [71, 76]],
};
const RED = new Set([1, 4]);

/** A flat die face, for the board, the road and the dialogs. */
export function DieGlyph({ value, size = 16, className }: { value: number; size?: number; className?: string }) {
  return <svg className={`sb-glyph${className ? ` ${className}` : ''}`} width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
    <rect x="3" y="3" width="94" height="94" rx="22" fill="#fffaf2" stroke="rgba(0,0,0,.18)" strokeWidth="3" />
    {PIPS[value]?.map(([x, y], index) => <circle key={index} cx={x} cy={y} r={value === 1 ? 14 : 9.5} fill={RED.has(value) ? '#d8263b' : '#1d1a24'} />)}
  </svg>;
}

/**
 * Where three dice can lie on the plate, seen from above (centres in % of the plate; never touching, all well inside
 * the bowl's rim). A round picks one, and a turn for each die, from its id, so every screen shows the same throw.
 */
const THROWS: readonly (readonly [number, number])[][] = [
  [[37, 40], [62, 38], [49, 62]],
  [[35, 54], [55, 34], [64, 60]],
  [[40, 34], [38, 60], [63, 48]],
  [[34, 44], [58, 62], [63, 36]],
];
function throwOf(key: string): { x: number; y: number; turn: number }[] {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0;
  const spots = THROWS[hash % THROWS.length]!;
  return spots.map(([x, y], index) => ({ x, y, turn: ((hash >>> (index * 7 + 3)) % 70) - 35 }));
}

/** One die seen from above: its top face, bevelled, turned the way it fell. */
export function DieTop({ value, x, y, turn }: { value: number; x: number; y: number; turn: number }) {
  return <span className="sb-die" style={{ left: `${x}%`, top: `${y}%`, '--turn': `${turn}deg` } as CSSProperties}>
    <svg viewBox="0 0 100 100" aria-hidden="true">
      {PIPS[value]?.map(([cx, cy], index) => <circle key={index} cx={cx} cy={cy} r={value === 1 ? 15 : 10} fill={RED.has(value) ? '#d8263b' : '#1d1a24'} />)}
    </svg>
  </span>;
}

/**
 * The plate seen from above (a gold rim, a porcelain band, red felt) with the three dice where they fell; the bowl
 * (`cover`) sits over it while the dice are shaken and until it is lifted. The whole plate shakes with the shaker.
 */
export function DicePlate({ dice, throwKey, shaking, cover }: { dice: Dice; throwKey: string; shaking: boolean; cover: ReactNode }) {
  const lie = throwOf(throwKey);
  return <div className={`sb-plate${shaking ? ' is-shaking' : ''}`}>
    <div className="sb-plate__dish" aria-hidden="true" />
    <div className="sb-plate__dice" role="img" aria-label={`Ba viên xúc xắc: ${dice.join(', ')}`}>
      {dice.map((value, index) => <DieTop key={index} value={value} {...lie[index]!} />)}
    </div>
    {cover}
  </div>;
}

/**
 * `up`: off the plate (betting). `shaking`: down over the plate, the dice rattling under it. `closed`: still, waiting to
 * be lifted. `open`: lifted away (by the player, or by itself when the time is up).
 */
export type CoverState = 'up' | 'shaking' | 'closed' | 'open';
/** How far (a share of the bowl's height) it must be pushed before letting go lifts it off. */
const OPEN_SHARE = 0.55;

interface DiceCoverProps {
  state: CoverState;
  /** Seconds before it opens by itself, while it is closed. */
  secondsLeft: number | null;
  onOpen: () => void;
  /** The player took hold of it (a sound), or tapped it without pushing (it wobbles and says how to open it). */
  onGrab?: () => void;
  onNudge?: () => void;
}

/**
 * The bowl over the plate, seen from above. While it is closed the player slides it off with a finger or the mouse,
 * in any direction: it follows the hand, uncovering the dice under it, lifts away once pushed past half its width,
 * and slides back if let go short of that. A tap only wobbles it; the keyboard (Enter or Space) lifts it at once.
 */
export function DiceCover({ state, secondsLeft, onOpen, onGrab, onNudge }: DiceCoverProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const hold = useRef<{ id: number; x: number; y: number; size: number; moved: boolean } | null>(null);
  const [offset, setOffset] = useState<{ x: number; y: number } | null>(null);
  const [fly, setFly] = useState({ x: 0, y: -1 });
  const [nudges, setNudges] = useState(0);
  const closed = state === 'closed';

  useEffect(() => {
    if (state === 'closed') return;
    hold.current = null;
    setOffset(null);
    if (state === 'up') setFly({ x: 0, y: -1 });
  }, [state]);

  function grab(event: ReactPointerEvent<HTMLButtonElement>) {
    if (!closed || !ref.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    hold.current = { id: event.pointerId, x: event.clientX, y: event.clientY, size: ref.current.getBoundingClientRect().height, moved: false };
    onGrab?.();
  }
  function move(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = hold.current;
    if (!current || current.id !== event.pointerId) return;
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    if (Math.hypot(x, y) > 6) current.moved = true;
    setOffset({ x, y });
  }
  function release(event: ReactPointerEvent<HTMLButtonElement>) {
    const current = hold.current;
    if (!current || current.id !== event.pointerId) return;
    hold.current = null;
    const x = event.clientX - current.x;
    const y = event.clientY - current.y;
    const distance = Math.hypot(x, y);
    setOffset(null);
    if (distance >= current.size * OPEN_SHARE) {
      setFly({ x: x / distance, y: y / distance });
      onOpen();
    } else if (!current.moved) {
      setNudges(count => count + 1);
      onNudge?.();
    }
  }
  function cancel() {
    hold.current = null;
    setOffset(null);
  }

  const share = offset && ref.current ? Math.min(1, Math.hypot(offset.x, offset.y) / (ref.current.getBoundingClientRect().height * OPEN_SHARE)) : 0;
  return <button ref={ref} type="button" className={`sb-cover is-${state}${offset ? ' is-dragging' : ''}`} tabIndex={closed ? 0 : -1} aria-hidden={!closed || undefined}
    aria-label={closed ? `Mở bát xem xúc xắc${secondsLeft !== null ? `, tự mở sau ${secondsLeft} giây` : ''}` : undefined}
    style={{ '--fx': fly.x, '--fy': fly.y, ...(offset ? { transform: `translate(${offset.x}px, ${offset.y}px) scale(1.03)` } : {}) } as CSSProperties}
    onPointerDown={grab} onPointerMove={move} onPointerUp={release} onPointerCancel={cancel} onLostPointerCapture={cancel}
    // Only the keyboard clicks it (a pointer's click comes after its own release, which already did what it should).
    onClick={event => { if (closed && event.detail === 0) onOpen(); }}>
    <span key={nudges} className={`sb-cover__bowl${nudges ? ' is-nudged' : ''}`} aria-hidden="true">
      <span className="sb-cover__ring" />
      <span className="sb-cover__knob"><span className="sb-cover__emblem" /></span>
    </span>
    {closed && <span className="sb-cover__hint" aria-hidden="true" style={{ opacity: 1 - share }}>
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 9 2 12l3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" /></svg>
      Kéo bát để mở
    </span>}
  </button>;
}

const shortEmber = (value: number) => (value >= 1_000_000 ? `${(value / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}M`
  : value >= 1_000 ? `${(value / 1_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}K` : String(value));

/** What a struck spot pays, as shown on its badge (a single shows two dice / three dice). */
export const strikeLabel = (strike: Strike) => (strike.odds3 ? `${strike.odds}/${strike.odds3}` : String(strike.odds));

const SPOT_RANGE: Record<string, string> = { small: '4 – 10', big: '11 – 17', odd: 'Tổng lẻ', even: 'Tổng chẵn' };

export interface SpotCellProps {
  spot: SicboSpot;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  note: string | null;
  /** Lightning on this spot, once it has struck on screen. */
  strike: Strike | null;
  /** The strike's place in the order lightning falls (for its delay). */
  strikeOrder: number;
  outcome: 'win' | 'lose' | null;
  onBet: () => void;
  /** A dragged chip or stack is over this spot. */
  dropOver?: boolean;
  /** Starts dragging this spot's stack to another spot. */
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** One betting spot: its dice or name, its odds (raised by lightning), the player's stake on it. */
export function SpotCell({ spot, placed, pending, chip, disabled, note, strike, strikeOrder, outcome, onBet, dropOver, onStackDown }: SpotCellProps) {
  const kind = kindOf(spot);
  const staked = placed + pending;
  const faces = spotFaces(spot);
  const odds = kind === 'single' ? '1·2·3' : String(baseOdds(spot));
  const name = spotName(spot);
  return <button type="button" className={`sb-spot sb-spot--${kind}${spot === 'small' || spot === 'big' ? ` sb-spot--${spot}` : ''}`} disabled={disabled} onClick={onBet}
    data-spot={spot} data-drop-spot={spot} data-drop-over={dropOver || undefined} data-outcome={outcome ?? undefined} data-struck={strike ? '' : undefined} style={{ '--order': strikeOrder } as CSSProperties}
    aria-label={`${name}, trả ${strike ? `${strikeLabel(strike)} ăn 1 nhờ sét` : `${kind === 'single' ? '1, 2 hoặc 3' : odds} ăn 1`}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}`}>
    <span className="sb-spot__face" aria-hidden="true">
      {kind === 'basic' && <><strong>{name}</strong><small>{SPOT_RANGE[spot]}</small></>}
      {kind === 'total' && <strong>{spot.slice('total'.length)}</strong>}
      {kind === 'anyTriple' && <span className="sb-spot__any"><b>Bộ ba</b><b>bất kỳ</b></span>}
      {faces.length > 0 && <span className="sb-spot__dice">{faces.map((face, index) => <DieGlyph key={index} value={face} />)}</span>}
    </span>
    <span className={`sb-spot__odds${strike ? ' is-struck' : ''}`} aria-hidden="true">{strike && <BoltIcon size={9} />}{strike ? `${strikeLabel(strike)}:1` : `${odds}:1`}</span>
    {staked > 0 && <span className={`sb-spot__stake${pending > 0 ? ' is-pending' : ''}${onStackDown ? ' dby-grab' : ''}`} aria-hidden="true" onPointerDown={onStackDown}><i className="dby-coin" />{shortEmber(staked)}</span>}
  </button>;
}

export function BoltIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 2 4 13.5h6.2L9 22l10-12.5h-6.3L13.5 2z" fill="currentColor" /></svg>;
}

/** The board's sections in order; each renders its spots through `cell`. */
export function BetBoard({ cell }: { cell: (spot: SicboSpot) => ReactNode }) {
  const faces = [1, 2, 3, 4, 5, 6];
  return <div className="sb-board">
    <div className="sb-row sb-row--basic">{['small', 'odd', 'even', 'big'].map(cell)}</div>
    <div className="sb-row sb-row--totals" role="group" aria-label="Tổng điểm">{TOTALS.map(total => cell(`total${total}`))}</div>
    <div className="sb-row sb-row--triples" role="group" aria-label="Đôi và bộ ba">
      {faces.map(face => cell(`double${face}`))}
      {cell('anyTriple')}
      {faces.map(face => cell(`triple${face}`))}
    </div>
    <div className="sb-row sb-row--combos" role="group" aria-label="Cặp hai số">{PAIRS.map(([a, b]) => cell(`combo${a}${b}`))}</div>
    <div className="sb-row sb-row--singles" role="group" aria-label="Số đơn">{faces.map(face => cell(`single${face}`))}</div>
  </div>;
}

/** Lightning on the stage: each struck spot and its new odds, appearing one by one as the bolts fall. */
export function StrikeStrip({ strikes, shown }: { strikes: readonly Strike[]; shown: number }) {
  return <ol className="sb-strikes" aria-label="Các ô trúng sét">
    {strikes.slice(0, shown).map(strike => <li key={strike.spot} className="sb-strike">
      <BoltIcon size={14} /><span>{spotName(strike.spot)}</span><b>{strikeLabel(strike)}:1</b>
    </li>)}
  </ol>;
}

/** The last results, newest first: three dice, the total, Tài / Xỉu / Bão. Each opens its seed check. */
export function SicboRoad({ rows, onPick }: { rows: readonly SicboRoadRow[]; onPick: (id: string) => void }) {
  if (!rows.length) return <p className="dby-muted">Chưa có vòng nào kết thúc.</p>;
  return <ol className="sb-road" aria-label="Kết quả gần nhất, mới trước">
    {rows.slice(0, 40).map(row => {
      const word = verdict(row.dice);
      return <li key={row.id}>
        <button type="button" className="sb-road__item" data-verdict={word === 'Tài' ? 'big' : word === 'Xỉu' ? 'small' : 'triple'}
          aria-label={`${row.dice.join(', ')}: tổng ${row.total}, ${word}. Xem kiểm chứng`} onClick={() => onPick(row.id)}>
          <span className="sb-road__dice">{row.dice.map((value, index) => <DieGlyph key={index} value={value} size={13} />)}</span>
          <b>{row.total}</b>
          <i>{word === 'Tài' ? 'T' : word === 'Xỉu' ? 'X' : 'B'}</i>
        </button>
      </li>;
    })}
  </ol>;
}

/** From the last rounds: how often Tài, Xỉu and a triple came up, and how often each face showed (hot and cold). */
export function SicboStats({ rows }: { rows: readonly SicboRoadRow[] }) {
  if (!rows.length) return null;
  const big = rows.filter(row => !isTriple(row.dice) && row.total >= 11).length;
  const triples = rows.filter(row => isTriple(row.dice)).length;
  const small = rows.length - big - triples;
  const faces = [1, 2, 3, 4, 5, 6].map(face => ({ face, count: rows.reduce((sum, row) => sum + row.dice.filter(value => value === face).length, 0) }));
  const most = Math.max(...faces.map(item => item.count));
  const least = Math.min(...faces.map(item => item.count));
  const share = (count: number) => `${Math.round((count / rows.length) * 100)}%`;
  return <div className="sb-stats">
    <div className="sb-stats__split" aria-label={`${rows.length} vòng gần nhất: Tài ${share(big)}, Xỉu ${share(small)}, bộ ba ${triples} lần`}>
      <span className="is-big" style={{ flexGrow: Math.max(big, 0.5) }}>Tài {share(big)}</span>
      {triples > 0 && <span className="is-triple" style={{ flexGrow: Math.max(triples, 0.5) }}>{triples}</span>}
      <span className="is-small" style={{ flexGrow: Math.max(small, 0.5) }}>Xỉu {share(small)}</span>
    </div>
    <ul className="sb-stats__faces" aria-label="Số lần mỗi mặt ra">
      {faces.map(({ face, count }) => <li key={face} data-heat={count === most ? 'hot' : count === least ? 'cold' : undefined}>
        <span className="sb-stats__bar"><span style={{ height: `${most ? Math.max(8, (count / most) * 100) : 8}%` }} /></span>
        <DieGlyph value={face} size={16} />
        <small>{count}</small>
      </li>)}
    </ul>
    <p className="sb-stats__note">{rows.length} vòng gần nhất · bộ ba {triples} lần · <b className="is-hot">nóng</b> / <b className="is-cold">lạnh</b> theo số lần ra</p>
  </div>;
}

export function SicboMineList({ rows, loading }: { rows: readonly SicboMine[]; loading: boolean }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi vòng nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      const spots = Object.keys(row.stakes).filter(spot => (row.stakes[spot] ?? 0) > 0);
      const text = spots.slice(0, 3).map(spot => `${spotName(spot)} ${formatEmber(row.stakes[spot]!)}`).join(' · ') + (spots.length > 3 ? ` · +${spots.length - 3} ô` : '');
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{text}</strong>
          <span>{new Date(row.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{row.dice ? ` · ${row.dice.join('-')} · tổng ${diceTotal(row.dice)} ${verdict(row.dice)}` : ' · đang lắc'}</span>
        </div>
        <b>{row.settled ? signedEmber(net) : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}
