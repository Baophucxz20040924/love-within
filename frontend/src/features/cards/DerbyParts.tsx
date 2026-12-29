import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import {
  RANK_LABELS, SIDE_LABEL, TEAMS, WINNER_LABEL, chipLabel, formatEmber, longestStreak, signedEmber, stakeLabel, verifyDeal,
} from './derbyLogic';
import type { DerbyMine, DerbyResult, DerbyRound, DerbySide, DerbyStakes, DerbyWinner } from './derbyTypes';

const iconStyle = (url: string) => ({ '--dby-icon': `url("${url}")` } as CSSProperties);
const shortId = (id: string) => `#${id.slice(-6)}`;
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

/** A card on the pitch: face down with the Ember seal, turned over in 3D to its rank and its team's emblem. */
export function PlayingCard({ side, rank, faceUp, outcome }: { side: 'home' | 'away'; rank: number | null; faceUp: boolean; outcome: 'win' | 'lose' | 'draw' | null }) {
  const team = TEAMS[side];
  const label = rank === null ? '' : RANK_LABELS[rank];
  return <div className={`dby-card dby-card--${side}${faceUp ? ' is-up' : ''}${outcome ? ` is-${outcome}` : ''}`}
    role="img" aria-label={faceUp && rank !== null ? `Lá ${team.label}: ${label}` : `Lá ${team.label} đang úp`}>
    <div className="dby-card__inner">
      <div className="dby-card__back" aria-hidden="true"><span className="dby-card__seal" style={iconStyle('/card-art/flame.svg')} /></div>
      <div className="dby-card__face" aria-hidden="true">
        <span className="dby-card__corner">{label}</span>
        <span className="dby-card__rank">{label}</span>
        <span className="dby-card__emblem" style={iconStyle(team.icon)} />
        <span className="dby-card__corner dby-card__corner--end">{label}</span>
      </div>
    </div>
  </div>;
}

export type SpotOutcome = 'win' | 'lose' | 'half' | null;

interface BetSpotProps {
  side: DerbySide;
  ratio: string;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  /** Why the spot does not take a chip right now (read to screen readers and shown under the spot). */
  note: string | null;
  outcome: SpotOutcome;
  onBet: () => void;
  /** A dragged chip or stack is over this spot. */
  dropOver?: boolean;
  /** Starts dragging this spot's stack to another spot (only while there is one to move). */
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** One of the three betting spots. The player's stake sits on it as a chip; the winning spot glows at the result. */
export function BetSpot({ side, ratio, placed, pending, chip, disabled, note, outcome, onBet, dropOver, onStackDown }: BetSpotProps) {
  const staked = placed + pending;
  const subtitle = side === 'draw' ? 'Hai lá bằng điểm' : TEAMS[side].team;
  return <button type="button" className={`dby-spot dby-spot--${side}`} data-outcome={outcome ?? undefined} disabled={disabled} onClick={onBet}
    data-drop-spot={side} data-drop-over={dropOver || undefined}
    aria-label={`${SIDE_LABEL[side]}, trả ${ratio}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}`}>
    {side !== 'draw' && <span className="dby-spot__emblem" style={iconStyle(TEAMS[side].icon)} aria-hidden="true" />}
    <span className="dby-spot__label">{SIDE_LABEL[side]}</span>
    <span className="dby-spot__team">{subtitle}</span>
    <span className="dby-spot__ratio">{ratio}</span>
    <span className={`dby-spot__stake${onStackDown ? ' dby-grab' : ''}`} data-empty={staked === 0 || undefined} onPointerDown={onStackDown}
      title={onStackDown ? 'Kéo sang ô khác để chuyển' : undefined}>
      {staked > 0 ? <><i className="dby-coin" aria-hidden="true" />{stakeLabel(staked)}{pending > 0 && <small> đang gửi</small>}</> : note ?? ' '}
    </span>
  </button>;
}

/** Chip values to bet with; the chosen one is lifted. With `onChipDown`, a chip can also be dragged onto a spot. */
export function ChipRail({ chips, value, onChange, disabledAbove, onChipDown }: {
  chips: readonly number[]; value: number; onChange: (chip: number) => void; disabledAbove: number;
  onChipDown?: (chip: number) => (event: ReactPointerEvent<HTMLElement>) => void;
}) {
  return <div className="dby-chips" role="radiogroup" aria-label="Chọn mệnh giá chip">
    {chips.map((chip, index) => <button key={chip} type="button" role="radio" aria-checked={chip === value} className="dby-chip" data-tier={index}
      data-draggable={onChipDown ? '' : undefined} onPointerDown={onChipDown?.(chip)}
      disabled={chip > disabledAbove} aria-label={`Chip ${formatEmber(chip)} Ember`} onClick={() => onChange(chip)}>
      <span>{chipLabel(chip)}</span>
    </button>)}
  </div>;
}

/** The last results as a bead road (oldest first, six to a column), with how often each side came up. */
export function ResultRoad({ rounds, onPick }: { rounds: readonly DerbyRound[]; onPick: (round: DerbyRound) => void }) {
  const done = rounds.filter((round): round is DerbyRound & { result: DerbyResult } => round.result !== null).slice().reverse();
  if (!done.length) return <p className="dby-muted dby-road__empty">Chưa có vòng nào kết thúc.</p>;
  const counts = { home: 0, draw: 0, away: 0 };
  for (const round of done) counts[round.result.winner] += 1;
  const share = (side: DerbySide) => `${Math.round((counts[side] / done.length) * 100)}%`;
  const streak = longestStreak(done.map(round => round.result));
  return <div className="dby-road">
    <ol className="dby-road__beads" aria-label={`${done.length} vòng gần nhất, cũ trước mới sau`}>
      {done.map((round, index) => <li key={round.id}>
        <button type="button" className={`dby-bead dby-bead--${round.result.winner}${index === done.length - 1 ? ' is-last' : ''}`}
          aria-label={`Vòng ${shortId(round.id)}: ${RANK_LABELS[round.result.home]} gặp ${RANK_LABELS[round.result.away]}, ${WINNER_LABEL[round.result.winner]}. Xem kiểm chứng`}
          onClick={() => onPick(round)}>{round.result.winner === 'home' ? 'N' : round.result.winner === 'away' ? 'K' : 'H'}</button>
      </li>)}
    </ol>
    <dl className="dby-road__stats">
      <div><dt><i className="dby-dot dby-dot--home" />Nhà</dt><dd>{share('home')}</dd></div>
      <div><dt><i className="dby-dot dby-dot--draw" />Hòa</dt><dd>{share('draw')}</dd></div>
      <div><dt><i className="dby-dot dby-dot--away" />Khách</dt><dd>{share('away')}</dd></div>
      {streak && streak.length > 1 && <div className="dby-road__streak"><dt>Chuỗi dài nhất</dt><dd>{SIDE_LABEL[streak.side]} × {streak.length}</dd></div>}
    </dl>
  </div>;
}

const stakeText = (stakes: DerbyStakes) => (['home', 'draw', 'away'] as const).filter(side => stakes[side] > 0).map(side => `${SIDE_LABEL[side]} ${stakeLabel(stakes[side])}`).join(' · ');

/** The player's own recent rounds: what was on each side, the cards, and what it paid. */
export function MyRounds({ rows, loading }: { rows: readonly DerbyMine[]; loading: boolean }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi vòng nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{stakeText(row.stakes)}</strong>
          <span>{timeLabel(row.at)}{row.result ? ` · ${RANK_LABELS[row.result.home]} – ${RANK_LABELS[row.result.away]} · ${WINNER_LABEL[row.result.winner]}` : ' · chờ lật bài'}</span>
        </div>
        <b>{row.settled ? `${signedEmber(net)}` : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}

/** After the result: who came out ahead in this round. Friends by name, anyone else as "Người chơi khác". */
export function Winners({ winners }: { winners: readonly DerbyWinner[] }) {
  if (!winners.length) return <p className="dby-muted">Chưa ai thắng ở vòng này.</p>;
  return <ul className="dby-winners">
    {winners.map((winner, index) => <li key={`${winner.player?.id ?? 'anon'}-${index}`} data-me={winner.me || undefined}>
      <span className="dby-avatar" aria-hidden="true">{winner.player?.avatarUrl ? <img src={winner.player.avatarUrl} alt="" /> : (winner.me ? 'B' : winner.player?.displayName.slice(0, 1).toUpperCase() ?? '?')}</span>
      <span>{winner.me ? 'Bạn' : winner.player?.displayName ?? 'Người chơi khác'}</span>
      <b>+{formatEmber(winner.net)}</b>
    </li>)}
  </ul>;
}

export function Dialog({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className="dby-dialog" aria-labelledby={titleId} onClose={onClose} onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dby-dialog__inner">
      <header className="dby-dialog__head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="dby-icon-btn" aria-label="Đóng" onClick={onClose}><Icon name="x" size={18} /></button>
      </header>
      {children}
    </div>
  </dialog>;
}

/** A finished round's seed, hash and cards, recomputed in the browser. */
export function FairnessDialog({ round, onClose }: { round: DerbyRound | null; onClose: () => void }) {
  const [check, setCheck] = useState<'idle' | 'checking' | 'match' | 'mismatch' | 'unsupported'>('idle');
  const seed = round?.fairness.serverSeed ?? null;
  useEffect(() => {
    if (!round || !seed || !round.result) { setCheck('idle'); return; }
    let cancelled = false;
    setCheck('checking');
    const result = round.result;
    verifyDeal(seed, round.id, round.fairness.seedCommit).then(outcome => {
      if (cancelled) return;
      if (!outcome) setCheck('unsupported');
      else setCheck(outcome.commitOk && outcome.home === result.home && outcome.away === result.away ? 'match' : 'mismatch');
    }, () => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [round, seed]);
  return <Dialog open={Boolean(round)} title={round ? `Kiểm chứng vòng ${shortId(round.id)}` : 'Kiểm chứng'} onClose={onClose}>
    {round && <>
      {round.result && <div className="dby-facts__cards" aria-label={`${RANK_LABELS[round.result.home]} gặp ${RANK_LABELS[round.result.away]}`}>
        <PlayingCard side="home" rank={round.result.home} faceUp outcome={round.result.winner === 'home' ? 'win' : round.result.winner === 'draw' ? 'draw' : 'lose'} />
        <strong>{WINNER_LABEL[round.result.winner]}</strong>
        <PlayingCard side="away" rank={round.result.away} faceUp outcome={round.result.winner === 'away' ? 'win' : round.result.winner === 'draw' ? 'draw' : 'lose'} />
      </div>}
      <dl className="dby-facts">
        <div><dt>Mã vòng</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div className="is-block"><dt>Seed hash (SHA-256, công bố trước vòng)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi lật bài)</dt><dd>{seed ? <code>{seed}</code> : <span className="dby-muted">Sẽ công bố khi lật bài.</span>}</dd></div>
      </dl>
      {seed && <p className={`dby-verify dby-verify--${check}`} role="status">
        {check === 'checking' && 'Đang tính lại…'}
        {check === 'match' && <><Icon name="check" size={16} /> Seed khớp hash đã công bố, và tính lại ra đúng hai lá này.</>}
        {check === 'mismatch' && <><Icon name="alert" size={16} /> Không khớp. Hãy báo lại cho quản trị viên.</>}
        {check === 'unsupported' && 'Trình duyệt này không tự tính lại được.'}
      </p>}
      <p className="dby-dialog__note">Mỗi lá là HMAC-SHA256 với khóa là server seed và thông điệp “mã vòng:home|away:lần thử”, lấy 32 bit đầu, chia lấy dư cho 13 (2 thấp nhất, A cao nhất). Hash của seed được công bố trước khi mở cược, nên máy chủ không đổi được lá bài sau khi bạn đặt.</p>
    </>}
  </Dialog>;
}

/** Speaker icon for the mute toggle (the shared Icon set has none). */
export function SoundIcon({ muted }: { muted: boolean }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor" fillOpacity=".15" />
    {muted
      ? <><line x1="23" y1="9" x2="17" y2="15" /><line x1="17" y1="9" x2="23" y2="15" /></>
      : <><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M19 5a10 10 0 0 1 0 14" /></>}
  </svg>;
}
