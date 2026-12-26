export type BaccaratSpot = 'player' | 'banker' | 'tie' | 'playerPair' | 'bankerPair';
export type BaccaratStakes = Partial<Record<BaccaratSpot, number>>;
export type BaccaratPhase = 'betting' | 'locked' | 'dealing' | 'result';
export interface BaccaratRound { id:string; phase:BaccaratPhase; serverNow:string; openAt:string; lockAt:string; revealAt:string; resultAt:string; endsAt:string; player:number[]|null; banker:number[]|null; winner:'player'|'banker'|'tie'|null; lightning:{card:number; multiplier:number}[]|null; fairness:{algorithm:string; seedCommit:string; serverSeed:string|null}; }
export interface BaccaratBet { id:string; roundId:string; stakes:BaccaratStakes; amount:number; payout:number; status:string; }
export interface BaccaratState { round:BaccaratRound; bets:BaccaratBet[]; lastStakes:BaccaratStakes|null; balance:number; revision:number; config:{chips:number[]; minBet:number; bettingMs:number}; }
export interface BaccaratHistory { rounds:BaccaratRound[]; mine:{roundId:string; stakes:BaccaratStakes; payout:number; result:BaccaratRound['winner']}[]; }
