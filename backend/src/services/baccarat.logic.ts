import { SeedStream } from './shared/seedStream.js';

export const LEGACY_BACCARAT_ALGORITHM = 'hmac-sha256-baccarat-lightning-v1';
export const BACCARAT_ALGORITHM_V2 = 'hmac-sha256-baccarat-lightning-v2';
export const BACCARAT_ALGORITHM = 'hmac-sha256-baccarat-lightning-v3';
const LEGACY_LIGHTNING_MULTIPLIERS = [2, 3, 5, 8, 10, 25, 50, 100] as const;
/** Evolution's Lightning Baccarat multiplier ladder for new v3 rounds. */
export const LIGHTNING_MULTIPLIERS = [2, 3, 4, 5, 8] as const;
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

export function buildScript(seed: string, roundId: string, algorithm = BACCARAT_ALGORITHM): BaccaratScript {
  const stream = new SeedStream(seed, roundId);
  const [first, second, third, fourth] = [draw(stream), draw(stream), draw(stream), draw(stream)] as const;
  const interleaved = algorithm === BACCARAT_ALGORITHM;
  const player = [first, interleaved ? third : second];
  const banker = [interleaved ? second : third, fourth];
  const playerInitial = handValue(player);
  const bankerInitial = handValue(banker);
  let playerTotal = playerInitial;

  if (playerInitial < 8 && bankerInitial < 8) {
    if (playerInitial <= 5) {
      const third = draw(stream);
      player.push(third);
      const thirdPoints = algorithm === LEGACY_BACCARAT_ALGORITHM ? rankOf(third) : pointOf(third) % 10;
      if (bankerDrawsOnThird(bankerInitial, thirdPoints)) banker.push(draw(stream));
    } else if (bankerInitial <= 5) {
      banker.push(draw(stream));
    }
    playerTotal = handValue(player);
  }

  const bankerTotal = handValue(banker);
  const winner = playerTotal === bankerTotal ? 'tie' : playerTotal > bankerTotal ? 'player' : 'banker';
  const lightning: BaccaratScript['lightning'] = [];
  const pickedRanks: number[] = [];
  const multipliers = algorithm === BACCARAT_ALGORITHM ? LIGHTNING_MULTIPLIERS : LEGACY_LIGHTNING_MULTIPLIERS;
  const count = algorithm === BACCARAT_ALGORITHM ? 1 + stream.below('lightning-count', 5) : 2 + stream.below('lightning-count', 4);
  for (let index = 0; index < count; index += 1) {
    let card = stream.below('lightning-rank', 13);
    while (pickedRanks.includes(card)) card = stream.below('lightning-rank', 13);
    pickedRanks.push(card);
    lightning.push({ card, multiplier: multipliers[stream.below('lightning-multiplier', multipliers.length)]! });
  }
  return { player, banker, lightning, winner };
}

function bankerDrawsOnThird(bankerTotal: number, thirdPoints: number): boolean {
  return bankerTotal <= 2
    || (bankerTotal === 3 && thirdPoints !== 8)
    || (bankerTotal === 4 && thirdPoints >= 2 && thirdPoints <= 7)
    || (bankerTotal === 5 && thirdPoints >= 4 && thirdPoints <= 7)
    || (bankerTotal === 6 && (thirdPoints === 6 || thirdPoints === 7));
}

export function payoutFor(stakes: BaccaratStakes, script: BaccaratScript, algorithm = BACCARAT_ALGORITHM): number {
  const winningCards = script.winner === 'player' ? script.player : script.winner === 'banker' ? script.banker : [...script.player, ...script.banker];
  const multiplier = script.lightning.find(lightning => winningCards.some(card => rankOf(card) === lightning.card))?.multiplier ?? 1;
  let payout = 0;
  if (script.winner === 'player') payout += (stakes.player ?? 0) * 2 * multiplier;
  if (script.winner === 'banker') payout += Math.floor((stakes.banker ?? 0) * 1.95) * multiplier;
  if (script.winner === 'tie') {
    payout += (stakes.tie ?? 0) * 9 * multiplier;
    if (algorithm !== LEGACY_BACCARAT_ALGORITHM) payout += (stakes.player ?? 0) + (stakes.banker ?? 0);
  }
  if (rankOf(script.player[0]!) === rankOf(script.player[1]!)) payout += (stakes.playerPair ?? 0) * 12;
  if (rankOf(script.banker[0]!) === rankOf(script.banker[1]!)) payout += (stakes.bankerPair ?? 0) * 12;
  return payout;
}

export const stakeTotal = (stakes: BaccaratStakes) =>
  (stakes.player ?? 0) + (stakes.banker ?? 0) + (stakes.tie ?? 0) + (stakes.playerPair ?? 0) + (stakes.bankerPair ?? 0);

export const TIMING = {
  lockDelay: 500,
  lightning: 1_200,
  cardBeat: 1_200,
  thirdCardPause: 1_800,
  resultPause: 1_200,
  show: 5_000,
} as const;

export function dealMarks(revealAt: number) {
  const first = revealAt + TIMING.lightning;
  const fourth = first + 3 * TIMING.cardBeat;
  const fifth = fourth + TIMING.thirdCardPause;
  return [first, first + TIMING.cardBeat, first + 2 * TIMING.cardBeat, fourth, fifth, fifth + TIMING.cardBeat] as const;
}

export function revealedHands(script: BaccaratScript, cardsShown: number) {
  const playerThird = script.player.length > 2 && cardsShown >= 5;
  const bankerThird = script.banker.length > 2 && cardsShown >= (script.player.length > 2 ? 6 : 5);
  return {
    player: script.player.slice(0, playerThird ? 3 : Math.min(2, Math.ceil(cardsShown / 2))),
    banker: script.banker.slice(0, bankerThird ? 3 : Math.min(2, Math.floor(cardsShown / 2))),
  };
}

export function timeline(lockAt: number) {
  const revealAt = lockAt + TIMING.lockDelay;
  // Timing is the same on every round. Empty third-card beats reveal no information before they arrive.
  const resultAt = dealMarks(revealAt)[5] + TIMING.resultPause;
  return { revealAt, resultAt, endsAt: resultAt + TIMING.show };
}
