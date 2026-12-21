import { SeedStream } from '../shared/seedStream.js';

/**
 * Ember Blackjack (plan/EMBER_BLACKJACK.md): an 8-deck shoe shuffled per round from the round's server seed, the
 * usual rules (dealer stands on every 17, peeks for blackjack under an ace or a ten, blackjack pays 3:2, insurance
 * 2:1, double on any first two cards, one split, split aces take one card) and two side bets. The cards are plain
 * random: nothing here is tuned towards a return; the house edge is what the rules leave.
 *
 * Cards leave the shoe in a fixed order (the first deal seat by seat then the dealer, twice over; then every draw as
 * it happens), so the seed and the log of moves rebuild the whole round.
 */
export const BLACKJACK_ALGORITHM = 'hmac-sha256-blackjack-v1';
export const DECKS = 8;
export const SHOE_SIZE = DECKS * 52;

/** A card is `deck*52 + rank*4 + suit`: rank 0..12 is A..K, suit 0..3 is ♠ ♥ ♦ ♣. */
export const RANK_LABELS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'] as const;
export const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const;
export const rankOf = (card: number) => Math.floor((card % 52) / 4);
export const suitOf = (card: number) => card % 4;
export const deckOf = (card: number) => Math.floor(card / 52);
export const isRed = (card: number) => suitOf(card) === 1 || suitOf(card) === 2;
/** A counts 1 here (handValue lifts one ace to 11 when it fits); J, Q, K count 10. */
export const pointsOf = (card: number) => Math.min(10, rankOf(card) + 1);
export const cardLabel = (card: number) => `${RANK_LABELS[rankOf(card)]}${SUIT_SYMBOLS[suitOf(card)]}`;

/** "A", "2".."10" (or "T"), "J", "Q", "K" to a rank index; -1 when it is none of them. */
export function parseRank(text: string): number {
  const label = text.trim().toUpperCase();
  return RANK_LABELS.indexOf((label === 'T' ? '10' : label) as (typeof RANK_LABELS)[number]);
}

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

/** An ace and a ten-point card as the first two cards of a hand that was not split. */
export const isBlackjack = (cards: readonly number[], fromSplit: boolean) => !fromSplit && cards.length === 2 && handValue(cards).total === 21;
export const isBust = (cards: readonly number[]) => handValue(cards).total > 21;

/** Fisher–Yates over the 416 cards, each swap drawn as below('shoe', i + 1) from i = 415 down to 1. */
export function shuffleShoe(serverSeed: string, roundId: string): number[] {
  const shoe = Array.from({ length: SHOE_SIZE }, (_, index) => index);
  const stream = new SeedStream(serverSeed, roundId);
  for (let i = SHOE_SIZE - 1; i > 0; i--) {
    const j = stream.below('shoe', i + 1);
    [shoe[i], shoe[j]] = [shoe[j]!, shoe[i]!];
  }
  return shoe;
}

/**
 * Test runs only: the listed ranks leave the shoe first, in order, each taken from where it first sits in the
 * shuffled shoe; every other card keeps its order. Such a round no longer matches its seed.
 */
export function forceShoe(shoe: readonly number[], ranks: readonly number[] | null | undefined): number[] {
  if (!ranks?.length) return [...shoe];
  const rest = [...shoe];
  const front: number[] = [];
  for (const rank of ranks) {
    const at = rest.findIndex(card => rankOf(card) === rank);
    if (at < 0) break;
    front.push(rest.splice(at, 1)[0]!);
  }
  return [...front, ...rest];
}

// ---- the round ---------------------------------------------------------------------------------------------------

export type Phase = 'betting' | 'insurance' | 'playing' | 'dealer' | 'settled';
export type HandResult = 'blackjack' | 'win' | 'push' | 'lose' | 'bust';
export type ActionType = 'hit' | 'stand' | 'double' | 'split' | 'insurance' | 'no-insurance';
export const ACTION_TYPES: readonly ActionType[] = ['hit', 'stand', 'double', 'split', 'insurance', 'no-insurance'];

export interface Hand {
  /** Stable within the round; split hands take the next free id. */
  id: number;
  seat: number;
  userId: string;
  cards: number[];
  /** The main bet on the seat, or what the split put on this hand; doubling adds it again to `stake`. */
  base: number;
  stake: number;
  doubled: boolean;
  /** The hand this one was split off, or null. */
  splitFrom: number | null;
  /** Both hands of a split: a two-card 21 is then not a blackjack, and neither hand splits again. */
  fromSplit: boolean;
  /** Split aces take one card each and stop. */
  splitAces: boolean;
  done: boolean;
  insurance: 'taken' | 'declined' | null;
  /** The seat's first two cards (the side bets read them); null on a hand made by a split. */
  first: number[] | null;
  /** Set when the dealer has played. */
  result: HandResult | null;
}

export interface Turn { hand: number; endsAt: number }

export interface LogEntry {
  t: 'deal' | ActionType | 'auto-stand' | 'auto-decline' | 'peek' | 'dealer';
  at: number;
  hand?: number;
  by?: string;
  op?: string;
  bet?: string;
}

/** What changes as a round plays: everything the engine reads and writes. */
export interface Play {
  phase: Phase;
  /** Next card to leave the shoe. */
  cursor: number;
  dealer: number[];
  hands: Hand[];
  turn: Turn | null;
  dealtAt: number | null;
  /** The first deal is on the table and decisions open. */
  decideAt: number | null;
  insuranceEndsAt: number | null;
  dealerAt: number | null;
  resultAt: number | null;
  /** The dealer checked the hole card for blackjack (an ace or a ten up). */
  peeked: boolean;
  log: LogEntry[];
}

/** Each decision gets `turnMs`; insurance is open for `insuranceMs` once the cards are out. */
export interface Clock { turnMs: number; insuranceMs: number }

/** How long the table shows each step (ms); the client plays its animation on the same marks. */
export const TIMING = {
  /** Between cards of the first deal. */
  dealCard: 300,
  /** After the last card of the first deal, before decisions open. */
  dealPad: 400,
  /** The dealer turns the hole card over. */
  holeFlip: 700,
  /** Each card the dealer draws. */
  dealerCard: 800,
  /** After the dealer's last card, the result. */
  resultPad: 700,
} as const;

export class RuleError extends Error {
  constructor(readonly code: 'BLACKJACK_NOT_YOUR_TURN' | 'BLACKJACK_ACTION_NOT_ALLOWED' | 'BLACKJACK_PHASE', message: string) {
    super(message);
    this.name = 'RuleError';
  }
}

export function newPlay(): Play {
  return { phase: 'betting', cursor: 0, dealer: [], hands: [], turn: null, dealtAt: null, decideAt: null, insuranceEndsAt: null, dealerAt: null, resultAt: null, peeked: false, log: [] };
}

/** Insurance costs half the main bet, rounded down; a bet too small to halve gets none. */
export const insuranceCost = (hand: Pick<Hand, 'base'>) => Math.floor(hand.base / 2);
const insurable = (hand: Hand) => hand.splitFrom === null && insuranceCost(hand) > 0;
const draw = (play: Play, shoe: readonly number[]) => {
  const card = shoe[play.cursor];
  if (card === undefined) throw new Error('The shoe ran out.');
  play.cursor += 1;
  return card;
};

export interface SeatStake { seat: number; userId: string; stake: number }

/**
 * The first deal at `at`: a card to each seat with a bet (in seat order), one to the dealer, then the same again;
 * the dealer's second card is the hole card. Then insurance under an ace, the peek under an ace or a ten, the turns.
 */
export function deal(play: Play, seats: readonly SeatStake[], shoe: readonly number[], at: number, clock: Clock): void {
  if (play.phase !== 'betting') throw new RuleError('BLACKJACK_PHASE', 'Vòng này đã chia bài.');
  const ordered = [...seats].filter(seat => seat.stake > 0).sort((a, b) => a.seat - b.seat);
  if (!ordered.length) throw new RuleError('BLACKJACK_PHASE', 'Chưa có cược nào.');
  play.cursor = 0;
  play.dealer = [];
  play.hands = ordered.map((seat, index) => ({
    id: index, seat: seat.seat, userId: seat.userId, cards: [], base: seat.stake, stake: seat.stake, doubled: false,
    splitFrom: null, fromSplit: false, splitAces: false, done: false, insurance: null, first: null, result: null,
  }));
  for (let pass = 0; pass < 2; pass++) {
    for (const hand of play.hands) hand.cards.push(draw(play, shoe));
    play.dealer.push(draw(play, shoe));
  }
  for (const hand of play.hands) {
    hand.first = [...hand.cards];
    if (isBlackjack(hand.cards, false)) hand.done = true;
  }
  play.dealtAt = at;
  play.decideAt = at + (play.hands.length * 2 + 2) * TIMING.dealCard + TIMING.dealPad;
  play.log.push({ t: 'deal', at });
  if (rankOf(play.dealer[0]!) === 0 && play.hands.some(insurable)) {
    play.phase = 'insurance';
    play.insuranceEndsAt = play.decideAt + clock.insuranceMs;
    return;
  }
  peekAndPlay(play, play.decideAt, shoe, play.decideAt + clock.turnMs);
}

/**
 * Under an ace or a ten the dealer checks for blackjack; with one the round ends here, else the turns start (the
 * first one ending at `turnEndsAt`).
 */
function peekAndPlay(play: Play, at: number, shoe: readonly number[], turnEndsAt: number): void {
  play.insuranceEndsAt = null;
  const up = pointsOf(play.dealer[0]!);
  if (up === 1 || up === 10) {
    play.peeked = true;
    play.log.push({ t: 'peek', at });
    if (isBlackjack(play.dealer, false)) {
      for (const hand of play.hands) hand.done = true;
      dealerTurn(play, at, shoe);
      return;
    }
  }
  nextTurn(play, at, shoe, turnEndsAt);
}

/** The first hand still in play gets the turn until `endsAt`; when none is left, the dealer plays. */
function nextTurn(play: Play, at: number, shoe: readonly number[], endsAt: number): void {
  const hand = play.hands.find(item => !item.done);
  if (!hand) { dealerTurn(play, at, shoe); return; }
  play.phase = 'playing';
  play.turn = { hand: hand.id, endsAt };
}

/**
 * The dealer turns the hole card and, if any hand is still alive (not bust, not a blackjack), draws to 17 or more
 * (standing on a soft 17 too). Every hand gets its result; the result shows once the dealer's cards are all out.
 */
function dealerTurn(play: Play, at: number, shoe: readonly number[]): void {
  play.phase = 'dealer';
  play.turn = null;
  play.dealerAt = at;
  const dealerBlackjack = isBlackjack(play.dealer, false);
  const alive = !dealerBlackjack && play.hands.some(hand => !isBust(hand.cards) && !isBlackjack(hand.cards, hand.fromSplit));
  let draws = 0;
  if (alive) {
    while (handValue(play.dealer).total < 17) { play.dealer.push(draw(play, shoe)); draws += 1; }
  }
  for (const hand of play.hands) hand.result = handResult(hand, play.dealer);
  play.resultAt = at + TIMING.holeFlip + draws * TIMING.dealerCard + TIMING.resultPad;
  play.log.push({ t: 'dealer', at });
}

export function handResult(hand: Pick<Hand, 'cards' | 'fromSplit'>, dealer: readonly number[]): HandResult {
  const mine = handValue(hand.cards).total;
  if (mine > 21) return 'bust';
  const dealerBlackjack = isBlackjack(dealer, false);
  if (isBlackjack(hand.cards, hand.fromSplit)) return dealerBlackjack ? 'push' : 'blackjack';
  if (dealerBlackjack) return 'lose';
  const theirs = handValue(dealer).total;
  if (theirs > 21 || mine > theirs) return 'win';
  return mine === theirs ? 'push' : 'lose';
}

const handOf = (play: Play, id: number) => play.hands.find(hand => hand.id === id);

/** What the hand may do now by the rules (whether the player can afford a double or a split is the service's check). */
export function allowedActions(play: Play, handId: number): ActionType[] {
  const hand = handOf(play, handId);
  if (!hand) return [];
  if (play.phase === 'insurance') return insurable(hand) && hand.insurance === null ? ['insurance', 'no-insurance'] : [];
  if (play.phase !== 'playing' || play.turn?.hand !== handId || hand.done) return [];
  const actions: ActionType[] = ['hit', 'stand'];
  if (hand.cards.length === 2 && !hand.doubled && !hand.splitAces) actions.push('double');
  const splitOnce = !hand.fromSplit && !play.hands.some(other => other.splitFrom === hand.id);
  if (hand.cards.length === 2 && splitOnce && pointsOf(hand.cards[0]!) === pointsOf(hand.cards[1]!)) actions.push('split');
  return actions;
}

export interface ActionMeta { by: string; op?: string; bet?: string }

/**
 * One move at `at`. Hit draws a card (21 or more ends the hand); double draws one card and ends it; split moves the
 * second card to a new hand right after this one and gives each a card (aces stop there). Insurance decisions come
 * from every seat at once; when all are in, the dealer peeks.
 */
export function act(play: Play, handId: number, action: ActionType, at: number, shoe: readonly number[], clock: Clock, meta: ActionMeta): void {
  if (!allowedActions(play, handId).includes(action)) {
    const hand = handOf(play, handId);
    if (play.phase === 'playing' && hand && play.turn?.hand !== handId) throw new RuleError('BLACKJACK_NOT_YOUR_TURN', 'Chưa tới lượt tay này.');
    throw new RuleError('BLACKJACK_ACTION_NOT_ALLOWED', 'Tay này không làm được việc đó lúc này.');
  }
  const hand = handOf(play, handId)!;
  play.log.push({ t: action, at, hand: handId, by: meta.by, ...(meta.op ? { op: meta.op } : {}), ...(meta.bet ? { bet: meta.bet } : {}) });
  if (action === 'insurance' || action === 'no-insurance') {
    hand.insurance = action === 'insurance' ? 'taken' : 'declined';
    if (play.hands.filter(insurable).every(item => item.insurance !== null)) {
      const start = Math.max(at, play.decideAt ?? at);
      peekAndPlay(play, start, shoe, start + clock.turnMs);
    }
    return;
  }
  if (action === 'hit') {
    hand.cards.push(draw(play, shoe));
    if (handValue(hand.cards).total >= 21) hand.done = true;
  } else if (action === 'stand') {
    hand.done = true;
  } else if (action === 'double') {
    hand.stake += hand.base;
    hand.doubled = true;
    hand.cards.push(draw(play, shoe));
    hand.done = true;
  } else {
    const aces = pointsOf(hand.cards[0]!) === 1;
    const moved = hand.cards.pop()!;
    const twin: Hand = {
      id: Math.max(...play.hands.map(item => item.id)) + 1, seat: hand.seat, userId: hand.userId, cards: [moved], base: hand.base, stake: hand.base,
      doubled: false, splitFrom: hand.id, fromSplit: true, splitAces: aces, done: false, insurance: null, first: null, result: null,
    };
    hand.fromSplit = true;
    hand.splitAces = aces;
    hand.cards.push(draw(play, shoe));
    twin.cards.push(draw(play, shoe));
    for (const item of [hand, twin]) if (aces || handValue(item.cards).total >= 21) item.done = true;
    play.hands.splice(play.hands.indexOf(hand) + 1, 0, twin);
  }
  if (hand.done) nextTurn(play, at, shoe, at + clock.turnMs);
  else play.turn = { hand: hand.id, endsAt: at + clock.turnMs };
}

/**
 * Every timer that ran out by `now`, in order, on its own mark: insurance nobody answered is declined; a hand whose
 * time is up stands, and the next hand gets its full time.
 * Returns whether anything changed.
 */
export function runClock(play: Play, now: number, shoe: readonly number[], clock: Clock): boolean {
  let changed = false;
  for (let guard = 0; guard < 64; guard++) {
    if (play.phase === 'insurance' && play.insuranceEndsAt !== null && now >= play.insuranceEndsAt) {
      const at = play.insuranceEndsAt;
      for (const hand of play.hands.filter(item => insurable(item) && item.insurance === null)) {
        hand.insurance = 'declined';
        play.log.push({ t: 'auto-decline', at, hand: hand.id });
      }
      peekAndPlay(play, at, shoe, at + clock.turnMs);
      changed = true;
    } else if (play.phase === 'playing' && play.turn && now >= play.turn.endsAt) {
      const at = play.turn.endsAt;
      const hand = handOf(play, play.turn.hand)!;
      hand.done = true;
      play.log.push({ t: 'auto-stand', at, hand: hand.id });
      nextTurn(play, at, shoe, at + clock.turnMs);
      changed = true;
    } else {
      break;
    }
  }
  return changed;
}

/** The next moment the round moves on its own (a timer or the result), or null while it waits for someone. */
export function nextMark(play: Play): number | null {
  if (play.phase === 'insurance') return play.insuranceEndsAt;
  if (play.phase === 'playing') return play.turn?.endsAt ?? null;
  if (play.phase === 'dealer') return play.resultAt;
  return null;
}

// ---- payouts (stake included) ------------------------------------------------------------------------------------

/** A win pays 1:1, a blackjack 3:2 (rounded down to the Ember), a push gives the bet back. No cap. */
export function mainReturn(amount: number, result: HandResult | null): number {
  if (result === 'blackjack') return amount + Math.floor((amount * 3) / 2);
  if (result === 'win') return amount * 2;
  if (result === 'push') return amount;
  return 0;
}

/** Insurance pays 2:1 when the dealer has blackjack. */
export const insuranceReturn = (amount: number, dealer: readonly number[]) => (isBlackjack(dealer, false) ? amount * 3 : 0);

export type PairKind = 'perfect' | 'coloured' | 'mixed';
/** Perfect Pairs on the seat's first two cards: same rank in different colours 5:1, same colour 12:1, same suit 25:1. */
export const PAIR_PAYS: Record<PairKind, number> = { mixed: 5, coloured: 12, perfect: 25 };
export function pairKind(first: readonly number[]): PairKind | null {
  const [a, b] = first;
  if (a === undefined || b === undefined || rankOf(a) !== rankOf(b)) return null;
  if (suitOf(a) === suitOf(b)) return 'perfect';
  return isRed(a) === isRed(b) ? 'coloured' : 'mixed';
}

export type Plus3Kind = 'suited-trips' | 'straight-flush' | 'trips' | 'straight' | 'flush';
/** 21+3 on the seat's first two cards and the dealer's up card, as a three-card poker hand (A plays high or low). */
export const PLUS3_PAYS: Record<Plus3Kind, number> = { flush: 5, straight: 10, trips: 30, 'straight-flush': 40, 'suited-trips': 100 };
export function plus3Kind(first: readonly number[], up: number | undefined): Plus3Kind | null {
  if (first.length < 2 || up === undefined) return null;
  const cards = [first[0]!, first[1]!, up];
  const ranks = cards.map(rankOf);
  const flush = cards.every(card => suitOf(card) === suitOf(cards[0]!));
  const trips = ranks.every(rank => rank === ranks[0]);
  const run = (values: number[]) => {
    const sorted = [...values].sort((x, y) => x - y);
    return new Set(sorted).size === 3 && sorted[2]! - sorted[0]! === 2;
  };
  const straight = run(ranks) || run(ranks.map(rank => (rank === 0 ? 13 : rank)));
  if (trips && flush) return 'suited-trips';
  if (straight && flush) return 'straight-flush';
  if (trips) return 'trips';
  if (straight) return 'straight';
  if (flush) return 'flush';
  return null;
}

export const sideReturn = (amount: number, pays: number | null) => (pays === null ? 0 : amount * (pays + 1));
