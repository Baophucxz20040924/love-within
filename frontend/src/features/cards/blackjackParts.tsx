import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { cardsApi } from './api';
import {
  ACTION_KEYS, ACTION_LABEL, PAIR_LABEL, PLUS3_LABEL, RANKS, RESULT_LABEL, SUITS, cardName, formatEmber, handValue, isRed, rankOf, shortEmber, signedEmber, suitOf,
  totalLabel, verifyShoe,
} from './blackjackLogic';
import type { BlackjackAction, BlackjackHand, BlackjackHistoryRow, BlackjackProfile, BlackjackRound, HandResult } from './blackjackTypes';
import { Dialog } from './DerbyParts';

const shortId = (id: string) => `#${id.slice(-6)}`;
const timeLabel = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '');

/**
 * A playing card: face down with the Ember seal, turned over in 3D to its rank and suit. `fly` plays it in from the
 * shoe (top right of the felt) when it first appears.
 */
export const BjCard = memo(function BjCard({ card, up, fly = false, small = false }: { card: number | null; up: boolean; fly?: boolean; small?: boolean }) {
  // Decided once, when the card first appears: a card already on the table at page load does not fly.
  const [flying] = useState(fly);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!flying || !element || typeof element.animate !== 'function') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // How far the shoe is from this box (set inline on the box by the table). Concrete numbers, not var() in
    // keyframes, so the browser can run the flight on the compositor: with six boxes dealt at once, the CSS
    // version stalled the main thread.
    const box = element.closest<HTMLElement>('.bj-seat__hands, .bj-felt__dealer');
    const x = Number.parseFloat(box?.style.getPropertyValue('--bj-fly-x') ?? '') || 140;
    const y = Number.parseFloat(box?.style.getPropertyValue('--bj-fly-y') ?? '') || -200;
    const flight = element.animate([
      { transform: `translate(${x}px, ${y}px) rotate(-24deg) scale(.6)`, opacity: 0.2 },
      { opacity: 1, offset: 0.35 },
      { transform: 'translate(0, 0) rotate(0deg) scale(1)', opacity: 1 },
    ], { duration: 500, easing: 'cubic-bezier(.2, .7, .3, 1)', fill: 'backwards' });
    return () => flight.cancel();
  }, [flying]);
  const face = card !== null;
  const rank = face ? RANKS[rankOf(card)] : '';
  const suit = face ? SUITS[suitOf(card)] : '';
  return <div ref={ref} className={`bj-card${up && face ? ' is-up' : ''}${face && isRed(card) ? ' is-red' : ''}${flying ? ' bj-card--fly' : ''}${small ? ' bj-card--small' : ''}`}
    role="img" aria-label={up && face ? cardName(card) : 'Lá úp'}>
    <div className="bj-card__inner">
      <div className="bj-card__back" aria-hidden="true"><span className="bj-card__seal" /></div>
      <div className="bj-card__face" aria-hidden="true">
        <span className="bj-card__corner"><b>{rank}</b><i>{suit}</i></span>
        <span className="bj-card__pip">{suit}</span>
        <span className="bj-card__corner bj-card__corner--end"><b>{rank}</b><i>{suit}</i></span>
      </div>
    </div>
  </div>;
});

/** The label a hand wears: BLACKJACK and QUÁ as soon as they happen, the rest with the result. */
export function handBadge(hand: BlackjackHand, shown: number, resultShown: boolean): { text: string; tone: HandResult } | null {
  const cards = hand.cards.slice(0, shown);
  if (shown === hand.cards.length && hand.blackjack) return { text: RESULT_LABEL.blackjack, tone: 'blackjack' };
  if (handValue(cards).total > 21) return { text: RESULT_LABEL.bust, tone: 'bust' };
  if (resultShown && hand.result) return { text: RESULT_LABEL[hand.result], tone: hand.result };
  return null;
}

interface HandViewProps {
  hand: BlackjackHand;
  shown: number;
  resultShown: boolean;
  active: boolean;
  /** New cards fly in from the shoe (false while the page first loads). */
  fly: boolean;
}

/** One hand: its cards fanned, the total of what is on the table, the stake, and its label. */
/** Memoised: the table re-renders ten times a second for its clocks, a hand only when what it shows changes. */
export const HandView = memo(function HandView({ hand, shown, resultShown, active, fly }: HandViewProps) {
  const cards = hand.cards.slice(0, shown);
  const badge = handBadge(hand, shown, resultShown);
  const final = hand.done && shown === hand.cards.length;
  return <div className={`bj-hand${active ? ' is-active' : ''}`} data-result={badge?.tone}
    aria-label={`Tay ${hand.id + 1}: ${cards.length ? totalLabel(cards, final) : 'chưa có lá'}${badge ? `, ${badge.text}` : ''}`}>
    <div className="bj-hand__cards" data-many={cards.length >= 4 || undefined}>
      {cards.map((card, index) => <BjCard key={`${hand.id}-${index}`} card={card} up fly={fly} />)}
    </div>
    <div className="bj-hand__meta">
      {cards.length > 0 && <span className="bj-total" data-soft={(!final && handValue(cards).soft) || undefined}>{totalLabel(cards, final)}</span>}
      {hand.stake > 0 && <span className="bj-stake" title={`{formatEmber(hand.stake)} Ember`}><i className="dby-coin" aria-hidden="true" />{shortEmber(hand.stake)}{hand.doubled && <small>×2</small>}</span>}
      {hand.insurance === 'taken' && <span className="bj-tag" title="Đã mua bảo hiểm">BH</span>}
    </div>
    {badge && <span className="bj-badge" data-tone={badge.tone}>{badge.text}</span>}
  </div>;
});

/** The dealer's cards: the hole card face down until the dealer plays, then each draw in turn. */
export const DealerHand = memo(function DealerHand({ round, shown, holeUp, fly }: { round: BlackjackRound; shown: number; holeUp: boolean; fly: boolean }) {
  const cards = round.dealer.cards.slice(0, shown);
  const up = cards.filter((card, index): card is number => card !== null && (index !== 1 || holeUp));
  const blackjack = holeUp && round.dealer.blackjack && shown >= 2;
  const bust = handValue(up).total > 21;
  const final = holeUp && shown >= round.dealer.cards.length;
  return <div className="bj-dealer" aria-label={`Nhà cái: ${up.length ? totalLabel(up, final) : 'chưa có lá'}`}>
    <div className="bj-hand__cards">
      {cards.map((card, index) => <BjCard key={`d-${index}`} card={card} up={card !== null && (index !== 1 || holeUp)} fly={fly} />)}
    </div>
    <div className="bj-hand__meta">
      {up.length > 0 && <span className="bj-total bj-total--dealer">{totalLabel(up, final)}</span>}
      {blackjack && <span className="bj-badge bj-badge--inline" data-tone="blackjack">BLACKJACK</span>}
      {bust && <span className="bj-badge bj-badge--inline" data-tone="bust">QUÁ</span>}
    </div>
  </div>;
});

/** A thin ring that empties as a decision's time runs out. */
export function TimerRing({ left, hurry, children }: { left: number; hurry: boolean; children: ReactNode }) {
  const circumference = 2 * Math.PI * 22;
  return <span className="bj-ring" data-hurry={hurry || undefined}>
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <circle cx="24" cy="24" r="22" className="bj-ring__track" />
      <circle cx="24" cy="24" r="22" className="bj-ring__bar" style={{ strokeDasharray: circumference, strokeDashoffset: circumference * (1 - Math.max(0, Math.min(1, left))) }} />
    </svg>
    {children}
  </span>;
}

/** A player's photo or initial; someone who is not a friend shows as a plain mark. */
export const Avatar = memo(function Avatar({ player, me }: { player: BlackjackProfile | null; me?: boolean }) {
  return <span className="bj-avatar" data-stranger={!player || undefined} aria-hidden="true">
    {player?.avatarUrl ? <img src={player.avatarUrl} alt="" /> : (me ? 'B' : player?.displayName.slice(0, 1).toUpperCase() ?? '•')}
  </span>;
});

interface BetSpotsProps {
  seat: number;
  stakes: { main: number; pairs: number; plus3: number };
  /** Why chips cannot go here now (null when they can). */
  block: string | null;
  chip: number;
  onBet: (kind: 'main' | 'pairs' | 'plus3') => void;
  label: string;
}

/** A seat's betting circles: the main bet, and the two side bets beside it. */
export function BetSpots({ seat, stakes, block, chip, onBet, label }: BetSpotsProps) {
  const spot = (kind: 'main' | 'pairs' | 'plus3', text: string) => {
    const amount = stakes[kind];
    const sideBlocked = kind !== 'main' && stakes.main === 0 ? 'Đặt cược chính trước' : null;
    const why = block ?? sideBlocked;
    return <button type="button" className={`bj-spot bj-spot--${kind}`} disabled={Boolean(why)} title={why ?? undefined} onClick={() => onBet(kind)}
      aria-label={`${label}, ${text}: ${amount ? `${formatEmber(amount)} Ember` : 'chưa đặt'}. ${why ?? `Đặt ${formatEmber(chip)} Ember`}`}>
      <span className="bj-spot__name">{text}</span>
      {amount > 0 ? <span className="bj-spot__chip">{shortEmber(amount)}</span> : <span className="bj-spot__empty" aria-hidden="true">+</span>}
    </button>;
  };
  return <div className="bj-spots" data-seat={seat}>
    {spot('pairs', 'PP')}
    {spot('main', 'Cược')}
    {spot('plus3', '21+3')}
  </div>;
}

/** The moves for the hand whose turn it is, with their keyboard keys. Only legal moves show. */
export function ActionBar({ actions, blocked, busy, onAct }: { actions: BlackjackAction[]; blocked: Partial<Record<BlackjackAction, string>>; busy: boolean; onAct: (action: BlackjackAction) => void }) {
  return <div className="bj-actions" role="group" aria-label="Lượt của bạn">
    {actions.filter(action => ACTION_KEYS[action]).map(action => <button key={action} type="button" className={`bj-act bj-act--${action}`} disabled={busy || Boolean(blocked[action])}
      title={blocked[action]} onClick={() => onAct(action)} aria-keyshortcuts={ACTION_KEYS[action]?.toUpperCase()}>
      <span>{ACTION_LABEL[action]}</span><kbd aria-hidden="true">{ACTION_KEYS[action]?.toUpperCase()}</kbd>
    </button>)}
  </div>;
}

export function InsurancePanel({ cost, hands, busy, blocked, onAnswer }: { cost: number; hands: number; busy: boolean; blocked: string | null; onAnswer: (take: boolean) => void }) {
  return <div className="bj-insurance" role="group" aria-label="Bảo hiểm">
    <p><strong>Nhà cái ngửa A.</strong> Mua bảo hiểm{hands > 1 ? ` cho ${hands} ô` : ''}? {formatEmber(cost)} Ember, trả 2 ăn 1 nếu nhà cái có Blackjack.</p>
    <div className="bj-insurance__buttons">
      <button type="button" className="bj-act bj-act--insurance" disabled={busy || Boolean(blocked)} title={blocked ?? undefined} onClick={() => onAnswer(true)}>Có</button>
      <button type="button" className="bj-act" disabled={busy} onClick={() => onAnswer(false)}>Không</button>
    </div>
  </div>;
}

/** Side-bet results on the seat's first two cards, as a small line under the seat. */
export function SideResults({ hand, stakes }: { hand: BlackjackHand | undefined; stakes: { pairs: number; plus3: number } }) {
  if (!hand?.side || (!stakes.pairs && !stakes.plus3)) return null;
  return <p className="bj-sides">
    {stakes.pairs > 0 && <span data-win={Boolean(hand.side.pairs) || undefined}>PP: {hand.side.pairs ? PAIR_LABEL[hand.side.pairs] : 'không có đôi'}</span>}
    {stakes.plus3 > 0 && <span data-win={Boolean(hand.side.plus3) || undefined}>21+3: {hand.side.plus3 ? PLUS3_LABEL[hand.side.plus3] : 'không ăn'}</span>}
  </p>;
}

/** The player's last rounds at this table; each opens the fairness check. */
export const HistoryList = memo(function HistoryList({ rows, loading, onPick }: { rows: readonly BlackjackHistoryRow[]; loading: boolean; onPick: (id: string) => void }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa chơi ván nào.</p>;
  return <ul className="dby-mine bj-history">
    {rows.map(row => {
      const tone = !row.settled ? 'open' : row.net > 0 ? 'won' : row.net < 0 ? 'lost' : 'even';
      const dealer = row.dealer.cards.filter((card): card is number => card !== null);
      return <li key={row.id}>
        <button type="button" className="dby-mine__row bj-history__row" data-tone={tone} onClick={() => onPick(row.id)} aria-label={`Ván ${shortId(row.id)}, ${signedEmber(row.net)} Ember. Xem kiểm chứng`}>
          <div>
            <strong>{row.hands.map(hand => `${totalLabel(hand.cards, true)}${hand.result ? ` ${RESULT_LABEL[hand.result].toLowerCase()}` : ''}`).join(' · ') || '—'}</strong>
            <span>{timeLabel(row.settledAt)} · nhà cái {dealer.length ? totalLabel(dealer, true) : '—'}{row.dealer.blackjack ? ' (Blackjack)' : ''}</span>
          </div>
          <b>{signedEmber(row.net)}</b>
        </button>
      </li>;
    })}
  </ul>;
});

/** A finished round's seed and shoe, rebuilt in the browser and compared with every card dealt. */
export function BlackjackFairness({ roundId, onClose }: { roundId: string | null; onClose: () => void }) {
  const [round, setRound] = useState<BlackjackRound | null>(null);
  const [check, setCheck] = useState<null | 'checking' | 'unsupported' | { commitOk: boolean; shoeOk: boolean; tableOk: boolean }>(null);
  useEffect(() => {
    setRound(null);
    setCheck(null);
    if (!roundId) return;
    let cancelled = false;
    void cardsApi.blackjackRound(roundId).then(async ({ round: loaded }) => {
      if (cancelled) return;
      setRound(loaded);
      if (!loaded.fairness.serverSeed) return;
      setCheck('checking');
      const result = await verifyShoe(loaded);
      if (!cancelled) setCheck(result ?? 'unsupported');
    }).catch(() => { if (!cancelled) setCheck('unsupported'); });
    return () => { cancelled = true; };
  }, [roundId]);
  const line = (ok: boolean, text: string) => <li className={ok ? 'is-ok' : 'is-bad'}><Icon name={ok ? 'check' : 'alert'} size={15} />{text}</li>;
  const dealer = round?.dealer.cards.filter((card): card is number => card !== null) ?? [];
  return <Dialog open={Boolean(roundId)} title={roundId ? `Kiểm chứng ván ${shortId(roundId)}` : 'Kiểm chứng'} onClose={onClose}>
    {!round ? <p className="dby-muted">Đang tải…</p> : <>
      {dealer.length > 0 && <div className="bj-fair__cards" aria-label="Các lá của nhà cái">
        <span>Nhà cái</span>{dealer.map((card, index) => <BjCard key={index} card={card} up small />)}<b>{totalLabel(dealer, true)}</b>
      </div>}
      <dl className="dby-facts">
        <div><dt>Mã ván</dt><dd><code>{round.id}</code></dd></div>
        <div><dt>Thuật toán</dt><dd><code>{round.fairness.algorithm}</code></dd></div>
        <div><dt>Lá đã ra</dt><dd>{round.fairness.dealt ? `${round.fairness.dealt.length} / 416` : '—'}</dd></div>
        <div className="is-block"><dt>Seed hash (công bố trước ván)</dt><dd><code>{round.fairness.seedCommit}</code></dd></div>
        <div className="is-block"><dt>Server seed (mở khi quyết toán)</dt><dd>{round.fairness.serverSeed ? <code>{round.fairness.serverSeed}</code> : <span className="dby-muted">Sẽ công bố khi ván quyết toán.</span>}</dd></div>
      </dl>
      {round.fairness.testShoe && <p className="dby-verify">Ván chạy thử: thứ tự lá được ép sẵn để kiểm thử, nên không khớp seed.</p>}
      {check === 'checking' && <p className="dby-verify" role="status">Đang xáo lại 416 lá…</p>}
      {check === 'unsupported' && <p className="dby-verify">Trình duyệt này không tự tính lại được.</p>}
      {check && typeof check === 'object' && <ul className="bj-fair__checks" role="status">
        {line(check.commitOk, 'Seed khớp hash đã công bố')}
        {line(check.shoeOk, 'Xáo lại từ seed ra đúng thứ tự các lá đã chia')}
        {line(check.tableOk, 'Mọi lá trên bàn đều nằm trong số lá đã chia')}
      </ul>}
      <p className="dby-dialog__note">Shoe 8 bộ (416 lá) xáo bằng Fisher–Yates: với i từ 415 về 1, đổi lá i với lá j, j rút bằng HMAC-SHA256 khóa là server seed, thông điệp “mã ván:shoe:lần”, lấy 32 bit đầu. Lá ra theo thứ tự: chia vòng đầu từng ghế rồi nhà cái, hai lượt; sau đó từng lần rút.</p>
    </>}
  </Dialog>;
}
