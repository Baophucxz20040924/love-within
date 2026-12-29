import type { DerbyBet, DerbyResult, DerbyRound, DerbySide, DerbyStakes, DerbyState } from './derbyTypes';

/** Derby Lửa on the client: labels, the reveal timeline, money sums and the browser-side check of a deal. */
export const RANK_LABELS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export const SIDES: readonly DerbySide[] = ['home', 'draw', 'away'];
export const ZERO_STAKES: DerbyStakes = { home: 0, draw: 0, away: 0 };

/** The two teams on the table, from Ember Duel's factions. */
export const TEAMS = {
  home: { label: 'Nhà', team: 'Lò Rèn', icon: '/card-art/anvil.svg' },
  away: { label: 'Khách', team: 'Bến Cảng', icon: '/card-art/anchor.svg' },
} as const;
export const SIDE_LABEL: Record<DerbySide, string> = { home: 'Nhà', draw: 'Hòa', away: 'Khách' };
export const WINNER_LABEL: Record<DerbySide, string> = { home: 'Nhà thắng', draw: 'Hòa', away: 'Khách thắng' };

/** The reveal, measured from the moment the cards are out: Nhà turns, a breath, Khách turns, then the result. */
export const FLIP_HOME_MS = 250;
export const FLIP_AWAY_MS = 1_650;
export const RESULT_MS = 2_650;
/** A result that reaches the page later than this (a late visit) is shown at once instead of being played. */
const MAX_PLAY_LAG_MS = 1_200;

export type DerbySnapshot = DerbyState & { clockOffset: number };
export type DerbyStage = 'betting' | 'locked' | 'dealing' | 'result' | 'next';

export interface DerbyFrame {
  stage: DerbyStage;
  /** Betting only. */
  msToLock: number;
  /** Share of the betting time still left, 1 → 0. */
  left: number;
  homeShown: boolean;
  awayShown: boolean;
  resultShown: boolean;
}

/**
 * Where the round stands at `clientNow`. `seenAt` is when this page first had the round's result (browser clock);
 * the flips play from the reveal (or from then, if the answer came a little late), and a late visitor sees it all.
 */
export function derbyFrame(round: DerbyRound, clockOffset: number, seenAt: number | null, clientNow = Date.now()): DerbyFrame {
  const now = clientNow + clockOffset;
  const lockAt = Date.parse(round.lockAt);
  const revealAt = Date.parse(round.revealAt);
  const endsAt = Date.parse(round.endsAt);
  const hidden = { homeShown: false, awayShown: false, resultShown: false };
  if (now < lockAt) {
    const total = Math.max(1, lockAt - Date.parse(round.openAt));
    return { stage: 'betting', msToLock: lockAt - now, left: Math.min(1, (lockAt - now) / total), ...hidden };
  }
  if (now < revealAt || !round.result || seenAt === null) return { stage: now >= endsAt && round.result ? 'next' : 'locked', msToLock: 0, left: 0, ...hidden };
  const lag = seenAt + clockOffset - revealAt;
  const t = lag > MAX_PLAY_LAG_MS ? Number.POSITIVE_INFINITY : now - revealAt - Math.max(0, lag);
  const shown = { homeShown: t >= FLIP_HOME_MS, awayShown: t >= FLIP_AWAY_MS, resultShown: t >= RESULT_MS };
  return { stage: now >= endsAt ? 'next' : shown.resultShown ? 'result' : 'dealing', msToLock: 0, left: 0, ...shown };
}

export function addStakes(a: DerbyStakes, b: Partial<DerbyStakes>): DerbyStakes {
  return { home: a.home + (b.home ?? 0), draw: a.draw + (b.draw ?? 0), away: a.away + (b.away ?? 0) };
}
export const total = (stakes: DerbyStakes) => stakes.home + stakes.draw + stakes.away;

/** What the player has on each side in this round (slips not refused). */
export function placedStakes(bets: readonly DerbyBet[]): DerbyStakes {
  return bets.filter(bet => bet.status !== 'cancelled').reduce((sum, bet) => addStakes(sum, bet.stakes), ZERO_STAKES);
}

/** Same rules as payoutFor() on the server: winning side ×2, Hòa ×12, half back on Nhà/Khách on a Hòa. */
export function payoutFor(stakes: DerbyStakes, winner: DerbySide, returns = { side: 2, draw: 12 }): number {
  if (winner === 'draw') return stakes.draw * returns.draw + Math.floor(stakes.home / 2) + Math.floor(stakes.away / 2);
  return stakes[winner] * returns.side;
}

/** Built once: `toLocaleString` builds a new formatter on every call, which shows up when a table re-renders often. */
const EMBER_FORMAT = new Intl.NumberFormat('vi-VN');
export const formatEmber = (value: number) => EMBER_FORMAT.format(value);
export const chipLabel = (value: number) => (value >= 1000 && value % 1000 === 0 ? `${value / 1000}K` : String(value));
export const signedEmber = (value: number) => `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatEmber(Math.abs(value))}`;

const UNITS = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const;
function shortForm(decimals: number): (value: number) => string {
  const format = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: decimals });
  return value => {
    const unit = UNITS.find(([size]) => value >= size);
    return unit ? `${format.format(value / unit[0])}${unit[1]}` : String(value);
  };
}
/** Ember in a small space (a held stack, a caption): 950, 1,5K, 25K, 1,2M, 46,5B. */
export const shortEmber = shortForm(1);
const toThousandths = shortForm(3);
/** A stake where every digit may not fit: whole below a million, then 1,625M or 46,487B, so one more small chip still shows. */
export const stakeLabel = (value: number) => (value < 1_000_000 ? formatEmber(value) : toThousandths(value));

/** Longest run of the same winner in a road (oldest first), and its side. */
export function longestStreak(results: readonly DerbyResult[]): { side: DerbySide; length: number } | null {
  let best: { side: DerbySide; length: number } | null = null;
  let run = 0;
  for (let i = 0; i < results.length; i++) {
    run = i > 0 && results[i].winner === results[i - 1].winner ? run + 1 : 1;
    if (!best || run > best.length) best = { side: results[i].winner, length: run };
  }
  return best;
}

// ---- fairness: recompute a deal in the browser ------------------------------------------------------------------

const LIMIT = Math.floor(2 ** 32 / 13) * 13;
const encoder = new TextEncoder();
const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

/**
 * The server's recipe (backend/src/services/derby/logic.ts): HMAC-SHA256 keyed by the server seed over
 * "roundId:side:attempt", first 32 bits, values from the last whole 13 up drawn again, the rest modulo 13.
 * Null when the browser has no Web Crypto (an insecure origin).
 */
export async function verifyDeal(serverSeed: string, roundId: string, seedCommit: string): Promise<{ commitOk: boolean; home: number; away: number } | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const key = await subtle.importKey('raw', encoder.encode(serverSeed), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const draw = async (side: 'home' | 'away') => {
    for (let attempt = 0; attempt < 64; attempt++) {
      const mac = await subtle.sign('HMAC', key, encoder.encode(`${roundId}:${side}:${attempt}`));
      const value = new DataView(mac).getUint32(0);
      if (value < LIMIT) return value % 13;
    }
    return -1;
  };
  const commit = hex(await subtle.digest('SHA-256', encoder.encode(serverSeed)));
  return { commitOk: commit === seedCommit.toLowerCase(), home: await draw('home'), away: await draw('away') };
}
