import { useEffect, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { SPOT_COLOR, SPOT_NAME, SPOT_SHORT, formatEmber, isBonus, segmentDeg, signedEmber, spinAngle, times } from './crazyLogic';
import { stakeLabel } from './derbyLogic';
import type { BonusSpot, CrazyMine, CrazyRoadRow, CrazySpot, TopSlot } from './crazyTypes';

/** Drawn icons for the four bonus games (our own shapes). */
export function BonusIcon({ spot, size = 22 }: { spot: BonusSpot; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (spot === 'coin') return <svg {...common}><ellipse cx="12" cy="12" rx="8.5" ry="8.5" /><path d="M12 6.5c-1.6 1.7-2.4 3.5-2.4 5.5s.8 3.8 2.4 5.5c1.6-1.7 2.4-3.5 2.4-5.5S13.6 8.2 12 6.5Z" fill="currentColor" fillOpacity=".25" /></svg>;
  if (spot === 'chests') return <svg {...common}><path d="M4 10h16v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-9Z" /><path d="M4 10V8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2" /><path d="M4 13h16" /><rect x="10.5" y="11.5" width="3" height="3.5" rx=".6" fill="currentColor" /></svg>;
  if (spot === 'pachinko') return <svg {...common}>{[[7, 7], [12, 7], [17, 7], [9.5, 11], [14.5, 11], [7, 15], [12, 15], [17, 15]].map(([x, y]) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.1" fill="currentColor" />)}<circle cx="12" cy="3.5" r="2" fill="currentColor" fillOpacity=".5" /><path d="M4 20h16M8 18v2M12 18v2M16 18v2" /></svg>;
  return <svg {...common}><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2" fill="currentColor" />{[0, 45, 90, 135].map(angle => <path key={angle} d="M12 3.5v17" transform={`rotate(${angle} 12 12)`} strokeOpacity=".55" />)}<path d="m12 1 1.6 2.6h-3.2Z" fill="currentColor" stroke="none" /></svg>;
}

export interface WheelSegment { label: string; color: string; ink?: string; small?: boolean }
export interface WheelSpin { startAt: number; duration: number; position: number }

interface SpinningWheelProps {
  segments: readonly WheelSegment[];
  /** Spins in order, on server time; the wheel rests between them where the last one ended. */
  spins: readonly WheelSpin[];
  clockOffset: number;
  /** A new key keeps the wheel where it is and plays the new spins from there. */
  restKey: string;
  turns?: number;
  onTick?: () => void;
  label: string;
  children?: ReactNode;
}

const point = (cx: number, cy: number, r: number, degrees: number) => {
  const rad = (degrees * Math.PI) / 180;
  return `${(cx + r * Math.sin(rad)).toFixed(2)} ${(cy - r * Math.cos(rad)).toFixed(2)}`;
};

/**
 * A prize wheel drawn in SVG and turned every frame from the server's schedule, so every screen shows the same angle
 * at the same moment. The pointer is at the top; `position` counts segments clockwise from it.
 */
export function SpinningWheel({ segments, spins, clockOffset, restKey, turns = 5, onTick, label, children }: SpinningWheelProps) {
  const rotor = useRef<SVGGElement>(null);
  const live = useRef({ spins, clockOffset, onTick, turns });
  live.current = { spins, clockOffset, onTick, turns };
  const angle = useRef(0);
  const base = useRef({ key: restKey, from: 0 });
  if (base.current.key !== restKey) base.current = { key: restKey, from: angle.current % 360 };
  const count = segments.length;

  useEffect(() => {
    let raf = 0;
    let lastSegment = -1;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { spins: plan, clockOffset: offset, onTick: tick, turns: around } = live.current;
      const now = Date.now() + offset;
      let current = base.current.from;
      let moving = false;
      for (const spin of plan) {
        if (now < spin.startAt) break;
        const progress = (now - spin.startAt) / spin.duration;
        const end = spinAngle(current, spin.position, count, 1, around);
        if (progress < 1) { current = spinAngle(current, spin.position, count, progress, around); moving = true; break; }
        current = end;
      }
      angle.current = current;
      if (rotor.current) rotor.current.style.transform = `rotate(${current}deg)`;
      const under = Math.floor((((360 - (current % 360)) % 360) / segmentDeg(count)) % count);
      if (moving && under !== lastSegment) tick?.();
      lastSegment = under;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [count]);

  const deg = segmentDeg(count);
  return <div className="cz-wheel" role="img" aria-label={label}>
    <svg viewBox="0 0 320 320" className="cz-wheel__svg">
      <defs>
        <radialGradient id="cz-hub" cx=".5" cy=".4" r=".6"><stop offset="0" stopColor="#fff3c4" /><stop offset=".5" stopColor="#ffb13d" /><stop offset="1" stopColor="#b8460f" /></radialGradient>
      </defs>
      <circle cx="160" cy="160" r="156" fill="#1b1430" stroke="rgba(255, 210, 140, .55)" strokeWidth="4" />
      <g ref={rotor} className="cz-wheel__rotor" style={{ transformOrigin: '160px 160px' }}>
        {segments.map((segment, index) => {
          const a0 = index * deg;
          const a1 = a0 + deg;
          return <g key={index}>
            <path d={`M160 160 L${point(160, 160, 148, a0)} A148 148 0 0 1 ${point(160, 160, 148, a1)} Z`} fill={segment.color} stroke="rgba(10, 8, 20, .55)" strokeWidth=".8" />
            <text x="160" y={segment.small ? 36 : 34} transform={`rotate(${a0 + deg / 2} 160 160)`} textAnchor="middle" dominantBaseline="middle"
              className={`cz-wheel__label${segment.small ? ' is-small' : ''}`} fill={segment.ink ?? '#14101f'}>{segment.label}</text>
            <circle cx={point(160, 160, 151, a0).split(' ')[0]} cy={point(160, 160, 151, a0).split(' ')[1]} r="1.8" fill="#ffe3a6" />
          </g>;
        })}
        <circle cx="160" cy="160" r="96" fill="rgba(10, 8, 22, .28)" />
      </g>
      <circle cx="160" cy="160" r="40" fill="url(#cz-hub)" stroke="#7a3008" strokeWidth="3" />
      <path d="M160 130c-9 10-12 18-12 26a12 12 0 0 0 24 0c0-8-3-16-12-26Z" fill="#fff6d6" opacity=".9" />
    </svg>
    <span className="cz-wheel__pointer" aria-hidden="true" />
    {children}
  </div>;
}

/** The main wheel's 54 segments: numbers in their colours, bonus games as short words on their colour. */
export function mainSegments(layout: readonly CrazySpot[]): WheelSegment[] {
  return layout.map(spot => ({ label: isBonus(spot) ? SPOT_SHORT[spot].toUpperCase() : spot, color: SPOT_COLOR[spot], ink: isBonus(spot) ? '#fff' : '#14101f', small: isBonus(spot) }));
}

const REEL_SPOTS = ['1', '2', '5', '10', 'Xu', 'Rương', 'Than', 'Lò'];
const REEL_MULTIPLIERS = ['2', '3', '5', '7', '10', '15', '20', '25', '50'];

/** One reel window of a fixed size: a strip of items rolling while it runs, then the one it stopped on. */
function Reel({ items, value, running, mult, tone }: { items: readonly string[]; value: string; running: boolean; mult?: boolean; tone: string }) {
  return <span className={`cz-slot__reel${mult ? ' cz-slot__reel--mult' : ''}`} style={{ '--tone': tone } as CSSProperties} aria-hidden="true">
    {running
      // Two copies of the strip, so rolling it up by half loops without a jump.
      ? <span className="cz-slot__strip">{[...items, ...items].map((item, index) => <span key={index}>{item}</span>)}</span>
      : <span className="cz-slot__value">{value}</span>}
  </span>;
}

/**
 * The multiplier slot over the wheel: a reel of spots and a reel of multipliers. They roll, then land; when they line
 * up the spot glows with its multiplier for this spin. Every part has a fixed width, so the bar never changes size.
 */
export function TopSlotReels({ top, state }: { top: TopSlot | null; state: 'idle' | 'running' | 'landed' }) {
  const shown = state === 'landed' && top ? top : null;
  const running = state === 'running';
  return <div className={`cz-slot is-${state}${shown?.hit ? ' is-hit' : ''}`} role="status"
    aria-label={shown ? (shown.hit ? `Máy nhân thưởng: ${SPOT_NAME[shown.spot]} ${times(shown.multiplier)}` : 'Máy nhân thưởng không khớp') : 'Máy nhân thưởng'}>
    <span className="cz-slot__title">Máy nhân thưởng</span>
    <Reel items={REEL_SPOTS} running={running} tone={shown ? SPOT_COLOR[shown.spot] : '#8a7fb0'} value={shown ? (isBonus(shown.spot) ? SPOT_SHORT[shown.spot] : shown.spot) : '?'} />
    <span className="cz-slot__x" aria-hidden="true">×</span>
    <Reel items={REEL_MULTIPLIERS} running={running} mult tone="#ffd27a" value={shown ? String(shown.multiplier) : '?'} />
    <span className="cz-slot__verdict">{shown ? (shown.hit ? 'Khớp!' : 'Trượt') : ''}</span>
  </div>;
}

interface SpotButtonProps {
  spot: CrazySpot;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  note: string | null;
  /** The multiplier slot's multiplier on this spot this spin, once landed. */
  boost: number | null;
  outcome: 'win' | 'lose' | null;
  onBet: () => void;
  /** A dragged chip or stack is over this spot. */
  dropOver?: boolean;
  /** Starts dragging this spot's stack to another spot. */
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

export function SpotButton({ spot, placed, pending, chip, disabled, note, boost, outcome, onBet, dropOver, onStackDown }: SpotButtonProps) {
  const staked = placed + pending;
  const bonus = isBonus(spot);
  return <button type="button" className={`cz-spot${bonus ? ' cz-spot--bonus' : ''}`} style={{ '--tone': SPOT_COLOR[spot] } as CSSProperties}
    data-outcome={outcome ?? undefined} disabled={disabled} onClick={onBet} data-drop-spot={spot} data-drop-over={dropOver || undefined}
    aria-label={`${bonus ? SPOT_NAME[spot] : `Ô ${spot}`}${bonus ? ', vào trò thưởng' : `, trả 1 ăn ${spot}`}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}`}>
    {boost && <span className="cz-spot__boost">{times(boost)}</span>}
    <span className="cz-spot__face">{bonus ? <BonusIcon spot={spot as BonusSpot} size={26} /> : spot}</span>
    <span className="cz-spot__name">{bonus ? SPOT_NAME[spot] : `1 ăn ${spot}`}</span>
    <span className={`cz-spot__stake${onStackDown ? ' dby-grab' : ''}`} data-empty={staked === 0 || undefined} onPointerDown={onStackDown}
      title={onStackDown ? 'Kéo sang ô khác để chuyển' : undefined}>
      {staked > 0 ? <><i className="dby-coin" aria-hidden="true" />{stakeLabel(staked)}{pending > 0 && <small> đang gửi</small>}</> : note ?? ' '}
    </span>
  </button>;
}

/** The last results, newest first: the segment, and for a bonus game the best multiplier it offered. */
export function CrazyRoad({ rows, onPick }: { rows: readonly CrazyRoadRow[]; onPick: (id: string) => void }) {
  if (!rows.length) return <p className="dby-muted">Chưa có vòng nào kết thúc.</p>;
  const counts = new Map<CrazySpot, number>();
  for (const row of rows) counts.set(row.outcome, (counts.get(row.outcome) ?? 0) + 1);
  return <div className="cz-road">
    <ol className="cz-road__list" aria-label="Kết quả gần nhất, mới trước">
      {rows.map(row => <li key={row.id}>
        <button type="button" className={`cz-chip${isBonus(row.outcome) ? ' cz-chip--bonus' : ''}`} style={{ '--tone': SPOT_COLOR[row.outcome] } as CSSProperties}
          aria-label={`${SPOT_NAME[row.outcome]}${row.top.hit && row.top.spot === row.outcome ? `, máy nhân ${times(row.top.multiplier)}` : ''}${isBonus(row.outcome) && row.best ? `, cao nhất ${times(row.best)}` : ''}. Xem kiểm chứng`}
          onClick={() => onPick(row.id)}>
          {isBonus(row.outcome) ? <BonusIcon spot={row.outcome as BonusSpot} size={15} /> : row.outcome}
          {isBonus(row.outcome) && row.best ? <small>{times(row.best)}</small> : row.top.hit && row.top.spot === row.outcome ? <small>{times(row.top.multiplier)}</small> : null}
        </button>
      </li>)}
    </ol>
    <p className="cz-road__counts">{(['1', '2', '5', '10', 'coin', 'chests', 'pachinko', 'crazy'] as CrazySpot[]).map(spot => <span key={spot}><i style={{ background: SPOT_COLOR[spot] }} />{isBonus(spot) ? SPOT_SHORT[spot] : `Ô ${spot}`}: <b>{counts.get(spot) ?? 0}</b></span>)}</p>
  </div>;
}

export function CrazyMineList({ rows, loading }: { rows: readonly CrazyMine[]; loading: boolean }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi vòng nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      const spots = (Object.keys(row.stakes) as CrazySpot[]).filter(spot => row.stakes[spot] > 0).map(spot => `${SPOT_SHORT[spot]} ${stakeLabel(row.stakes[spot])}`).join(' · ');
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{spots}</strong>
          <span>{new Date(row.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{row.outcome ? ` · ra ${SPOT_NAME[row.outcome]}` : ' · đang quay'}</span>
        </div>
        <b>{row.settled ? signedEmber(net) : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}
