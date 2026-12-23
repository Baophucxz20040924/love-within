import type { CSSProperties } from 'react';
import { COLOR_HEX, COLOR_NAME, ladderProgress, times } from './funkyLogic';
import type { BarScript, DiscoScript, FunkyTiming, LadderScript } from './funkyTypes';

const seconds = (ms: number) => `${Math.max(0, Math.ceil(ms / 1000))} giây`;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const withLight = (value: number, light: number) => (light > 1 ? `${times(value)} × ${light} = ${times(value * light)}` : times(value));

// ---- Quầy Lửa -------------------------------------------------------------------------------------------------------

/** The glasses fill up, then show their multipliers one by one; the extra ×2/×3 lands last. `t` counts from the picks' end. */
const POUR_MS = 1_600;
const REVEAL_GAP_MS = 400;
const EXTRA_AT_MS = 2_900;

interface BarProps {
  bar: BarScript | null;
  myGlass: number | null;
  playing: boolean;
  canPick: boolean;
  msLeft: number | null;
  light: number;
  t: number;
  onPick: (glass: number) => void;
}

export function BarScene({ bar, myGlass, playing, canPick, msLeft, light, t, onPick }: BarProps) {
  const fill = bar ? clamp(t / POUR_MS) : 0.12;
  const extraShown = Boolean(bar?.extra && t >= EXTRA_AT_MS);
  const done = Boolean(bar && t >= EXTRA_AT_MS + 500);
  const caption = !bar
    ? playing ? (canPick ? `Chọn một ly · còn ${seconds(msLeft ?? 0)}` : 'Đang rót…') : 'Người cược Quầy Lửa đang chọn ly'
    : !done ? 'Đang rót…'
    : playing && myGlass !== null ? `Ly ${COLOR_NAME[myGlass]} của bạn: ${withLight(bar.values[myGlass]!, light)}`
    : `Ly cao nhất ${withLight(Math.max(...bar.values), light)}`;
  return <div className="fk-scene fk-bar" aria-live="polite">
    <div className="fk-bar__glasses">
      {COLOR_NAME.map((name, glass) => {
        const shown = bar && t >= POUR_MS + glass * REVEAL_GAP_MS;
        const extra = extraShown && bar?.extra?.glass === glass ? bar.extra : null;
        const value = bar ? (extraShown ? bar.values[glass]! : bar.glasses[glass]!) : null;
        const best = done && bar && bar.values[glass] === Math.max(...bar.values);
        return <button key={name} type="button" className="fk-glass" style={{ '--tone': COLOR_HEX[glass] } as CSSProperties} disabled={!canPick}
          aria-pressed={myGlass === glass} data-mine={myGlass === glass && playing ? '' : undefined} data-best={best ? '' : undefined} onClick={() => onPick(glass)}
          aria-label={`Ly ${name}${shown && value ? `: ${times(value)}` : ''}${myGlass === glass && playing ? ', ly của bạn' : ''}`}>
          <svg viewBox="0 0 80 110" className="fk-glass__svg" aria-hidden="true">
            <defs><clipPath id={`fk-cup-${glass}`}><path d="M10 8h60L46 58H34Z" /></clipPath></defs>
            <path d="M10 8h60L46 58H34Z" fill="rgba(255,255,255,.07)" stroke="rgba(255,255,255,.55)" strokeWidth="2.5" strokeLinejoin="round" />
            <rect x="0" y={58 - 50 * fill} width="80" height="60" fill="var(--tone)" opacity=".85" clipPath={`url(#fk-cup-${glass})`} />
            <path d="M40 58v34M24 98h32" stroke="rgba(255,255,255,.6)" strokeWidth="3" strokeLinecap="round" />
            <circle cx="64" cy="12" r="6" fill="#ff5d5d" stroke="#fff" strokeWidth="1.5" />
          </svg>
          <strong className="fk-glass__value">{shown && value ? times(value) : '?'}</strong>
          {extra && <span className="fk-glass__extra">×{extra.factor}</span>}
          <span className="fk-glass__name">{myGlass === glass && playing ? 'Ly của bạn' : `Ly ${name}`}</span>
        </button>;
      })}
    </div>
    <p className="fk-scene__caption">{caption}</p>
  </div>;
}

// ---- Leo Thang ------------------------------------------------------------------------------------------------------

interface LadderProps {
  ladder: LadderScript | null;
  rungs: readonly number[];
  blacksToEnd: number;
  myLadder: number | null;
  playing: boolean;
  canPick: boolean;
  msLeft: number | null;
  light: number;
  timing: FunkyTiming;
  t: number;
  onPick: (ladder: number) => void;
}

/** Three ladders climbing as balls come out of the bag; four black balls end it. `t` counts from the picks' end. */
export function LadderScene({ ladder, rungs, blacksToEnd, myLadder, playing, canPick, msLeft, light, timing, t, onPick }: LadderProps) {
  const out = ladder ? ladderProgress(t, timing, ladder.balls.length) : 0;
  const positions = [0, 0, 0];
  let blacks = 0;
  for (const ball of ladder?.balls.slice(0, out) ?? []) {
    if (ball === 'black') blacks += 1;
    else positions[ball.color] = Math.min(rungs.length - 1, positions[ball.color]! + ball.step);
  }
  const last = out > 0 ? ladder!.balls[out - 1]! : null;
  const done = Boolean(ladder && out >= ladder.balls.length && t >= timing.ladderIntro + ladder.balls.length * timing.ladderBall);
  const caption = !ladder
    ? playing ? (canPick ? `Chọn một thang · còn ${seconds(msLeft ?? 0)}` : 'Chuẩn bị rút bi…') : 'Người cược Leo Thang đang chọn thang'
    : !done ? `Bi thứ ${out} · ${blacks}/${blacksToEnd} bi đen`
    : playing && myLadder !== null ? `Thang ${COLOR_NAME[myLadder]} của bạn: ${withLight(rungs[positions[myLadder]!]!, light)}`
    : `Thang cao nhất ${withLight(Math.max(...positions.map(index => rungs[index]!)), light)}`;
  return <div className="fk-scene fk-ladder" aria-live="polite">
    <div className="fk-ladder__tray">
      <span className={`fk-ball${last === 'black' ? ' is-black' : ''}`} key={out} style={last && last !== 'black' ? { '--tone': COLOR_HEX[last.color] } as CSSProperties : undefined} aria-hidden="true">
        {last === null ? '' : last === 'black' ? '✕' : `+${last.step}`}
      </span>
      <span className="fk-ladder__blacks" aria-label={`${blacks} trên ${blacksToEnd} bi đen`}>
        {Array.from({ length: blacksToEnd }, (_, index) => <i key={index} data-on={index < blacks ? '' : undefined} />)}
      </span>
    </div>
    <div className="fk-ladder__board">
      <ol className="fk-ladder__scale" aria-hidden="true">{[...rungs].reverse().map(value => <li key={value}>{value}</li>)}</ol>
      {COLOR_NAME.map((name, color) => <div key={name} className="fk-ladder__col" style={{ '--tone': COLOR_HEX[color] } as CSSProperties} data-mine={myLadder === color && playing ? '' : undefined}>
        <ol className="fk-ladder__rungs" aria-hidden="true">
          {[...rungs].map((_, index) => rungs.length - 1 - index).map(index => <li key={index} data-on={positions[color] === index ? '' : undefined} data-past={positions[color]! > index ? '' : undefined} />)}
        </ol>
        <button type="button" className="fk-ladder__pick" disabled={!canPick} aria-pressed={myLadder === color} onClick={() => onPick(color)}
          aria-label={`Thang ${name}${ladder ? `: ${times(rungs[positions[color]!]!)}` : ''}${myLadder === color && playing ? ', thang của bạn' : ''}`}>
          <b>{times(rungs[positions[color]!]!)}</b><small>{myLadder === color && playing ? 'Của bạn' : name}</small>
        </button>
      </div>)}
    </div>
    <p className="fk-scene__caption">{caption}</p>
  </div>;
}

// ---- Vũ Trường ------------------------------------------------------------------------------------------------------

const ARROW_GLYPH: Record<string, string> = { up: '↑', right: '→', down: '↓', left: '←' };
/** Within each step: the arrow wheel turns for this share of the step, then the dancer moves. */
const TURN_SHARE = 0.55;

interface DiscoProps {
  disco: DiscoScript | null;
  vip: boolean;
  arrows: readonly string[];
  light: number;
  playing: boolean;
  timing: FunkyTiming;
  t: number;
}

/** Where the dance is at `t` (from the game's start): steps finished, the arrow turning, the dancer's square. */
export function danceAt(disco: DiscoScript, timing: FunkyTiming, t: number) {
  const into = t - timing.discoIntro;
  const index = into < 0 ? -1 : Math.min(disco.steps.length - 1, Math.floor(into / timing.discoStep));
  const share = index < 0 ? 0 : (into - index * timing.discoStep) / timing.discoStep;
  const finished = into < 0 ? 0 : index + (share >= TURN_SHARE || into >= disco.steps.length * timing.discoStep ? 1 : 0);
  return { index, share, finished };
}

export function DiscoScene({ disco, vip, arrows, light, playing, timing, t }: DiscoProps) {
  if (!disco) return <div className="fk-scene fk-disco"><p className="fk-scene__caption">Sàn nhảy đang lên đèn…</p></div>;
  const { index, share, finished } = danceAt(disco, timing, t);
  const visited = new Set<number>([disco.start]);
  let at: number | null = disco.start;
  let sum = 0;
  let doubles = 0;
  for (const step of disco.steps.slice(0, finished)) {
    at = step.to;
    if (at === null) break;
    if (visited.has(at)) continue;
    visited.add(at);
    const square = disco.squares[at]!;
    if (square === 'double') doubles += 1; else sum += square;
  }
  const out = at === null;
  const done = finished >= disco.steps.length;
  const turning = index >= 0 && share < TURN_SHARE && !done;
  // The arrow wheel turns twice and a bit from where it last stopped to this step's arrow, easing out.
  let wheelTurn = 0;
  let previous = 0;
  for (let k = 0; k <= index; k++) {
    const arrow = disco.steps[k]!.arrow;
    const progress = k < index || !turning ? 1 : 1 - Math.pow(1 - share / TURN_SHARE, 3);
    wheelTurn += (720 + (((arrow - previous) % 8) + 8) % 8 * 45) * progress;
    previous = arrow;
  }
  const totalNow = Math.max(1, sum) * 2 ** doubles;
  const caption = done
    ? `${out ? 'Ra khỏi sàn! ' : 'Hết bước! '}Tổng ${times(Math.max(1, sum))}${doubles ? ` × ${2 ** doubles}` : ''} = ${times(totalNow)}${light > 1 ? ` · đèn ×${light} = ${times(totalNow * light)}` : ''}`
    : index < 0 ? (vip ? 'Sàn VIP 63 ô, hệ số cao hơn' : 'Vũ công lửa vào giữa sàn') : `Bước ${index + 1} · tổng ${times(sum)}${doubles ? ` · ${doubles} ô ×2` : ''}`;
  return <div className={`fk-scene fk-disco${vip ? ' fk-disco--vip' : ''}`} aria-live="polite">
    <div className="fk-disco__floor" style={{ gridTemplateColumns: `repeat(${disco.width}, minmax(0, 1fr))` }}>
      {disco.squares.map((square, cell) => square === null
        ? <span key={cell} className="fk-square is-void" aria-hidden="true" />
        : <span key={cell} className={`fk-square${square === 'double' ? ' is-double' : ''}${visited.has(cell) && cell !== disco.start ? ' is-visited' : ''}${cell === disco.start ? ' is-start' : ''}`}
          style={{ '--hue': `${(cell * 47) % 360}deg` } as CSSProperties}>
          {cell === disco.start ? '' : square === 'double' ? '×2' : square}
          {at === cell && <i className="fk-dancer" aria-hidden="true" />}
        </span>)}
    </div>
    <div className="fk-disco__side">
      <div className="fk-arrows" aria-hidden="true">
        <div className="fk-arrows__rotor" style={{ transform: `rotate(${-wheelTurn}deg)` }}>
          {/* Each arrow stays upright on screen, so it shows the way the dancer will go. */}
          {arrows.map((name, segment) => <span key={segment} data-on={!turning && index >= 0 && segment === disco.steps[index]!.arrow ? '' : undefined}
            style={{ transform: `rotate(${segment * 45}deg) translateY(var(--fk-arrow-r)) rotate(${wheelTurn - segment * 45}deg)` }}>{ARROW_GLYPH[name] ?? '·'}</span>)}
        </div>
        <span className="fk-arrows__pointer" />
        <strong className="fk-arrows__now">{index >= 0 && !turning ? ARROW_GLYPH[arrows[disco.steps[index]!.arrow]!] : ''}</strong>
      </div>
      <dl className="fk-disco__sum">
        <div><dt>Tổng</dt><dd>{times(Math.max(1, sum))}</dd></div>
        <div><dt>Ô ×2</dt><dd>{doubles ? `×${2 ** doubles}` : '—'}</dd></div>
        {playing && <div><dt>Của bạn</dt><dd>{times(totalNow * light)}</dd></div>}
      </dl>
    </div>
    <p className="fk-scene__caption">{caption}</p>
  </div>;
}
