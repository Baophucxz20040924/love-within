import type { BlackjackAction, BlackjackBet, BlackjackHand, BlackjackRound, BlackjackState, BlackjackTiming, HandResult, PairKind, Plus3Kind, SeatStakes, StakeSet } from './blackjackTypes';

/**
 * Ember Blackjack on the client: card labels, hand totals, the table's timeline on the server's marks (the first
 * deal card by card, the hole card, the dealer's draws, the result), sums, and the browser-side check of a shoe.
 */
export { chipLabel, formatEmber, signedEmber } from './derbyLogic';

/** A card is `deck*52 + rank*4 + suit`: rank 0..12 is A..K, suit 0..3 is ♠ ♥ ♦ ♣ (backend/src/services/blackjack/logic.ts). */
export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export const SUITS = ['♠', '♥', '♦', '♣'] as const;
export const SUIT_NAMES = ['bích', 'cơ', 'rô', 'chuồn'] as const;
export const SHOE_SIZE = 416;
export const rankOf = (card: number) => Math.floor((card % 52) / 4);
export const suitOf = (card: number) => card % 4;
export const isRed = (card: number) => suitOf(card) === 1 || suitOf(card) === 2;
export const pointsOf = (card: number) => Math.min(10, rankOf(card) + 1);
export const cardName = (card: number) => `${RANKS[rankOf(card)]} ${SUIT_NAMES[suitOf(card)]}`;

export function handValue(cards: readonly number[]): { total: number; soft: boolean } {
  let total = 0;
  let aces = 0;
  for (const card of cards) {
    const points = pointsOf(card);
    total += points;
    if (points === 1) aces += 1;
  }
  if (aces > 0 && total + 10 <= 21) return { total: total + 10, soft: true };
  return { total, soft: false };
}

/** "12", or "7/17" while an ace still counts 11 and the hand may still draw (a soft 21, or a finished hand, reads its best total). */
export function totalLabel(cards: readonly number[], final = false): string {
  if (!cards.length) return '';
  const { total, soft } = handValue(cards);
  return soft && total < 21 && !final ? `${total - 10}/${total}` : String(total);
}

export const RESULT_LABEL: Record<HandResult, string> = { blackjack: 'BLACKJACK', win: 'THẮNG', push: 'HÒA', lose: 'THUA', bust: 'QUÁ' };
export const ACTION_LABEL: Record<BlackjackAction, string> = { hit: 'Rút', stand: 'Dằn', double: 'Gấp đôi', split: 'Tách', insurance: 'Có', 'no-insurance': 'Không' };
/** Keyboard shortcuts for the four moves (H, S, D, P). */
export const ACTION_KEYS: Partial<Record<BlackjackAction, string>> = { hit: 'h', stand: 's', double: 'd', split: 'p' };
export const PLAY_ACTIONS: readonly BlackjackAction[] = ['hit', 'stand', 'double', 'split'];
export const PAIR_LABEL: Record<PairKind, string> = { perfect: 'Đôi giống hệt', coloured: 'Đôi cùng màu', mixed: 'Đôi khác màu' };
export const PLUS3_LABEL: Record<Plus3Kind, string> = { 'suited-trips': 'Sám cùng chất', 'straight-flush': 'Thùng phá sảnh', trips: 'Sám', straight: 'Sảnh', flush: 'Thùng' };
export const SIDE_LABEL = { main: 'Cược chính', pairs: 'Perfect Pairs', plus3: '21+3' } as const;

export type BlackjackSnapshot = BlackjackState & { clockOffset: number };
export type TableStage = 'betting' | 'dealing' | 'insurance' | 'playing' | 'dealer' | 'result';

export interface TableFrame {
  /** Server time (ms). */
  now: number;
  stage: TableStage;
  /** How many of each hand's cards are on the table (by hand id). */
  shown: Record<number, number>;
  /** How many of the dealer's cards are on the table, and whether the hole card is face up. */
  dealerShown: number;
  holeUp: boolean;
  /** Decisions are open (the first deal is all out). */
  open: boolean;
  resultShown: boolean;
}

const at = (iso: string | null) => (iso ? Date.parse(iso) : Number.NaN);

/**
 * What the table shows at server time `now`. The first deal goes seat by seat then the dealer, twice, one card every
 * `dealCard` ms from `dealtAt`; at `dealerAt` the hole card turns, then each draw follows `dealerCard` ms apart.
 */
export function tableFrame(round: BlackjackRound, timing: BlackjackTiming, now: number): TableFrame {
  const shown: Record<number, number> = {};
  const resultShown = Number.isFinite(at(round.resultAt)) && now >= at(round.resultAt);
  if (round.phase === 'betting' || !round.dealtAt) {
    return { now, stage: 'betting', shown, dealerShown: 0, holeUp: false, open: false, resultShown: false };
  }
  const dealtAt = at(round.dealtAt);
  const decideAt = at(round.decideAt);
  const dealing = now < decideAt;
  const originals = round.hands.filter(hand => hand.splitFrom === null);
  const count = originals.length;
  for (const hand of round.hands) {
    if (!dealing) { shown[hand.id] = hand.cards.length; continue; }
    const index = originals.indexOf(hand);
    if (index < 0) { shown[hand.id] = 0; continue; }
    shown[hand.id] = (now >= dealtAt + index * timing.dealCard ? 1 : 0) + (now >= dealtAt + (count + 1 + index) * timing.dealCard ? 1 : 0);
  }
  const dealerAt = at(round.dealerAt);
  const dealerPlays = Number.isFinite(dealerAt) && now >= dealerAt;
  let dealerShown = dealing ? (now >= dealtAt + count * timing.dealCard ? 1 : 0) + (now >= dealtAt + (2 * count + 1) * timing.dealCard ? 1 : 0) : 2;
  if (dealerPlays) {
    const extra = round.dealer.cards.slice(2).filter((_, i) => now >= dealerAt + timing.holeFlip + i * timing.dealerCard).length;
    dealerShown = 2 + extra;
  }
  const stage: TableStage = resultShown ? 'result'
    : dealing ? 'dealing'
    : dealerPlays ? 'dealer'
    : round.phase === 'insurance' ? 'insurance'
    : round.phase === 'playing' ? 'playing'
    : 'dealer';
  return { now, stage, shown, dealerShown, holeUp: dealerPlays, open: !dealing, resultShown };
}

/** The dealer's cards face up on the table at this frame (the hole card only once turned). */
export function dealerFaceUp(round: BlackjackRound, frame: TableFrame): number[] {
  return round.dealer.cards.slice(0, frame.dealerShown).filter((card, index): card is number => card !== null && (index !== 1 || frame.holeUp));
}

export const potTotal = (pot: StakeSet | undefined) => (pot ? pot.main + pot.pairs + pot.plus3 : 0);
/** Ember in a small space (a box, a chip): 950, 1,5K, 25K, 1,2M, 46B. */
const ONE_DECIMAL = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 });
const NO_DECIMAL = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
export function shortEmber(value: number): string {
  const short = (n: number, unit: string) => `${(n < 10 ? ONE_DECIMAL : NO_DECIMAL).format(n)}${unit}`;
  if (value < 1_000) return String(value);
  if (value < 1_000_000) return short(value / 1_000, 'K');
  if (value < 1_000_000_000) return short(value / 1_000_000, 'M');
  return short(value / 1_000_000_000, 'B');
}
export const stakesTotal = (stakes: SeatStakes) => Object.values(stakes).reduce((sum, item) => sum + potTotal(item), 0);
export function addStake(stakes: SeatStakes, seat: number, kind: 'main' | 'pairs' | 'plus3', amount: number): SeatStakes {
  const entry = stakes[String(seat)] ?? { main: 0, pairs: 0, plus3: 0 };
  return { ...stakes, [String(seat)]: { ...entry, [kind]: entry[kind] + amount } };
}

/** What the player has in a round and got back (cancelled bets count for neither). */
export function betsNet(bets: readonly BlackjackBet[]): { staked: number; paid: number; net: number; settled: boolean } {
  const live = bets.filter(bet => bet.status !== 'cancelled');
  const staked = live.reduce((sum, bet) => sum + bet.amount, 0);
  const paid = live.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
  return { staked, paid, net: paid - staked, settled: live.length > 0 && live.every(bet => bet.status === 'settled') };
}

/** A copy that knows less about the table (a slower answer) must not replace a newer one already on screen. */
export function isNewer(next: BlackjackState, current: BlackjackState | undefined): boolean {
  if (!current) return true;
  if (next.round.id !== current.round.id) return next.round.id > current.round.id;
  const [nextTable, , nextRound] = next.version.split('.').map(Number);
  const [currentTable, , currentRound] = current.version.split('.').map(Number);
  if (nextRound !== currentRound) return nextRound! > currentRound!;
  if (nextTable !== currentTable) return nextTable! > currentTable!;
  return Date.parse(next.serverNow) >= Date.parse(current.serverNow);
}

export const handsOf = (round: BlackjackRound, player: string | null) => round.hands.filter(hand => hand.player === player);
export const turnHand = (round: BlackjackRound): BlackjackHand | null => (round.phase === 'playing' && round.turn ? round.hands.find(hand => hand.id === round.turn!.hand) ?? null : null);

// ---- fairness: rebuild the shoe in the browser ------------------------------------------------------------------

const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * The server's recipe (backend/src/services/blackjack/logic.ts): Fisher–Yates over 416 cards from i = 415 down to
 * 1, each swap drawn as HMAC-SHA256 keyed by the seed over "roundId:shoe:n", first 32 bits, rejection-sampled.
 * Then: the cards that left the shoe are its first ones, in order, and every card on the table is one of them.
 * Null without Web Crypto (an insecure origin) or before the seed is out.
 */
export async function verifyShoe(round: BlackjackRound): Promise<{ commitOk: boolean; shoeOk: boolean; tableOk: boolean } | null> {
  const seed = round.fairness.serverSeed;
  const dealt = round.fairness.dealt;
  const subtle = globalThis.crypto?.subtle;
  if (!seed || !dealt || !subtle) return null;
  const key = await subtle.importKey('raw', encoder.encode(seed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const words: number[] = [];
  const fetchWords = async (count: number) => {
    const from = words.length;
    const batch = await Promise.all(Array.from({ length: count }, (_, i) => subtle.sign('HMAC', key, encoder.encode(`${round.id}:shoe:${from + i}`))));
    for (const mac of batch) words.push(new DataView(mac).getUint32(0));
  };
  let next = 0;
  const below = async (n: number) => {
    const limit = Math.floor(2 ** 32 / n) * n;
    for (;;) {
      if (next >= words.length) await fetchWords(64);
      const value = words[next++]!;
      if (value < limit) return value % n;
    }
  };
  await fetchWords(SHOE_SIZE);
  const shoe = Array.from({ length: SHOE_SIZE }, (_, i) => i);
  for (let i = SHOE_SIZE - 1; i > 0; i--) {
    const j = await below(i + 1);
    [shoe[i], shoe[j]] = [shoe[j]!, shoe[i]!];
  }
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(seed)));
  const shoeOk = dealt.every((card, index) => shoe[index] === card);
  const left = new Map<number, number>();
  for (const card of dealt) left.set(card, (left.get(card) ?? 0) + 1);
  const onTable = [...round.dealer.cards, ...round.hands.flatMap(hand => hand.cards)].filter((card): card is number => card !== null);
  const tableOk = onTable.length === dealt.length && onTable.every(card => {
    const n = left.get(card) ?? 0;
    left.set(card, n - 1);
    return n > 0;
  });
  return { commitOk: commit === round.fairness.seedCommit.toLowerCase(), shoeOk, tableOk };
}
