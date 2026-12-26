import { SeedStream } from './shared/seedStream.js';

export const BACCARAT_ALGORITHM = 'hmac-sha256-baccarat-lightning-v1';
export type BaccaratSide = 'player' | 'banker' | 'tie' | 'playerPair' | 'bankerPair';
export type BaccaratStakes = Partial<Record<BaccaratSide, number>>;
export type Card = number;

export interface BaccaratScript {
  player: Card[];
  banker: Card[];
  lightning: { card: number; multiplier: number }[];
  winner: 'player' | 'banker' | 'tie';
}

/** Cards use rank * 4 + suit, matching the other card-game engines. */
export const rankOf = (card: Card) => Math.floor(card / 4);
const pointOf = (card: Card) => Math.min(rankOf(card) + 1, 10);
const handValue = (cards: Card[]) => cards.reduce((sum, card) => sum + pointOf(card), 0) % 10;
export const handTotal = handValue;
const draw = (stream: SeedStream) => stream.below('card', 52);

export function buildScript(seed: string, roundId: string): BaccaratScript {
  const stream = new SeedStream(seed, roundId);
  const player = [draw(stream), draw(stream)];
  const banker = [draw(stream), draw(stream)];
  const playerInitial = handValue(player);
  const bankerInitial = handValue(banker);
  let playerTotal = playerInitial;

  if (playerInitial < 8 && bankerInitial < 8) {
    if (playerInitial <= 5) {
      const third = draw(stream);
      player.push(third);
      const rank = rankOf(third);
      const bankerDraws = bankerInitial <= 2
        || (bankerInitial === 3 && rank !== 8)
        || (bankerInitial === 4 && rank >= 2 && rank <= 7)
        || (bankerInitial === 5 && rank >= 4 && rank <= 7)
        || (bankerInitial === 6 && (rank === 6 || rank === 7));
      if (bankerDraws) banker.push(draw(stream));
    } else if (bankerInitial <= 5) {
      banker.push(draw(stream));
    }
    playerTotal = handValue(player);
  }

  const bankerTotal = handValue(banker);
  const winner = playerTotal === bankerTotal ? 'tie' : playerTotal > bankerTotal ? 'player' : 'banker';
  const lightning: BaccaratScript['lightning'] = [];
  const pickedRanks: number[] = [];
  const multipliers = [2, 3, 5, 8, 10, 25, 50, 100];
  const count = 2 + stream.below('lightning-count', 4);
  for (let index = 0; index < count; index += 1) {
    let card = stream.below('lightning-rank', 13);
    while (pickedRanks.includes(card)) card = stream.below('lightning-rank', 13);
    pickedRanks.push(card);
    lightning.push({ card, multiplier: multipliers[stream.below('lightning-multiplier', multipliers.length)]! });
  }
  return { player, banker, lightning, winner };
}

export function payoutFor(stakes: BaccaratStakes, script: BaccaratScript): number {
  const winningCards = script.winner === 'player' ? script.player : script.winner === 'banker' ? script.banker : [...script.player, ...script.banker];
  const multiplier = script.lightning.find(lightning => winningCards.some(card => rankOf(card) === lightning.card))?.multiplier ?? 1;
  let payout = 0;
  if (script.winner === 'player') payout += (stakes.player ?? 0) * 2 * multiplier;
  if (script.winner === 'banker') payout += Math.floor((stakes.banker ?? 0) * 1.95) * multiplier;
  if (script.winner === 'tie') payout += (stakes.tie ?? 0) * 9 * multiplier;
  if (rankOf(script.player[0]!) === rankOf(script.player[1]!)) payout += (stakes.playerPair ?? 0) * 12;
  if (rankOf(script.banker[0]!) === rankOf(script.banker[1]!)) payout += (stakes.bankerPair ?? 0) * 12;
  return payout;
}

export const stakeTotal = (stakes: BaccaratStakes) =>
  (stakes.player ?? 0) + (stakes.banker ?? 0) + (stakes.tie ?? 0) + (stakes.playerPair ?? 0) + (stakes.bankerPair ?? 0);

export const TIMING = { lockDelay: 500, reveal: 2500, show: 5000 } as const;
export function timeline(lockAt: number) {
  const revealAt = lockAt + TIMING.lockDelay;
  const resultAt = revealAt + TIMING.reveal;
  return { revealAt, resultAt, endsAt: resultAt + TIMING.show };
}
