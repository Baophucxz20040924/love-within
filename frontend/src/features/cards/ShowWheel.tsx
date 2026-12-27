import { useEffect, useRef, type ReactNode } from 'react';
import { segmentDeg, spinAngle } from './crazyLogic';
import type { WheelSpin } from './CrazyParts';

/**
 * The big game-show wheel of Câu Cá Băng and Tỷ Phú Ember: segments with a number, a radial word or a drawn icon, a
 * rim of bulbs that chase while it spins, pegs, and a flapper at the top that kicks at every peg. It turns every
 * frame from the server's schedule (like Crazy Ember's wheel), so every screen shows the same angle at the same
 * moment. `position` in a spin counts segments clockwise from the flapper.
 */
export interface ShowSegment {
  fill: string;
  /** Label colour (numbers and words). */
  ink?: string;
  /** A short number, drawn upright. */
  label?: string;
  /** A word drawn along the radius, from the rim inwards. */
  word?: string;
  /** A symbol id from `defs`, drawn near the rim. */
  icon?: string;
  /** A boost on this segment this spin, shown as a gold tag. */
  badge?: string | null;
  /** Glows (every segment of a boosted kind). */
  hot?: boolean;
}

interface ShowWheelProps {
  segments: readonly ShowSegment[];
  /** Spins in order, on server time; the wheel rests between them where the last one ended. */
  spins: readonly WheelSpin[];
  clockOffset: number;
  /** A new key keeps the wheel where it is and plays the new spins from there. */
  restKey: string;
  turns?: number;
  onTick?: () => void;
  label: string;
  theme: 'ice' | 'gold';
  /** Symbols for the segments' icons. */
  defs?: ReactNode;
  /** The wheel has stopped on this segment: it lights up. */
  winner?: number | null;
  children?: ReactNode;
}

const C = 200;
const R_OUT = 182;
const R_IN = 66;
const BULBS = 36;

const point = (r: number, degrees: number) => {
  const rad = (degrees * Math.PI) / 180;
  return [C + r * Math.sin(rad), C - r * Math.cos(rad)] as const;
};
const xy = (r: number, degrees: number) => point(r, degrees).map(value => value.toFixed(2)).join(' ');

function wedge(a0: number, a1: number, outer = R_OUT, inner = R_IN): string {
  return `M${xy(inner, a0)} L${xy(outer, a0)} A${outer} ${outer} 0 0 1 ${xy(outer, a1)} L${xy(inner, a1)} A${inner} ${inner} 0 0 0 ${xy(inner, a0)} Z`;
}

export function ShowWheel({ segments, spins, clockOffset, restKey, turns = 4, onTick, label, theme, defs, winner, children }: ShowWheelProps) {
  const rotor = useRef<SVGGElement>(null);
  const flapper = useRef<SVGGElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const live = useRef({ spins, clockOffset, onTick, turns });
  live.current = { spins, clockOffset, onTick, turns };
  const angle = useRef(0);
  const base = useRef({ key: restKey, from: 0 });
  if (base.current.key !== restKey) base.current = { key: restKey, from: angle.current % 360 };
  const count = segments.length;

  useEffect(() => {
    let raf = 0;
    let lastSegment = -1;
    let wasMoving = false;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { spins: plan, clockOffset: offset, onTick: tick, turns: around } = live.current;
      const now = Date.now() + offset;
      let current = base.current.from;
      let moving = false;
      for (const spin of plan) {
        if (now < spin.startAt) break;
        const progress = (now - spin.startAt) / spin.duration;
        if (progress < 1) { current = spinAngle(current, spin.position, count, progress, around); moving = true; break; }
        current = spinAngle(current, spin.position, count, 1, around);
      }
      angle.current = current;
      if (rotor.current) rotor.current.style.transform = `rotate(${current}deg)`;
      if (moving !== wasMoving) { frame.current?.toggleAttribute('data-spinning', moving); wasMoving = moving; }
      const under = Math.floor((((360 - (current % 360)) % 360) / segmentDeg(count)) % count);
      if (moving && under !== lastSegment) {
        tick?.();
        flapper.current?.animate?.([{ transform: 'rotate(0deg)' }, { transform: 'rotate(-17deg)' }, { transform: 'rotate(0deg)' }], { duration: 120, easing: 'ease-out' });
      }
      lastSegment = under;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [count]);

  const deg = segmentDeg(count);
  const uid = theme;
  return <div ref={frame} className={`sw sw--${theme}`} role="img" aria-label={label} data-winner={winner != null ? '' : undefined}>
    <svg viewBox="0 0 400 400" className="sw__svg">
      <defs>
        <radialGradient id={`sw-rim-${uid}`} cx=".5" cy=".5" r=".5">
          <stop offset=".9" stopColor="var(--sw-rim-1)" /><stop offset=".955" stopColor="var(--sw-rim-2)" /><stop offset="1" stopColor="var(--sw-rim-3)" />
        </radialGradient>
        <radialGradient id={`sw-hub-${uid}`} cx=".45" cy=".35" r=".7">
          <stop offset="0" stopColor="var(--sw-hub-1)" /><stop offset=".6" stopColor="var(--sw-hub-2)" /><stop offset="1" stopColor="var(--sw-hub-3)" />
        </radialGradient>
        <radialGradient id={`sw-shade-${uid}`} cx=".5" cy=".5" r=".5">
          <stop offset=".35" stopColor="#000" stopOpacity=".34" /><stop offset=".62" stopColor="#000" stopOpacity="0" />
          <stop offset=".9" stopColor="#fff" stopOpacity=".06" /><stop offset="1" stopColor="#000" stopOpacity=".28" />
        </radialGradient>
        <linearGradient id={`sw-gloss-${uid}`} x1="0" y1="0" x2=".6" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".22" /><stop offset=".45" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        {defs}
      </defs>
      <circle cx={C} cy={C} r="199" fill={`url(#sw-rim-${uid})`} />
      <circle cx={C} cy={C} r="186" fill="var(--sw-well)" />
      {Array.from({ length: BULBS }, (_, index) => {
        const [x, y] = point(192.5, (index * 360) / BULBS);
        return <circle key={index} className="sw__bulb" data-odd={index % 2 || undefined} cx={x.toFixed(2)} cy={y.toFixed(2)} r="3.1" />;
      })}
      <g ref={rotor} className="sw__rotor" style={{ transformOrigin: `${C}px ${C}px` }}>
        {segments.map((segment, index) => {
          const a0 = index * deg;
          const a1 = a0 + deg;
          const mid = a0 + deg / 2;
          return <g key={index} className={segment.hot ? 'sw__seg is-hot' : 'sw__seg'}>
            <path d={wedge(a0, a1)} fill={segment.fill} stroke="rgba(8, 10, 22, .5)" strokeWidth=".9" />
            {segment.hot && <path d={wedge(a0 + 0.4, a1 - 0.4, R_OUT - 1.5, R_IN + 1)} className="sw__hot" />}
            <g transform={`rotate(${mid.toFixed(3)} ${C} ${C})`}>
              {segment.icon && <use href={`#${segment.icon}`} x={C - 9} y={C - R_OUT + 8} width="18" height="18" />}
              {segment.label && <text x={C} y={C - R_OUT + (segment.icon ? 38 : 17)} textAnchor="middle" dominantBaseline="middle"
                className="sw__label" fill={segment.ink ?? '#14101f'} data-long={segment.label.length > 1 || undefined}>{segment.label}</text>}
              {segment.word && <text transform={`translate(${C} ${C - R_OUT + 9}) rotate(90)`} textAnchor="start" dominantBaseline="middle"
                className="sw__word" fill={segment.ink ?? '#fff'}>{segment.word}</text>}
              {segment.badge && <g className="sw__badge">
                <rect x={C - 11} y={C - R_OUT + 52} width="22" height="13" rx="6.5" />
                <text x={C} y={C - R_OUT + 58.8} textAnchor="middle" dominantBaseline="middle">{segment.badge}</text>
              </g>}
            </g>
            <circle cx={point(R_OUT + 1.5, a0)[0].toFixed(2)} cy={point(R_OUT + 1.5, a0)[1].toFixed(2)} r="1.9" className="sw__peg" />
          </g>;
        })}
        <circle cx={C} cy={C} r={R_OUT} fill={`url(#sw-shade-${uid})`} pointerEvents="none" />
        {winner != null && winner >= 0 && winner < count && <path d={wedge(winner * deg, (winner + 1) * deg, R_OUT + 2, R_IN - 1)} className="sw__win" />}
      </g>
      <circle cx={C} cy={C} r={R_IN + 2} fill="var(--sw-ring)" />
      <circle cx={C} cy={C} r={R_IN - 4} fill={`url(#sw-hub-${uid})`} stroke="var(--sw-hub-line)" strokeWidth="2.5" />
      <circle cx={C} cy={C} r="198" fill={`url(#sw-gloss-${uid})`} pointerEvents="none" />
      <g ref={flapper} className="sw__flapper" style={{ transformOrigin: `${C}px 10px` }}>
        <path d={`M${C - 11} 4 h22 l-11 34 Z`} fill="var(--sw-flap)" stroke="var(--sw-flap-line)" strokeWidth="2" strokeLinejoin="round" />
        <circle cx={C} cy="10" r="4" fill="var(--sw-flap-line)" />
      </g>
    </svg>
    {children && <div className="sw__hub">{children}</div>}
  </div>;
}
