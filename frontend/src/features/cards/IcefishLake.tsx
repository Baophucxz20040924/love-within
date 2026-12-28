import type { CSSProperties, ReactNode } from 'react';
import { HELPERS, SPOT_COLOR, SPOT_NAME, fishScale, fishingAt, times } from './icefishLogic';
import type { FishingScript, IcefishTiming } from './icefishTypes';

/**
 * Hồ Băng, the fishing game: a frozen lake at night with a hole in the ice. Five fish of the winning colour swim
 * under the frosted ice, the line drops and one bites. The rod pulls and the meter climbs; each time it reaches a cut
 * the rod cannot pull any more and a bigger helper arrives: a bigger rod, a crane, a helicopter, a robot, a UFO. The
 * number holds when the fish clears the water. `t` counts from the game's start (`bonusAt`).
 */
const FISH_PATH = 'M2.5 12c2.6-4.6 8.6-6.1 13-3.2L21 5.2v13.6l-5.5-3.6c-4.4 2.9-10.4 1.4-13-3.2Z';
const HOLE = { cx: 200, cy: 168, rx: 50, ry: 15 };
const TIP = { x: 268, y: 46 };
/** Where each fish of the school swims under the ice (lane height, speed, delay). */
const LANES = [[192, 9, 0], [214, 12, -4], [203, 10.5, -7], [228, 13.5, -2], [184, 11.5, -9]] as const;

const ease = (value: number) => 1 - (1 - value) ** 3;

/** Where each helper holds the line (the UFO lifts with its beam instead). */
function attachOf(helper: number, bend: number): { x: number; y: number } | null {
  if (helper === 0) return { x: TIP.x, y: TIP.y + bend };
  if (helper === 1) return { x: 244, y: 32 + bend };
  if (helper === 2) return { x: 206, y: 40 };
  if (helper === 3) return { x: 200, y: 60 };
  if (helper === 4) return { x: 212, y: 74 };
  return null;
}

/** The helpers drawn on the lake. `straining`: it cannot pull more and shakes. */
function Helper({ helper, bend, active, t }: { helper: number; bend: number; active: boolean; t: number }): ReactNode {
  const id = HELPERS[helper]!.id;
  const className = `ifl__helper ifl__helper--${id}${active ? '' : ' is-leaving'}`;
  if (helper === 0) return <g className={className}>
    <path d={`M400 0 Q330 ${14 + bend} ${TIP.x} ${TIP.y + bend}`} stroke="#3a2412" strokeWidth="4.5" fill="none" strokeLinecap="round" />
    <path d={`M400 0 Q330 ${14 + bend} ${TIP.x} ${TIP.y + bend}`} stroke="#ffb13d" strokeWidth="1.2" fill="none" strokeLinecap="round" opacity=".7" />
  </g>;
  if (helper === 1) return <g className={className}>
    <path d="M338 112 L318 160 M338 112 L358 160 M338 112 L346 162" stroke="#4a5568" strokeWidth="3" strokeLinecap="round" />
    <path d={`M348 120 Q298 ${40 + bend} 244 ${32 + bend}`} stroke="#1d130a" strokeWidth="7" fill="none" strokeLinecap="round" />
    <path d={`M348 120 Q298 ${40 + bend} 244 ${32 + bend}`} stroke="#ff7a1a" strokeWidth="2" fill="none" strokeLinecap="round" opacity=".9" />
    <g transform="translate(332 122)">
      <circle r="11" fill="#c9d2dc" stroke="#2d3748" strokeWidth="2" />
      <g style={{ transform: `rotate(${(t / 4) % 360}deg)` }}><path d="M-9 0h18M0 -9v18" stroke="#2d3748" strokeWidth="2" /></g>
    </g>
  </g>;
  if (helper === 2) return <g className={className}>
    <rect x="22" y="141" width="96" height="16" rx="8" fill="#2d2d2d" />
    {[34, 52, 70, 88, 106].map(x => <circle key={x} cx={x} cy="149" r="5" fill="#5a5a5a" stroke="#1a1a1a" />)}
    <rect x="44" y="112" width="54" height="30" rx="4" fill="#f5b301" stroke="#6b4a00" strokeWidth="1.5" />
    <rect x="72" y="117" width="20" height="13" rx="2" fill="#9fe0ff" stroke="#6b4a00" />
    <rect x="68" y="28" width="12" height="86" fill="none" stroke="#f5b301" strokeWidth="3" />
    {[36, 52, 68, 84, 100].map(y => <path key={y} d={`M68 ${y} l12 14`} stroke="#f5b301" strokeWidth="2" />)}
    <rect x="30" y="20" width="200" height="11" fill="none" stroke="#f5b301" strokeWidth="3" />
    {[44, 66, 88, 110, 132, 154, 176, 198, 218].map(x => <path key={x} d={`M${x} 20 l10 11`} stroke="#f5b301" strokeWidth="1.8" />)}
    <rect x="22" y="16" width="26" height="20" rx="2" fill="#6b6b6b" stroke="#2d2d2d" />
    <rect x="199" y="31" width="14" height="8" rx="2" fill="#2d2d2d" />
  </g>;
  if (helper === 3) return <g className={className}>
    <g className="ifl__hover">
      <path d="M224 44 L284 34" stroke="#b02a2a" strokeWidth="7" strokeLinecap="round" />
      <g transform="translate(286 33)"><g className="ifl__tailrotor"><path d="M-8 0h16" stroke="#e8eef5" strokeWidth="2.5" strokeLinecap="round" /></g></g>
      <ellipse cx="200" cy="46" rx="32" ry="15" fill="#d93a3a" stroke="#6b0f0f" strokeWidth="1.5" />
      <ellipse cx="186" cy="42" rx="13" ry="9" fill="#9fe0ff" stroke="#6b0f0f" strokeWidth="1" />
      <path d="M180 64 h44 M186 60 v4 M216 60 v4" stroke="#3a3a3a" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M200 31 v-5" stroke="#3a3a3a" strokeWidth="3" />
      <g className="ifl__rotor"><path d="M146 25 h108" stroke="#e8eef5" strokeWidth="3" strokeLinecap="round" opacity=".9" /></g>
      <rect x="195" y="58" width="10" height="5" rx="1.5" fill="#3a3a3a" />
    </g>
  </g>;
  if (helper === 4) return <g className={className}>
    <rect x="302" y="120" width="18" height="44" rx="4" fill="#7c889c" stroke="#3a4558" strokeWidth="1.5" />
    <rect x="336" y="120" width="18" height="44" rx="4" fill="#7c889c" stroke="#3a4558" strokeWidth="1.5" />
    <rect x="298" y="160" width="26" height="8" rx="3" fill="#3a4558" /><rect x="332" y="160" width="26" height="8" rx="3" fill="#3a4558" />
    <rect x="290" y="62" width="76" height="62" rx="10" fill="#b8c4d6" stroke="#3a4558" strokeWidth="2" />
    <circle cx="328" cy="92" r="8" fill="#3dffc0" className="ifl__core" />
    <rect x="306" y="28" width="44" height="32" rx="7" fill="#d4dde9" stroke="#3a4558" strokeWidth="2" />
    <circle cx="318" cy="44" r="4.5" fill="#ff3b3b" className="ifl__eye" /><circle cx="338" cy="44" r="4.5" fill="#ff3b3b" className="ifl__eye" />
    <path d="M328 28 v-10" stroke="#3a4558" strokeWidth="2" /><circle cx="328" cy="16" r="3.5" fill="#ffd27a" />
    <path d="M292 78 L252 64 L216 70" stroke="#7c889c" strokeWidth="11" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M292 78 L252 64 L216 70" stroke="#3a4558" strokeWidth="1.5" fill="none" strokeLinecap="round" strokeLinejoin="round" opacity=".6" />
    <path d="M214 66 q-8 2 -6 10 M214 74 q-6 4 0 9" stroke="#3a4558" strokeWidth="3" fill="none" strokeLinecap="round" />
  </g>;
  return <g className={className}>
    <polygon points="176,50 224,50 266,176 134,176" fill="url(#ifl-beam)" className="ifl__beam" />
    <g className="ifl__hover">
      <ellipse cx="200" cy="30" rx="22" ry="15" fill="rgba(170, 240, 255, .75)" stroke="#5b6b80" strokeWidth="1.5" />
      <ellipse cx="200" cy="42" rx="56" ry="13" fill="#9aa7b8" stroke="#4a5568" strokeWidth="2" />
      <ellipse cx="200" cy="40" rx="40" ry="6" fill="#c3ccd8" />
      {[-44, -30, -15, 0, 15, 30, 44].map((dx, index) => <circle key={dx} cx={200 + dx} cy={45 + Math.abs(dx) * -0.05} r="2.6" className="ifl__ufolight" style={{ animationDelay: `${index * 0.12}s` }} />)}
    </g>
  </g>;
}

interface LakeProps {
  fishing: FishingScript;
  ladder: readonly number[];
  cuts: readonly number[];
  timing: IcefishTiming;
  t: number;
  playing: boolean;
}

export function IcefishLake({ fishing, ladder, cuts, timing, t, playing }: LakeProps) {
  const moment = fishingAt(fishing, ladder, cuts, timing, t);
  const { part, progress, reel, helper, first, last } = moment;
  const tone = SPOT_COLOR[fishing.fish];
  const caughtScale = fishScale(fishing.value, ladder) * 3.5;
  const out = part === 'catch' || part === 'done';
  const lifted = out && last >= 2;
  // The fish: deep under the hole until the reel, rising through the whole reel, then out (and up, for the big helpers).
  const deep = HOLE.cy + 44;
  const surface = HOLE.cy - 38;
  const high = last >= 5 ? HOLE.cy - 80 : HOLE.cy - 70;
  const lift = out ? (lifted ? surface - (surface - high) * ease(Math.min(1, progress * 1.4)) : surface - Math.sin(Math.min(1, progress * 1.6) * Math.PI) * 26) : 0;
  const fishY = part === 'lake' || part === 'bite' ? deep : out ? lift + (part === 'done' && lifted ? Math.sin(t / 240) * 2 : 0) : deep - (deep - surface) * ease(reel);
  const bend = part === 'reel' ? (moment.straining ? 16 : 10) + Math.sin(t / 140) * 3 : part === 'bite' && progress > 0.55 ? 14 : 2;
  const holder = part === 'arrive' ? helper - 1 : helper;
  const attach = attachOf(holder, bend);
  const mouthY = fishY - 9.5 * caughtScale;
  const hookY = part === 'lake' ? TIP.y + (HOLE.cy - TIP.y) * ease(Math.min(1, progress * 1.4)) : part === 'bite' ? HOLE.cy + 6 + Math.sin(progress * 40) * (progress > 0.55 ? 5 : 1.5) : mouthY;
  const biting = part === 'bite' && progress > 0.55;
  const helperName = HELPERS[helper]!.name;
  const caption = part === 'lake' ? 'Thả câu xuống hồ băng…'
    : part === 'bite' ? (biting ? 'Cắn câu rồi!' : 'Đàn cá đang lượn quanh lưỡi câu…')
    : part === 'arrive' ? HELPERS[helper]!.call
    : part === 'reel' ? (moment.straining ? `${HELPERS[helper]!.name} kéo không nổi nữa…` : moment.reached ? 'Sắp lên khỏi mặt nước…' : helper === 0 ? 'Đang kéo, hệ số đang tăng…' : `${helperName} đang kéo, hệ số đang tăng…`)
    : `${SPOT_NAME[fishing.fish]} ${times(fishing.multiplier)}${fishing.boost > 1 ? ` (${times(fishing.value)} × ${fishing.boost})` : ''}${last > 0 ? ` · ${helperName} kéo lên!` : ''}`;
  return <div className="ifl" style={{ '--tone': tone } as CSSProperties} data-part={part} data-helper={HELPERS[helper]!.id} data-strain={moment.straining || undefined} aria-live="polite">
    <header className="ifl__head">
      <span className="ifl__title">Hồ Băng · <b>{SPOT_NAME[fishing.fish]}</b></span>
      {fishing.boost > 1 && <span className="ifl__boost">Mọi con cá đã nhân {times(fishing.boost)}</span>}
      {!playing && <span className="ifl__watch">Đang xem</span>}
    </header>
    <ol className="ifl__track" aria-label="Ai kéo cá lên">
      {HELPERS.map((item, index) => {
        const active = part === 'lake' || part === 'bite' ? first : helper;
        const state = index < active ? 'done' : index === active ? 'now' : 'off';
        return <li key={item.id} data-state={state} data-helper={item.id} title={`${item.name}${index > 0 ? ` (từ ${times(cuts[index - 1]!)})` : ''}`}>
          <HelperGlyph id={item.id} /><span>{item.name}</span>
        </li>;
      })}
    </ol>
    <div className="ifl__frame">
      <div className="ifl__meter" data-reached={moment.reached || undefined} data-out={out || undefined} data-strain={moment.straining || undefined}>
        <strong key={out ? 'out' : 'meter'}>{part === 'lake' || (part === 'bite' && !biting) ? '?' : times(moment.meter)}</strong>
        <span className="ifl__tension" aria-hidden="true"><i style={{ transform: `scaleX(${part === 'reel' || part === 'arrive' ? reel : out ? 1 : 0})` }} /></span>
        <small>{HELPERS[part === 'lake' || part === 'bite' ? first : helper]!.name}</small>
      </div>
      <svg viewBox="0 0 400 250" className="ifl__svg" role="img" aria-label={caption}>
        <defs>
          <linearGradient id="ifl-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#071530" /><stop offset=".7" stopColor="#123a5c" /><stop offset="1" stopColor="#1e5d7a" /></linearGradient>
          <linearGradient id="ifl-aurora" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#3dffc0" stopOpacity="0" /><stop offset=".4" stopColor="#3dffc0" stopOpacity=".45" /><stop offset=".7" stopColor="#8a7dff" stopOpacity=".35" /><stop offset="1" stopColor="#8a7dff" stopOpacity="0" /></linearGradient>
          <linearGradient id="ifl-ice" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#cfefff" /><stop offset=".35" stopColor="#9fd3ee" /><stop offset="1" stopColor="#5b9fc4" /></linearGradient>
          <radialGradient id="ifl-water" cx=".5" cy=".4" r=".7"><stop offset="0" stopColor="#123d5e" /><stop offset="1" stopColor="#04111f" /></radialGradient>
          <linearGradient id="ifl-beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#b6ffda" stopOpacity=".75" /><stop offset="1" stopColor="#b6ffda" stopOpacity=".08" /></linearGradient>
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
            if (part !== 'lake' && index === fishing.caught) return null;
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
        {/* The helper holding the line; while the next one arrives the last one stays, then leaves. */}
        <g key={`holder-${holder}`} className={moment.straining ? 'ifl__strain' : undefined}><Helper helper={holder} bend={bend} active={part !== 'arrive'} t={t} /></g>
        {part === 'arrive' && <g key={`arrive-${helper}`} className="ifl__arrival"><Helper helper={helper} bend={2} active t={t} /></g>}
        {attach && <path d={holder <= 1 ? `M${attach.x} ${attach.y} Q${(attach.x + HOLE.cx) / 2} ${(attach.y + hookY) / 2 + 12} ${HOLE.cx} ${hookY}` : `M${attach.x} ${attach.y} L${HOLE.cx} ${hookY}`}
          stroke={holder <= 1 ? '#eaf6ff' : '#3a3a3a'} strokeWidth={holder <= 1 ? 1 : 2} fill="none" opacity=".9" />}
        {(part === 'reel' || part === 'arrive' || out) && <g clipPath={out ? undefined : 'url(#ifl-out)'}>
          <g transform={`translate(${HOLE.cx + (out ? Math.sin(t / 160) * 3 : Math.sin(t / 90) * 2)} ${fishY}) rotate(${out ? 90 + Math.sin(t / 200) * 8 : 90}) scale(${caughtScale.toFixed(2)})`}>
            <path d={FISH_PATH} transform="translate(-12 -12)" fill={tone} stroke="rgba(4,14,30,.6)" strokeWidth=".5" />
            <path d="M9.6 8.6c1.4 1.8 1.4 5 0 6.8" transform="translate(-12 -12)" fill="none" stroke="rgba(255,255,255,.55)" strokeWidth=".7" strokeLinecap="round" />
            <circle cx="-5.6" cy="-1" r=".9" fill="#0b1630" />
          </g>
        </g>}
        {(part === 'reel' || part === 'arrive') && <ellipse cx={HOLE.cx} cy={HOLE.cy} rx={HOLE.rx - 4} ry={HOLE.ry - 2} fill="none" stroke="rgba(220,245,255,.6)" strokeWidth="1.4" className="ifl__churn" />}
        {out && <g className="ifl__splash" key="splash">
          {[-34, -20, -8, 6, 18, 32].map((dx, index) => <circle key={dx} cx={HOLE.cx + dx} cy={HOLE.cy - 4} r={2.2 + (index % 3)} fill="#dff4ff" style={{ '--dx': `${dx * 0.8}px`, animationDelay: `${index * 0.03}s` } as CSSProperties} />)}
        </g>}
        {out && <g transform={lifted ? `translate(${HOLE.cx + 84} ${high + 8})` : `translate(${HOLE.cx + 64} ${surface - 44})`}>
          {/* The pop-in animation sets a CSS transform, so it lives on an inner group and keeps the position above. */}
          <g className="ifl__tag">
            <rect x="-36" y="-16" width="72" height="32" rx="16" />
            <text x="0" y="1" textAnchor="middle" dominantBaseline="middle">{times(fishing.multiplier)}</text>
          </g>
        </g>}
        <g className="ifl__snow" aria-hidden="true">{Array.from({ length: 18 }, (_, index) => <circle key={index} cx={(index * 53) % 400} cy={-6} r={index % 4 ? 1.1 : 1.8} style={{ animationDelay: `${(index * 0.37) % 6}s`, animationDuration: `${6 + (index % 5)}s` }} />)}</g>
      </svg>
      {part === 'arrive' && HELPERS[helper]!.banner && <div className="ifl__call" key={`call-${helper}`} data-helper={HELPERS[helper]!.id}>{HELPERS[helper]!.banner}</div>}
    </div>
    <p className="ifl__caption">{caption}</p>
  </div>;
}

/** Small drawn icons for the helper track. */
function HelperGlyph({ id }: { id: string }) {
  const common = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (id === 'rod') return <svg {...common}><path d="M4 20 19 4M19 4v9" /><circle cx="19" cy="15" r="1.5" /></svg>;
  if (id === 'bigrod') return <svg {...common}><path d="M5 20 19 4M19 4v8" strokeWidth="3" /><circle cx="8" cy="17" r="3" /></svg>;
  if (id === 'crane') return <svg {...common}><path d="M6 21V4h14M6 4 3 7M17 4v6" /><rect x="14" y="10" width="6" height="4" rx="1" /><path d="M3 21h8" /></svg>;
  if (id === 'heli') return <svg {...common}><path d="M3 5h18M12 5v3" /><ellipse cx="10" cy="12" rx="6" ry="4" /><path d="M16 12h5l1-2M7 18h7M9 16v2M12 16v2" /></svg>;
  if (id === 'robot') return <svg {...common}><rect x="6" y="7" width="12" height="10" rx="2" /><path d="M12 7V4M9 21v-4M15 21v-4" /><circle cx="10" cy="11" r="1" fill="currentColor" /><circle cx="14" cy="11" r="1" fill="currentColor" /></svg>;
  return <svg {...common}><ellipse cx="12" cy="10" rx="9" ry="3" /><path d="M8 8.5a4 4 0 0 1 8 0" /><path d="M9 13 6 21M15 13l3 8" strokeOpacity=".6" /></svg>;
}
