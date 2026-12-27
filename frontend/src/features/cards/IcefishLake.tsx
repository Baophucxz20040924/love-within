import type { CSSProperties } from 'react';
import { SPOT_COLOR, SPOT_NAME, fishScale, fishingAt, times } from './icefishLogic';
import type { FishingScript, IcefishTiming } from './icefishTypes';

/**
 * Hồ Băng, the fishing game: a frozen lake at night with a hole in the ice. Five fish of the winning colour swim
 * under the frosted ice, the line drops, one bites, and the reel pulls it up while the meter climbs through the fish's
 * values to its own; the number holds when the fish clears the water. `t` counts from the game's start (`bonusAt`).
 */
const FISH_PATH = 'M2.5 12c2.6-4.6 8.6-6.1 13-3.2L21 5.2v13.6l-5.5-3.6c-4.4 2.9-10.4 1.4-13-3.2Z';
const HOLE = { cx: 200, cy: 168, rx: 50, ry: 15 };
const TIP = { x: 268, y: 46 };
/** Where each fish of the school swims under the ice (lane height, speed, delay). */
const LANES = [[192, 9, 0], [214, 12, -4], [203, 10.5, -7], [228, 13.5, -2], [184, 11.5, -9]] as const;

const ease = (value: number) => 1 - (1 - value) ** 3;

interface LakeProps {
  fishing: FishingScript;
  ladder: readonly number[];
  timing: IcefishTiming;
  t: number;
  playing: boolean;
}

export function IcefishLake({ fishing, ladder, timing, t, playing }: LakeProps) {
  const moment = fishingAt(fishing, ladder, timing, t);
  const { part, progress, reel } = moment;
  const tone = SPOT_COLOR[fishing.fish];
  const caughtScale = fishScale(fishing.value, ladder) * 3.5;
  // The hook: drops through the lake intro, twitches on the bite, rises with the fish through the reel.
  const deep = HOLE.cy + 44;
  const fishY = part === 'lake' || part === 'bite' ? deep : part === 'reel' ? deep - (deep - (HOLE.cy - 38)) * ease(reel) : HOLE.cy - 38 - (part === 'catch' ? Math.sin(Math.min(1, progress * 1.6) * Math.PI) * 26 : 0);
  const hookY = part === 'lake' ? TIP.y + (HOLE.cy - TIP.y) * ease(Math.min(1, progress * 1.4)) : part === 'bite' ? HOLE.cy + 6 + Math.sin(progress * 40) * (progress > 0.55 ? 5 : 1.5) : fishY - 9.5 * caughtScale;
  const bend = part === 'reel' ? 10 + Math.sin(t / 140) * 3 : part === 'bite' && progress > 0.55 ? 14 : 2;
  const biting = part === 'bite' && progress > 0.55;
  const out = part === 'catch' || part === 'done';
  const caption = part === 'lake' ? 'Thả câu xuống hồ băng…'
    : part === 'bite' ? (biting ? 'Cắn câu rồi!' : 'Đàn cá đang lượn quanh lưỡi câu…')
    : part === 'reel' ? (moment.reached ? 'Sắp lên khỏi mặt nước…' : 'Đang kéo, hệ số đang tăng…')
    : `${SPOT_NAME[fishing.fish]} ${times(fishing.multiplier)}${fishing.boost > 1 ? ` (${times(fishing.value)} × ${fishing.boost})` : ''}`;
  return <div className="ifl" style={{ '--tone': tone } as CSSProperties} data-part={part} aria-live="polite">
    <header className="ifl__head">
      <span className="ifl__title">Hồ Băng · <b>{SPOT_NAME[fishing.fish]}</b></span>
      {fishing.boost > 1 && <span className="ifl__boost">Mọi con cá đã nhân {times(fishing.boost)}</span>}
      {!playing && <span className="ifl__watch">Đang xem</span>}
    </header>
    <div className="ifl__meter" data-reached={moment.reached || undefined} data-out={out || undefined}>
      <strong key={out ? 'out' : 'meter'}>{part === 'lake' || (part === 'bite' && !biting) ? '?' : times(moment.meter)}</strong>
      <span className="ifl__tension" aria-hidden="true"><i style={{ transform: `scaleX(${part === 'reel' ? reel : out ? 1 : 0})` }} /></span>
    </div>
    <svg viewBox="0 0 400 250" className="ifl__svg" role="img" aria-label={caption}>
      <defs>
        <linearGradient id="ifl-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#071530" /><stop offset=".7" stopColor="#123a5c" /><stop offset="1" stopColor="#1e5d7a" /></linearGradient>
        <linearGradient id="ifl-aurora" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#3dffc0" stopOpacity="0" /><stop offset=".4" stopColor="#3dffc0" stopOpacity=".45" /><stop offset=".7" stopColor="#8a7dff" stopOpacity=".35" /><stop offset="1" stopColor="#8a7dff" stopOpacity="0" /></linearGradient>
        <linearGradient id="ifl-ice" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#cfefff" /><stop offset=".35" stopColor="#9fd3ee" /><stop offset="1" stopColor="#5b9fc4" /></linearGradient>
        <radialGradient id="ifl-water" cx=".5" cy=".4" r=".7"><stop offset="0" stopColor="#123d5e" /><stop offset="1" stopColor="#04111f" /></radialGradient>
        <clipPath id="ifl-under"><rect x="0" y="150" width="400" height="100" /></clipPath>
        <clipPath id="ifl-out"><rect x="0" y="0" width="400" height={HOLE.cy} /><ellipse cx={HOLE.cx} cy={HOLE.cy} rx={HOLE.rx - 2} ry={HOLE.ry - 1} /></clipPath>
        <filter id="ifl-frost"><feGaussianBlur stdDeviation="1.6" /></filter>
      </defs>
      <rect width="400" height="250" fill="url(#ifl-sky)" />
      <path className="ifl__aurora" d="M-20 60 C60 20 120 80 200 40 S330 10 420 50 L420 80 C330 40 260 100 200 70 S60 50 -20 90 Z" fill="url(#ifl-aurora)" />
      {[[40, 20], [92, 36], [150, 14], [318, 24], [362, 58], [20, 74], [250, 12], [196, 30]].map(([x, y], index) => <circle key={index} cx={x} cy={y} r={index % 3 ? 0.9 : 1.4} fill="#e8f6ff" className="ifl__star" style={{ animationDelay: `${index * 0.4}s` }} />)}
      <path d="M0 150 L70 118 L118 140 L170 112 L230 138 L290 108 L340 132 L400 116 L400 150 Z" fill="#0e3150" opacity=".85" />
      <rect x="0" y="150" width="400" height="100" fill="url(#ifl-ice)" />
      <g clipPath="url(#ifl-under)" filter="url(#ifl-frost)" opacity={part === 'lake' || part === 'bite' ? 0.55 : 0.18}>
        {fishing.school.map((value, index) => {
          if ((part !== 'lake') && index === fishing.caught) return null;
          const [lane, speed, delay] = LANES[index % LANES.length]!;
          const scale = fishScale(value, ladder) * 1.5;
          return <g key={index} className="ifl__swimmer" style={{ animationDuration: `${speed}s`, animationDelay: `${delay}s` }}>
            <g transform={`translate(0 ${lane}) scale(${scale.toFixed(2)})`}><path d={FISH_PATH} transform="translate(-12 -12)" fill={tone} /></g>
          </g>;
        })}
      </g>
      <path d="M40 168 L96 176 M300 160 L352 172 M150 214 L196 206 M246 222 L300 230 M60 226 L104 236" stroke="rgba(255,255,255,.5)" strokeWidth="1" />
      <ellipse cx={HOLE.cx} cy={HOLE.cy + 2} rx={HOLE.rx + 7} ry={HOLE.ry + 4} fill="#e9f8ff" />
      <ellipse cx={HOLE.cx} cy={HOLE.cy} rx={HOLE.rx} ry={HOLE.ry} fill="url(#ifl-water)" />
      <ellipse cx={HOLE.cx} cy={HOLE.cy} rx={HOLE.rx - 10} ry={HOLE.ry - 5} fill="none" stroke="rgba(160,220,255,.35)" strokeWidth="1" className="ifl__ripple" />
      {part === 'bite' && <g style={{ transform: `translateX(${(1 - ease(progress)) * -90}px)`, opacity: Math.min(1, progress * 3) }} filter="url(#ifl-frost)" clipPath="url(#ifl-under)">
        <g transform={`translate(200 ${HOLE.cy + 30}) scale(${(caughtScale * 0.55).toFixed(2)})`}><path d={FISH_PATH} transform="translate(-12 -12)" fill={tone} opacity=".8" /></g>
      </g>}
      <path d={`M400 0 Q330 ${14 + bend} ${TIP.x} ${TIP.y + bend}`} stroke="#3a2412" strokeWidth="4.5" fill="none" strokeLinecap="round" />
      <path d={`M400 0 Q330 ${14 + bend} ${TIP.x} ${TIP.y + bend}`} stroke="#ffb13d" strokeWidth="1.2" fill="none" strokeLinecap="round" opacity=".7" />
      <path d={`M${TIP.x} ${TIP.y + bend} Q${(TIP.x + HOLE.cx) / 2} ${(TIP.y + hookY) / 2 + 12} ${HOLE.cx} ${hookY}`} stroke="#eaf6ff" strokeWidth="1" fill="none" opacity=".9" />
      {(part === 'reel' || out) && <g clipPath={out ? undefined : 'url(#ifl-out)'}>
        <g transform={`translate(${HOLE.cx + (out ? Math.sin(t / 160) * 3 : Math.sin(t / 90) * 2)} ${fishY}) rotate(${out ? 90 + Math.sin(t / 200) * 8 : 90}) scale(${caughtScale.toFixed(2)})`}>
          <path d={FISH_PATH} transform="translate(-12 -12)" fill={tone} stroke="rgba(4,14,30,.6)" strokeWidth=".5" />
          <path d="M9.6 8.6c1.4 1.8 1.4 5 0 6.8" transform="translate(-12 -12)" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth=".7" strokeLinecap="round" />
          <circle cx="-5.6" cy="-1" r=".9" fill="#0b1630" />
        </g>
      </g>}
      {part === 'reel' && <ellipse cx={HOLE.cx} cy={HOLE.cy} rx={HOLE.rx - 4} ry={HOLE.ry - 2} fill="none" stroke="rgba(220,245,255,.6)" strokeWidth="1.4" className="ifl__churn" />}
      {out && <g className="ifl__splash" key="splash">
        {[-34, -20, -8, 6, 18, 32].map((dx, index) => <circle key={dx} cx={HOLE.cx + dx} cy={HOLE.cy - 4} r={2.2 + (index % 3)} fill="#dff4ff" style={{ '--dx': `${dx * 0.8}px`, animationDelay: `${index * 0.03}s` } as CSSProperties} />)}
      </g>}
      {out && <g transform={`translate(${HOLE.cx + 64} ${HOLE.cy - 82})`}>
        {/* The pop-in animation sets a CSS transform, so it lives on an inner group and keeps the position above. */}
        <g className="ifl__tag">
          <rect x="-36" y="-16" width="72" height="32" rx="16" />
          <text x="0" y="1" textAnchor="middle" dominantBaseline="middle">{times(fishing.multiplier)}</text>
        </g>
      </g>}
      <g className="ifl__snow" aria-hidden="true">{Array.from({ length: 18 }, (_, index) => <circle key={index} cx={(index * 53) % 400} cy={-6} r={index % 4 ? 1.1 : 1.8} style={{ animationDelay: `${(index * 0.37) % 6}s`, animationDuration: `${6 + (index % 5)}s` }} />)}</g>
    </svg>
    <p className="ifl__caption">{caption}</p>
  </div>;
}
