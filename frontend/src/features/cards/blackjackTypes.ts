/**
 * Ember Blackjack (plan/EMBER_BLACKJACK.md): the shapes of backend/src/services/blackjack.service.ts. Players show by
 * an opaque key that is stable at one table; `players[key]` is their profile for friends (and the viewer), null for
 * everyone else.
 */
export type BlackjackPhase = 'betting' | 'insurance' | 'playing' | 'dealer' | 'settled';
export type HandResult = 'blackjack' | 'win' | 'push' | 'lose' | 'bust';
export type BlackjackAction = 'hit' | 'stand' | 'double' | 'split' | 'insurance' | 'no-insurance';
export type SideKind = 'main' | 'pairs' | 'plus3';
export type PairKind = 'perfect' | 'coloured' | 'mixed';
export type Plus3Kind = 'suited-trips' | 'straight-flush' | 'trips' | 'straight' | 'flush';

export interface BlackjackProfile { id: string; displayName: string; avatarUrl: string | null }

export interface StakeSet { main: number; pairs: number; plus3: number }
export interface SeatPot extends StakeSet { player: string | null }

export interface BlackjackHand {
  id: number;
  seat: number;
  player: string;
  cards: number[];
  total: number;
  soft: boolean;
  base: number;
  stake: number;
  doubled: boolean;
  splitFrom: number | null;
  fromSplit: boolean;
  done: boolean;
  insurance: 'taken' | 'declined' | null;
  blackjack: boolean;
  /** With the dealer's cards (from `dealerAt`); shown from `resultAt`. */
  result: HandResult | null;
  /** The box's first two cards as side-bet hands (with the dealer's up card for 21+3). */
  side: { pairs: PairKind | null; plus3: Plus3Kind | null } | null;
  insuranceCost: number;
  /** The viewer's own hands only: what the rules allow now. */
  actions: BlackjackAction[];
}

export interface BlackjackRound {
  id: string;
  tableId: string;
  phase: BlackjackPhase;
  revision: number;
  serverNow: string;
  openAt: string;
  bettingEndsAt: string | null;
  dealtAt: string | null;
  decideAt: string | null;
  insuranceEndsAt: string | null;
  turn: { hand: number; endsAt: string } | null;
  dealerAt: string | null;
  resultAt: string | null;
  endsAt: string | null;
  settledAt: string | null;
  peeked: boolean;
  pot: Record<string, SeatPot>;
  hands: BlackjackHand[];
  /** Players who pressed "Chia luôn". */
  ready: string[];
  /** The hole card is null until the dealer plays. */
  dealer: { cards: (number | null)[]; total: number | null; soft: boolean; blackjack: boolean | null };
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null; testShoe: boolean; dealt: number[] | null };
}

export interface BlackjackBet {
  id: string;
  roundId: string;
  seat: number;
  hand: number | null;
  kind: SideKind | 'double' | 'split' | 'insurance';
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface BlackjackSeat {
  index: number;
  player: string | null;
  me: boolean;
  /** Empty, but someone who left still has bets on it this round. */
  held: boolean;
}

export interface BlackjackTableView {
  id: string;
  number: number;
  status: 'open' | 'closed';
  size: number;
  seatsPerPlayer: number;
  mySeats: number[];
  seats: BlackjackSeat[];
}

export interface BlackjackTiming { dealCard: number; dealPad: number; holeFlip: number; dealerCard: number; resultPad: number }

export interface BlackjackConfig {
  chips: number[];
  minBet: number;
  bettingMs: number;
  insuranceMs: number;
  turnMs: number;
  showMs: number;
  seats: number;
  seatsPerPlayer: number;
  awayMs: number;
  missedRounds: number;
  timing: BlackjackTiming;
  pays: { pairs: Record<PairKind, number>; plus3: Record<Plus3Kind, number> };
}

/** Box index (as a string) → stakes. */
export type SeatStakes = Record<string, StakeSet>;

export interface BlackjackState {
  /** The viewer's key (their hands and boxes carry it). */
  me: string;
  table: BlackjackTableView;
  round: BlackjackRound;
  last: BlackjackRound | null;
  bets: BlackjackBet[];
  lastBets: BlackjackBet[];
  /** The player's last finished round, box by box in order (for "Đặt lại"). */
  lastStakes: StakeSet[] | null;
  players: Record<string, BlackjackProfile | null>;
  ember: number;
  revision: number;
  config: BlackjackConfig;
  version: string;
  serverNow: string;
}

export interface BlackjackHistoryRow {
  id: string;
  settledAt: string | null;
  dealer: BlackjackRound['dealer'];
  hands: BlackjackHand[];
  staked: number;
  paid: number;
  net: number;
  settled: boolean;
}
