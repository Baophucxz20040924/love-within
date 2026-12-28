/** Câu Cá Băng (plan/EMBER_ICEFISH.md): the shapes of backend/src/services/icefish.service.ts. */
export type IcefishLeaf = 'leaf1' | 'leaf2';
export type IcefishFish = 'blue' | 'orange' | 'red';
export type IcefishSpot = IcefishLeaf | IcefishFish;
export type IcefishStakes = Partial<Record<IcefishSpot, number>>;
export type IcefishPhase = 'betting' | 'locked' | 'boosts' | 'spinning' | 'fishing' | 'result';

export interface LeafBoost { segment: number; multiplier: number }
export interface FishBoost { fish: IcefishFish; multiplier: number }
export interface FishingScript { fish: IcefishFish; boost: number; school: number[]; caught: number; value: number; multiplier: number; reach: number }

export interface IcefishRound {
  id: string;
  phase: IcefishPhase;
  serverNow: string;
  openAt: string;
  lockAt: string;
  revealAt: string;
  spinAt: string;
  stopAt: string | null;
  bonusAt: string | null;
  resultAt: string | null;
  endsAt: string | null;
  boosts: { leaf: LeafBoost; fish: FishBoost | null } | null;
  spin: { segment: number; offset: number; outcome: IcefishSpot } | null;
  fishing: FishingScript | null;
  fairness: { algorithm: string; seedCommit: string; serverSeed: string | null };
}

export interface IcefishBet {
  id: string;
  roundId: string;
  stakes: IcefishStakes;
  amount: number;
  status: 'pending' | 'open' | 'settled' | 'cancelled';
  payout: number;
  createdAt: string;
  settledAt: string | null;
}

export interface IcefishWinner { me: boolean; player: { id: string; displayName: string; avatarUrl: string | null } | null; net: number }

export interface IcefishTiming {
  revealDelay: number; boosts: number; spin: number; leafResult: number; bonusIntro: number; lake: number; bite: number;
  reelFirst: number; helperArrive: number; helperReel: number; catch: number; show: number; bonusShow: number;
}

export interface IcefishConfig {
  chips: number[];
  minBet: number;
  bettingMs: number;
  timing: IcefishTiming;
  layout: {
    wheel: IcefishSpot[]; leafPays: number; leafBoosts: number[]; fishBoosts: number[]; fish: IcefishFish[];
    ladders: Record<IcefishFish, number[]>; ranges: Record<IcefishFish, [number, number]>; schoolSize: number; helperCuts: number[];
  };
}

export interface IcefishState {
  round: IcefishRound;
  bets: IcefishBet[];
  lastStakes: IcefishStakes | null;
  crowd: { players: number; winners: IcefishWinner[] };
  ember: number;
  revision: number;
  config: IcefishConfig;
}

export interface IcefishRoadRow { id: string; outcome: IcefishSpot; boost: number; multiple: number; resultAt: string }
export interface IcefishMine { roundId: string; stakes: IcefishStakes; amount: number; payout: number; settled: boolean; at: string; outcome: IcefishSpot | null }
export interface IcefishHistory { rounds: IcefishRoadRow[]; mine: IcefishMine[] }
