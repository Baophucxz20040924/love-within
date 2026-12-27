import type { CSSProperties, ReactNode } from 'react';
import { GROUP_COLORS, SQUARE_NAMES, boardAt, squareCell, squarePrize, times } from './tycoonLogic';
import { Die, FlameToken } from './TycoonParts';
import type { BoardScript, BoardSquare, TycoonTiming } from './tycoonTypes';

/**
 * Bàn Cờ, the 2 Lượt and 4 Lượt board game: a tilted 40-square board with our own places, houses and hotels going up,
 * two dice tumbling in the middle, a flame token hopping square by square, the prize popping up where it stops, every
 * prize doubling past Xuất Phát, and the trip to jail. `t` counts from the game's start (`bonusAt`).
 */
const ease = (value: number) => (value < 0.5 ? 2 * value * value : 1 - (-2 * value + 2) ** 2 / 2);
const cellCenter = (index: number) => {
  const { row, col } = squareCell(index);
  return { x: ((col + 0.5) / 11) * 100, y: ((row + 0.5) / 11) * 100 };
};

function SquareIcon({ kind }: { kind: BoardSquare['kind'] }): ReactNode {
  const common = { width: 14, height: 14, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (kind === 'station') return <svg {...common}><rect x="5" y="3" width="14" height="13" rx="3" /><path d="M5 10h14M8 20l2-4M16 20l-2-4" /><circle cx="9" cy="13" r=".8" fill="currentColor" /><circle cx="15" cy="13" r=".8" fill="currentColor" /></svg>;
  if (kind === 'utility') return <svg {...common}><path d="M13 2 5 14h6l-1 8 8-12h-6Z" fill="currentColor" fillOpacity=".25" /></svg>;
  if (kind === 'chance') return <svg {...common}><path d="M9 9a3 3 0 1 1 4 2.8c-.8.4-1 1-1 1.7V15" /><circle cx="12" cy="19" r=".9" fill="currentColor" /></svg>;
  if (kind === 'chest') return <svg {...common}><rect x="3" y="9" width="18" height="11" rx="2" /><path d="M3 13h18M5 9V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v2" /></svg>;
  if (kind === 'tax') return <svg {...common}><circle cx="12" cy="12" r="8" /><path d="M9 15l6-6M9.5 9.5h.01M14.5 14.5h.01" /></svg>;
  if (kind === 'go') return <svg {...common}><path d="M19 12H5M11 6l-6 6 6 6" /></svg>;
  if (kind === 'jail') return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 4v16M15 4v16" /></svg>;
  if (kind === 'parking') return <svg {...common}><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M10 17V8h3a2.5 2.5 0 0 1 0 5h-3" /></svg>;
  if (kind === 'gotojail') return <svg {...common}><path d="M12 3 4 7v5c0 4.4 3.4 8.2 8 9 4.6-.8 8-4.6 8-9V7Z" /><path d="M9 12l2 2 4-4" /></svg>;
  return null;
}

interface BoardProps {
  board: BoardScript;
  layout: readonly BoardSquare[];
  timing: TycoonTiming;
  base: number;
  jail: number;
  goToJail: number;
  multiplier: number;
  playing: boolean;
  t: number;
}

export function TycoonBoardScene({ board, layout, timing, base, jail, goToJail, multiplier, playing, t }: BoardProps) {
  const moment = boardAt(board, timing, base, t);
  const roll = moment.roll >= 0 ? board.rolls[moment.roll] ?? null : null;
  const visited = new Set(board.rolls.slice(0, Math.max(0, moment.phase === 'land' || moment.phase === 'jail' ? moment.roll + 1 : moment.roll)).map(item => (item.steps ? (item.from + item.steps) % 40 : -1)));
  // The token: on its square, hopping to the next one, or flying from Vào Tù to Tạm Giam.
  let place = cellCenter(moment.square);
  let lift = 0;
  if (moment.phase === 'walk' && moment.next !== null) {
    const from = cellCenter(moment.square);
    const to = cellCenter(moment.next);
    const hop = ease(moment.hop);
    place = { x: from.x + (to.x - from.x) * hop, y: from.y + (to.y - from.y) * hop };
    lift = Math.sin(moment.hop * Math.PI) * 16;
  } else if (moment.phase === 'jail') {
    const from = cellCenter(goToJail);
    const to = cellCenter(jail);
    const trip = ease(moment.progress);
    place = { x: from.x + (to.x - from.x) * trip, y: from.y + (to.y - from.y) * trip };
    lift = Math.sin(trip * Math.PI) * 70;
  }
  const tumbleFace = (die: number) => 1 + ((Math.floor(t / 85) + die * 3) % 6);
  const dice: [number, number] = moment.dice ?? [tumbleFace(0), tumbleFace(1)];
  const tumbling = moment.phase === 'dice';
  const double = Boolean(roll && !tumbling && roll.dice[0] === roll.dice[1]);
  const landing = moment.phase === 'land' && roll ? roll : null;
  const pop = landing && landing.steps > 0 ? (landing.jailed ? 'Vào Tù!' : landing.prize > 0 ? `+${times(landing.prize)}` : 'Không thưởng') : null;
  const passedGo = Boolean(roll && roll.passedGo > 0 && (moment.phase === 'land' || (moment.phase === 'walk' && moment.factor > (roll.factor / 2 ** roll.passedGo))));
  const rollNo = Math.min(moment.known, Math.max(1, moment.roll + 1));
  const caption = moment.phase === 'build' ? 'Đang xây nhà và khách sạn…'
    : moment.phase === 'dice' ? (moment.inJail ? `Lượt ${rollNo}: đang trong tù, cần ra đôi` : `Lượt ${rollNo}: tung xúc xắc…`)
    : moment.phase === 'walk' && roll ? `${roll.jail === 'out' ? 'Ra đôi, ra tù! ' : ''}Đi ${roll.steps} bước${roll.extra ? ' · ra đôi, thêm 1 lượt!' : ''}`
    : moment.phase === 'land' && roll ? (roll.jail === 'stay' ? 'Không ra đôi, vẫn ở trong tù'
      : roll.jailed ? 'Dừng ở Vào Tù!'
      : `${SQUARE_NAMES[(roll.from + roll.steps) % 40]}: ${roll.prize > 0 ? `+${times(roll.prize)}` : 'không có thưởng'}${roll.extra ? ' · thêm 1 lượt!' : ''}`)
    : moment.phase === 'jail' ? 'Vào Tù! Chỉ ra đôi mới được ra'
    : `Tổng ${times(board.total)}${multiplier > 1 ? ` × ${multiplier} = ${times(board.total * multiplier)}` : ''}`;
  return <div className="tyb" data-phase={moment.phase} aria-live="polite">
    <header className="tyb__head">
      <span className="tyb__title">Bàn Cờ · <b>{board.kind === 'roll2' ? '2 Lượt' : '4 Lượt'}</b></span>
      {multiplier > 1 && <span className="tyb__mult">Cơ Hội {times(multiplier)}</span>}
      {!playing && <span className="tyb__watch">Đang xem</span>}
    </header>
    <div className="tyb__hud">
      <span>Lượt <b>{moment.phase === 'build' ? 0 : rollNo}</b>/{moment.known}</span>
      <span>Tổng <b>{times(moment.collected)}</b></span>
      {moment.factor > 1 && <span className="tyb__factor">Thưởng ×{moment.factor}</span>}
    </div>
    <div className="tyb__stage">
      <div className="tyb__plane">
        <div className="tyb__grid">
          {layout.map((square, index) => {
            const { row, col } = squareCell(index);
            const houses = board.houses[index] ?? -1;
            const built = moment.phase !== 'build' || moment.progress >= index / layout.length;
            const prize = squarePrize(board, layout, index, moment.factor);
            const here = moment.square === index && moment.phase !== 'walk';
            const corner = index % 10 === 0;
            return <div key={index} className={`tyb__sq tyb__sq--${square.kind}${corner ? ' is-corner' : ''}${visited.has(index) ? ' is-visited' : ''}${here && moment.phase === 'land' ? ' is-landed' : ''}`}
              style={{ gridRow: row + 1, gridColumn: col + 1, '--group': square.group !== undefined ? GROUP_COLORS[square.group] : undefined } as CSSProperties}
              title={`${SQUARE_NAMES[index]}${prize ? ` ${times(prize)}` : ''}`}>
              {square.kind === 'prop' ? <i className="tyb__band" /> : <span className="tyb__icon"><SquareIcon kind={square.kind} /></span>}
              <span className="tyb__name">{SQUARE_NAMES[index]}</span>
              {prize ? <b className="tyb__prize">{times(prize)}</b> : square.kind === 'chance' || square.kind === 'chest' ? <b className="tyb__prize is-card">?</b> : square.kind === 'go' ? <b className="tyb__prize is-go">×2</b> : null}
              {houses > 0 && built && <span className={`tyb__houses${houses === 5 ? ' is-hotel' : ''}`} aria-hidden="true">
                {houses === 5 ? <i /> : Array.from({ length: houses }, (_, house) => <i key={house} style={{ animationDelay: `${house * 60}ms` }} />)}
              </span>}
            </div>;
          })}
          <div className="tyb__center">
            <strong className="tyb__logo">TỶ PHÚ<small>EMBER</small></strong>
            <div className={`tyb__dice${double ? ' is-double' : ''}`}>
              <Die value={dice[0]} tumbling={tumbling} size={34} />
              <Die value={dice[1]} tumbling={tumbling} size={34} />
            </div>
            {double && <span className="tyb__double">ĐÔI!</span>}
          </div>
        </div>
        <div className="tyb__token" style={{ left: `${place.x}%`, top: `${place.y}%`, '--lift': `${lift}px` } as CSSProperties} data-jail={moment.inJail || undefined}>
          <FlameToken size={26} />
        </div>
        {pop && <div className="tyb__pop" key={`${moment.roll}-pop`} style={{ left: `${place.x}%`, top: `${place.y}%` }} data-tone={landing?.jailed ? 'jail' : landing && landing.prize > 0 ? 'win' : 'none'}>{pop}</div>}
      </div>
      {passedGo && <div className="tyb__go" key={`${moment.roll}-go`}>QUA XUẤT PHÁT · THƯỞNG ×2</div>}
      {moment.phase === 'jail' && <div className="tyb__go is-jail">VÀO TÙ!</div>}
    </div>
    <p className="tyb__caption">{caption}</p>
  </div>;
}
