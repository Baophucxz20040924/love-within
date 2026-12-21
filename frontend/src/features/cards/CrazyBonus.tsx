import { useEffect, useRef, type CSSProperties } from 'react';
import { FLAP_COLOR, FLAP_NAME, formatEmber, times } from './crazyLogic';
import { SpinningWheel, type WheelSegment } from './CrazyParts';
import type { BigSegment, BigWheelScript, CoinScript, CrazyTiming, Flapper, PachinkoScript } from './crazyTypes';

const ease = (p: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, p)), 3);
const seconds = (ms: number) => `${Math.max(0, Math.ceil(ms / 1000))}s`;

// ---- Lật Xu Lửa ---------------------------------------------------------------------------------------------------

/** Two faces with their multipliers, then the coin thrown; the face that lands up pays. `t` counts from the game's start. */
export function CoinScene({ coin, t, boost }: { coin: CoinScript; t: number; boost: number }) {
  const shown = t >= 800;
  const toss = Math.min(1, Math.max(0, (t - 2_500) / 3_000));
  const landed = t >= 5_500;
  const turn = ease(toss) * (1_800 + (coin.side === 'blue' ? 180 : 0));
  const lift = Math.sin(toss * Math.PI) * 70;
  const face = (side: 'red' | 'blue') => <div className={`cz-coin__value cz-coin__value--${side}${landed ? (coin.side === side ? ' is-win' : ' is-lose') : ''}`}>
    <span>{side === 'red' ? 'Mặt Lửa' : 'Mặt Nước'}</span>
    <strong>{shown ? times(coin[side]) : '?'}</strong>
  </div>;
  return <div className="cz-scene cz-coin" aria-live="polite">
    {face('red')}
    <div className="cz-coin__stage">
      <div className="cz-coin__coin" style={{ transform: `translateY(${-lift}px) rotateY(${turn}deg)` }} aria-hidden="true">
        <span className="cz-coin__face cz-coin__face--red">Lửa</span>
        <span className="cz-coin__face cz-coin__face--blue">Nước</span>
      </div>
    </div>
    {face('blue')}
    <p className="cz-scene__caption">{landed
      ? `${coin.side === 'red' ? 'Mặt Lửa' : 'Mặt Nước'} · ${times(coin[coin.side])}${boost > 1 ? ` × ${boost} = ${times(coin[coin.side] * boost)}` : ''}`
      : toss > 0 ? 'Tung xu…' : 'Hai mặt, hai hệ số'}</p>
  </div>;
}

// ---- Săn Rương ----------------------------------------------------------------------------------------------------

interface ChestProps {
  count: number;
  grid: number[] | null;
  myPick: number | null;
  canPick: boolean;
  /** Picking still open: ms left. Null once closed. */
  msLeft: number | null;
  boost: number;
  onPick: (index: number) => void;
}

/** 108 covered chests. Backers pick one while the window is open; then every chest opens and yours pays. */
export function ChestScene({ count, grid, myPick, canPick, msLeft, boost, onPick }: ChestProps) {
  const open = grid !== null;
  const mine = myPick !== null && grid ? grid[myPick] ?? null : null;
  return <div className="cz-scene cz-chests">
    <p className="cz-scene__caption">{msLeft !== null
      ? canPick ? `Chọn một rương · còn ${seconds(msLeft)}${myPick !== null ? ` · bạn chọn #${myPick + 1}` : ''}` : `Người cược Săn Rương đang chọn · ${seconds(msLeft)}`
      : mine !== null ? `Rương #${(myPick ?? 0) + 1} của bạn: ${times(mine)}${boost > 1 ? ` × ${boost} = ${times(mine * boost)}` : ''}` : 'Mở rương'}</p>
    <div className="cz-chests__grid" role={canPick && msLeft !== null ? 'radiogroup' : undefined} aria-label="Bảng rương">
      {Array.from({ length: count }, (_, index) => {
        const value = grid?.[index];
        const chosen = myPick === index;
        const content = open ? <b>{times(value ?? 0)}</b> : <span aria-hidden="true" />;
        const style = { '--i': index } as CSSProperties;
        return canPick && msLeft !== null
          ? <button key={index} type="button" role="radio" aria-checked={chosen} aria-label={`Rương ${index + 1}`} className={`cz-chest${chosen ? ' is-mine' : ''}`} style={style} onClick={() => onPick(index)}>{content}</button>
          : <span key={index} className={`cz-chest${chosen ? ' is-mine' : ''}${open ? ' is-open' : ''}${open && value !== undefined && value >= 100 ? ' is-big' : ''}`} style={style}>{content}</span>;
      })}
    </div>
  </div>;
}

// ---- Thác Than ----------------------------------------------------------------------------------------------------

const PACH_W = 320;
const PACH_TOP = 26;
const PACH_ROW = 17;
const pachX = (half: number) => 20 + half * 9.333;

/** A coal dropped through pegs into one of 16 slots; a ×2 slot doubles the board and drops again. */
export function PachinkoScene({ script, t, timing, rows, boost, onBounce }: { script: PachinkoScript; t: number; timing: CrazyTiming; rows: number; boost: number; onBounce?: () => void }) {
  const fall = timing.pachinkoDrop - 1_300;
  const local = t - timing.pachinkoIntro;
  const index = local < 0 ? -1 : Math.min(script.drops.length - 1, Math.floor(local / timing.pachinkoDrop));
  const doneDoubles = script.drops.filter((drop, j) => script.slots[drop.slot] === 'double' && local >= j * timing.pachinkoDrop + fall).length;
  const factor = 2 ** doneDoubles;
  const drop = index >= 0 ? script.drops[index] : null;
  const u = drop ? local - index * timing.pachinkoDrop : 0;
  const progress = drop ? Math.min(1, u / fall) : 0;
  const rowAt = progress * rows;
  const row = Math.min(rows - 1, Math.floor(rowAt));
  const frac = progress >= 1 ? 1 : rowAt - row;
  let half = drop ? drop.start : 0;
  if (drop) for (let r = 0; r < row; r++) half += drop.steps[r]!;
  const x = drop ? pachX(half + (drop.steps[row] ?? 0) * frac) : 0;
  const y = PACH_TOP + (row + frac) * PACH_ROW - Math.sin(frac * Math.PI) * 5;
  const landed = drop && progress >= 1;
  const lastRow = useRef(-1);
  useEffect(() => {
    const key = index * 100 + row;
    if (drop && progress < 1 && key !== lastRow.current) onBounce?.();
    lastRow.current = key;
  }, [index, row, drop, progress, onBounce]);
  const bottom = PACH_TOP + rows * PACH_ROW;
  const final = local >= (script.drops.length - 1) * timing.pachinkoDrop + fall;
  return <div className="cz-scene cz-pachinko">
    <svg viewBox={`0 0 ${PACH_W} ${bottom + 44}`} className="cz-pachinko__svg" aria-hidden="true">
      {Array.from({ length: rows }, (_, r) => Array.from({ length: 31 }, (_, h) => ((h + r) % 2 === 1 ? <circle key={`${r}-${h}`} cx={pachX(h)} cy={PACH_TOP + (r + 0.5) * PACH_ROW} r="2.4" className="cz-peg" /> : null)))}
      {script.slots.map((slot, i) => {
        const hit = landed && drop!.slot === i;
        return <g key={i} className={`cz-pslot${slot === 'double' ? ' is-double' : ''}${hit ? ' is-hit' : ''}`}>
          <rect x={pachX(i * 2) - 9} y={bottom + 4} width="18" height="34" rx="5" />
          <text x={pachX(i * 2)} y={bottom + 22} textAnchor="middle" dominantBaseline="middle">{slot === 'double' ? '×2' : formatEmber(slot * factor)}</text>
        </g>;
      })}
      {drop && <circle cx={x} cy={landed ? bottom + 2 : y} r="6.5" className="cz-coal" />}
    </svg>
    <p className="cz-scene__caption">{final
      ? `Rơi vào ${times(script.multiplier)}${boost > 1 ? ` × ${boost} = ${times(script.multiplier * boost)}` : ''}`
      : landed && script.slots[drop!.slot] === 'double' ? 'GẤP ĐÔI! Cả bảng nhân đôi, thả viên mới…' : index < 0 ? 'Bảng hệ số' : `Viên than ${index + 1}`}</p>
  </div>;
}

// ---- Lò Lửa Lớn -----------------------------------------------------------------------------------------------------

const BIG_COLORS = ['#3b2a6b', '#5a2a4a', '#24476b', '#5b3a1c'];
export function bigSegments(layout: readonly BigSegment[]): WheelSegment[] {
  return layout.map((segment, i) => typeof segment === 'number'
    ? { label: String(segment), color: BIG_COLORS[i % BIG_COLORS.length]!, ink: '#fff', small: segment >= 100 }
    : { label: segment === 'double' ? '×2' : '×3', color: segment === 'double' ? '#ffc93d' : '#ff4d5e', ink: '#1a0f00' });
}

interface BigWheelProps {
  segments: readonly WheelSegment[];
  script: BigWheelScript | null;
  pickEndsAt: number;
  timing: CrazyTiming;
  clockOffset: number;
  flappers: readonly Flapper[];
  myFlap: Flapper | null;
  canPick: boolean;
  msLeft: number | null;
  /** Server time now. */
  now: number;
  boost: number;
  roundId: string;
  onPick: (flapper: Flapper) => void;
  onTick?: () => void;
}

/** The big wheel with three flappers: each backer takes one; ×2/×3 multiply that flapper and spin again. */
export function BigWheelScene({ segments, script, pickEndsAt, timing, clockOffset, flappers, myFlap, canPick, msLeft, now, boost, roundId, onPick, onTick }: BigWheelProps) {
  const spinTime = timing.bigSpin - 1_500;
  const spins = script ? script.spins.map((spin, j) => ({ startAt: pickEndsAt + j * timing.bigSpin, duration: spinTime, position: spin.offset + 0.5 })) : [];
  // What each flapper shows: its boosts so far and, once settled, its result.
  const status = new Map<Flapper, { factor: number; result: number | null }>(flappers.map(flapper => [flapper, { factor: 1, result: null }]));
  if (script) script.spins.forEach((spin, j) => {
    if (now < pickEndsAt + j * timing.bigSpin + spinTime) return;
    for (const [flapper, segment] of Object.entries(spin.landed) as [Flapper, BigSegment][]) {
      const entry = status.get(flapper)!;
      if (typeof segment === 'number') entry.result = segment * entry.factor;
      else entry.factor *= segment === 'double' ? 2 : 3;
    }
  });
  const done = Boolean(script) && now >= pickEndsAt + (script!.spins.length - 1) * timing.bigSpin + spinTime;
  const mine = myFlap ? status.get(myFlap) : null;
  return <div className="cz-scene cz-big">
    <p className="cz-scene__caption">{msLeft !== null
      ? canPick ? `Chọn một cờ · còn ${seconds(msLeft)}${myFlap ? ` · bạn chọn cờ ${FLAP_NAME[myFlap]}` : ''}` : `Người cược Lò Lửa Lớn đang chọn cờ · ${seconds(msLeft)}`
      : done && mine?.result ? `Cờ ${FLAP_NAME[myFlap!]} của bạn: ${times(mine.result)}${boost > 1 ? ` × ${boost} = ${times(mine.result * boost)}` : ''}` : 'Quay bánh xe lớn…'}</p>
    <div className="cz-big__arena">
      <SpinningWheel segments={segments} spins={spins} clockOffset={clockOffset} restKey={roundId} turns={3} onTick={onTick} label="Bánh xe Lò Lửa Lớn" />
      {flappers.map(flapper => {
        const entry = status.get(flapper)!;
        const inner = <>
          <i aria-hidden="true" />
          <span>{FLAP_NAME[flapper]}</span>
          {entry.result !== null ? <b>{times(entry.result)}</b> : entry.factor > 1 ? <b className="is-boost">{times(entry.factor)}</b> : null}
        </>;
        const className = `cz-flap cz-flap--${flapper}${myFlap === flapper ? ' is-mine' : ''}`;
        const style = { '--flap': FLAP_COLOR[flapper] } as CSSProperties;
        return canPick && msLeft !== null
          ? <button key={flapper} type="button" className={className} style={style} aria-pressed={myFlap === flapper} aria-label={`Chọn cờ ${FLAP_NAME[flapper]}`} onClick={() => onPick(flapper)}>{inner}</button>
          : <span key={flapper} className={className} style={style}>{inner}</span>;
      })}
    </div>
  </div>;
}
