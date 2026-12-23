/** Funky Ember (plan/EMBER_FUNKY.md): the shapes of backend/src/services/funky.service.ts. */
export type FunkyLetter = 'F' | 'U' | 'N' | 'K' | 'B' | 'E' | 'A' | 'T' | 'G' | 'L' | 'O' | 'W';
export type FunkyBonus = 'bar' | 'disco' | 'ladder' | 'vip';
export type FunkySpot = '1' | FunkyLetter | FunkyBonus;
export type FunkyStakes = Partial<Record<FunkySpot, number>>;
export type FunkyPhase = 'betting' | 'locked' | 'lights' | 'spinning' | 'bonus' | 'result';

export interface Light { segment: number; multiplier: number }
export interface BarScript { glasses: number[]; extra: { glass: number; factor: number } | null; values: number[] }
export type Ball = { color: number; step: 1 | 2 } | 'black';
export interface LadderScript { balls: Ball[]; rungs: number[]; results: number[] }
export type Square = number | 'double' | null;
export interface DiscoStep { arrow: number; to: number | null }
export interface DiscoScript { width: number; height: number; squares: Square[]; start: number; steps: DiscoStep[]; sum: number; doubles: number; total: number }

export interface FunkyRound {
  id: string;
  phase: FunkyPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  spinAt: string;
  stopAt: string | null;
  bonusAt: string | null;
  pickEndsAt: string | null;
  resultAt: string | null;
  endsAt: string | null;
  lights: Light[] | null;
  spin: { segment: number; offset: number; outcome: FunkySpot } | null;
  bonus: { bar?: BarScript | null; ladder?: LadderScript | null; disco?: DiscoScript | null } | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface FunkyBet {
  id: string;
  roundId: string;
  stakes: FunkyStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface FunkyWinner { me: boolean; player: { id: string; displayName: string; avatarUrl: string | null } | null; net: number }

export interface FunkyTiming {
  revealDelay: number; lights: number; spin: number; numberResult: number; bonusIntro: number; barReveal: number;
  ladderIntro: number; ladderBall: number; ladderOutro: number; discoIntro: number; discoStep: number; show: number;
}

export interface FloorShape { width: number; height: number; rows: number[] }

export interface FunkyConfig {
  chips: number[];
  minBet: number;
  bettingMs: number;
  pickMs: number;
  timing: FunkyTiming;
  layout: {
    wheel: FunkySpot[]; letters: FunkyLetter[]; letterPays: number; lightMultipliers: number[]; colors: string[]; rungs: number[];
    blacksToEnd: number; maxBalls: number; arrows: string[]; maxSteps: number; doubleSquares: number; discoFloor: FloorShape; vipFloor: FloorShape;
  };
}

export interface FunkyState {
  round: FunkyRound;
  bets: FunkyBet[];
  picks: { glass: number | null; ladder: number | null };
  lastStakes: FunkyStakes | null;
  crowd: { players: number; winners: FunkyWinner[] };
  ember: number;
  revision: number;
  config: FunkyConfig;
}

export interface FunkyRoadRow { id: string; outcome: FunkySpot; light: number; best: number; resultAt: string }
export interface FunkyMine { roundId: string; stakes: FunkyStakes; amount: number; payout: number; settled: boolean; at: string; outcome: FunkySpot | null }
export interface FunkyHistory { rounds: FunkyRoadRow[]; mine: FunkyMine[] }
