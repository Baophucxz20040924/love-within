import { DEFAULT_PRICE_OPTIONS, multipliersFromProbabilities, type PriceOptions } from './pricing.js';
import { handicapProbability, mapProbabilityFor, modelLines, overProbability } from './seriesModel.js';

export const POLYMARKET_GAMMA_URL = 'https://gamma-api.polymarket.com';
/** `series` of the `val` entry in GET /sports. */
export const VALORANT_SERIES_ID = 10369;

export type EsportMatchState = 'pre' | 'started' | 'live' | 'ended';
export type EsportMarketType = 'winner' | 'total_maps' | 'map_handicap' | 'map_winner' | 'map_rounds';

export interface EsportOdd {
  /** Stable pick key stored on tickets: home, away, big(2.5), small(2.5), hcp_home(-1.5), hcp_away(1.5), map2_home. */
  key: string;
  label: string;
  multiplier: number;
  /** Mid probability, normalised across the market, before the margin. */
  probability: number;
}

export interface EsportMarket {
  type: EsportMarketType;
  line: number | null;
  /** Map number for a map winner market, null otherwise. */
  map: number | null;
  providerMarketId: string;
  spread: number;
  odds: EsportOdd[];
  /** True when priced from the series winner by the independent-maps model, because Polymarket had no usable book. */
  derived?: boolean;
}

export interface EsportExcludedMarket {
  type: EsportMarketType;
  question: string;
  reason: 'not_accepting' | 'no_book' | 'wide_spread' | 'unknown_team' | 'unpriced';
}

/** A market Polymarket has resolved: closed, with one outcome priced at 1 and the other at 0. */
export interface EsportSettledMarket {
  type: EsportMarketType;
  line: number | null;
  map: number | null;
  providerMarketId: string;
  /** The pick key Polymarket paid out, in the same format as the priced odds. */
  winnerKey: string;
}

export interface EsportIncomingMatch {
  providerEventId: string;
  slug: string;
  homeTeam: string;
  awayTeam: string;
  /** Short label for a team badge, used when the logo is missing. */
  homeTag: string;
  awayTag: string;
  homeLogo: string;
  awayLogo: string;
  kickoff: Date;
  bestOf: number | null;
  /** The competition, e.g. "VCT". Empty for old events that carry no metadata. */
  league: string;
  /** The season or region inside the competition, e.g. "Americas Kickoff: Last Chance Qualifier". */
  series: string;
  /** The round inside the series, e.g. "Group Stage". */
  stage: string;
  state: EsportMatchState;
  /** Series score in maps, only present once the match has started. */
  mapScoreHome: number | null;
  mapScoreAway: number | null;
  markets: EsportMarket[];
  excluded: EsportExcludedMarket[];
  /** Markets Polymarket has already resolved. Used to confirm the map score before tickets are settled. */
  settled: EsportSettledMarket[];
  /** Map numbers that have a "Map N Winner" market on Polymarket, priced or not. Their results are awaited before settling. */
  mapMarkets: number[];
  /** Map numbers that have a "Map N Total Rounds" market on Polymarket, priced or not. Awaited the same way. */
  roundMarkets: number[];
}

export interface MarketQualityOptions {
  /** Widest accepted ask minus bid on the first outcome. Polymarket itself shows the midpoint up to 0.10. */
  maxSpread: number;
  /**
   * Books wider than `maxSpread` but at most this wide are still offered, each side priced from its own edge of the
   * book (the first outcome from the ask, the second from 1 − bid) so no price beats what Polymarket itself charges.
   * 0 turns it off.
   */
  wideSpread?: number;
  price: PriceOptions;
  /**
   * Pricing for total maps and map handicap derived from the series winner before the start, when Polymarket has no
   * usable book for them. Left out, nothing is derived.
   */
  model?: PriceOptions;
}

export const DEFAULT_QUALITY: MarketQualityOptions = { maxSpread: 0.1, price: DEFAULT_PRICE_OPTIONS };

const SUPPORTED: Record<string, EsportMarketType> = { moneyline: 'winner', totals: 'total_maps', map_handicap: 'map_handicap', child_moneyline: 'map_winner' };

/** "round_over_under_game_2" is the total rounds of map 2. */
function marketType(raw: any): EsportMarketType | undefined {
  const name = String(raw?.sportsMarketType ?? '');
  return SUPPORTED[name] ?? (/^round_over_under_game_\d+$/.test(name) ? 'map_rounds' : undefined);
}

/** "Map 2 Winner" in the group title or the question, or the game number of a per-map round market. */
function mapNumber(raw: any): number | null {
  const found = /Map (\d+) (?:Winner|Total Rounds)/i.exec(`${raw?.groupItemTitle ?? ''} ${raw?.question ?? ''}`)
    ?? /_game_(\d+)$/.exec(String(raw?.sportsMarketType ?? ''));
  const value = Number(found?.[1]);
  return Number.isInteger(value) && value >= 1 && value <= 7 ? value : null;
}

function parseJsonArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Same line formatting as the football keys, so `hcp_home(-1.5)` reads the same everywhere. */
export function lineKey(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

/** Mid price of the first outcome from the book, falling back to the quoted price. The second outcome is its complement. */
function firstOutcomeMid(market: any): number | null {
  const bid = Number(market?.bestBid);
  const ask = Number(market?.bestAsk);
  if (market?.bestBid != null && market?.bestAsk != null && Number.isFinite(bid) && Number.isFinite(ask) && bid > 0 && ask >= bid) return (bid + ask) / 2;
  const quoted = Number(parseJsonArray(market?.outcomePrices)?.[0]);
  return Number.isFinite(quoted) ? quoted : null;
}

function bookSpread(market: any): number | null {
  if (market?.bestBid == null || market?.bestAsk == null) return null;
  const spread = Number(market.bestAsk) - Number(market.bestBid);
  return Number.isFinite(spread) && spread >= 0 ? spread : null;
}

type MarketPick = { key: string; label: string };

/**
 * The two picks of a market and its line, mapped to home/away by team name. Outcome order is not stable
 * across market types (a handicap lists the handicapped team first), so position is never used.
 * Returns the exclusion reason when the outcomes cannot be read.
 */
function marketPicks(raw: any, type: EsportMarketType, home: string, away: string): { line: number | null; picks: MarketPick[] } | { excluded: EsportExcludedMarket['reason'] } {
  const labels = parseJsonArray(raw?.outcomes)?.map(String) ?? [];
  if (type === 'total_maps' || type === 'map_rounds') {
    const line = Number(raw?.line);
    if (labels.length !== 2 || !Number.isFinite(line)) return { excluded: 'unpriced' };
    if (!sameName(labels[0]!, 'over') || !sameName(labels[1]!, 'under')) return { excluded: 'unpriced' };
    // Total rounds of one map: map2_big(21.5) / map2_small(21.5).
    const map = type === 'map_rounds' ? mapNumber(raw) : null;
    if (type === 'map_rounds' && map === null) return { excluded: 'unpriced' };
    const prefix = map === null ? '' : `map${map}_`;
    return { line, picks: [{ key: `${prefix}big(${lineKey(line)})`, label: labels[0]! }, { key: `${prefix}small(${lineKey(line)})`, label: labels[1]! }] };
  }
  const sides = labels.map(label => (sameName(label, home) ? 'home' : sameName(label, away) ? 'away' : null));
  if (labels.length !== 2 || sides[0] === null || sides[1] === null || sides[0] === sides[1]) return { excluded: 'unknown_team' };
  if (type === 'winner') return { line: null, picks: labels.map((label, i) => ({ key: sides[i]!, label })) };
  if (type === 'map_winner') {
    const map = mapNumber(raw);
    if (map === null) return { excluded: 'unpriced' };
    return { line: null, picks: labels.map((label, i) => ({ key: `map${map}_${sides[i]}`, label })) };
  }
  const line = Number(raw?.line);
  if (!Number.isFinite(line)) return { excluded: 'unpriced' };
  // `line` belongs to the first outcome, the other side gets the opposite handicap.
  return { line, picks: labels.map((label, i) => ({ key: `hcp_${sides[i]}(${lineKey(i === 0 ? line : -line)})`, label })) };
}

function buildMarket(
  raw: any, type: EsportMarketType, home: string, away: string, quality: MarketQualityOptions,
): { market: EsportMarket } | { excluded: EsportExcludedMarket['reason'] } {
  if (raw?.acceptingOrders !== true || raw?.closed === true || raw?.active === false) return { excluded: 'not_accepting' };
  const spread = bookSpread(raw);
  if (spread === null) return { excluded: 'no_book' };
  // The epsilon keeps a 0.74/0.84 book (0.0999999…) and a 0.70/0.80 one on the same side of the line.
  const wide = spread > quality.maxSpread + 1e-9;
  if (wide && !(quality.wideSpread && spread <= quality.wideSpread + 1e-9)) return { excluded: 'wide_spread' };

  const read = marketPicks(raw, type, home, away);
  if ('excluded' in read) return read;
  const mid = firstOutcomeMid(raw);
  if (mid === null) return { excluded: 'no_book' };
  const probabilities = [mid, 1 - mid];
  let multipliers = multipliersFromProbabilities(probabilities, quality.price);
  if (multipliers && wide) {
    // A wide book says little about the true price: never pay more than buying that side on Polymarket would.
    const bid = Number(raw.bestBid);
    const ask = Number(raw.bestAsk);
    if (!(bid > 0 && ask < 1)) return { excluded: 'no_book' };
    const edges = [ask, 1 - bid].map(p => Math.floor(100 / p + 1e-9) / 100);
    multipliers = multipliers.map((value, i) => Math.min(value, edges[i]!));
    if (multipliers.some(value => value < quality.price.minMultiplier)) return { excluded: 'unpriced' };
  }
  if (!multipliers) return { excluded: 'unpriced' };
  return {
    market: {
      type, line: read.line, map: type === 'map_winner' || type === 'map_rounds' ? mapNumber(raw) : null, providerMarketId: String(raw?.id ?? ''), spread,
      odds: read.picks.map((pick, i) => ({ ...pick, multiplier: multipliers[i]!, probability: probabilities[i]! })),
    },
  };
}

/**
 * A resolved market: Polymarket closes it and prices the paid outcome at exactly 1 and the other at 0.
 * A closed market with any other prices (a 50/50 void, or not resolved yet) is not a result.
 */
function settledMarket(raw: any, type: EsportMarketType, home: string, away: string): EsportSettledMarket | null {
  if (raw?.closed !== true) return null;
  const prices = parseJsonArray(raw?.outcomePrices)?.map(Number) ?? [];
  if (prices.length !== 2 || !prices.every(Number.isFinite)) return null;
  const paid = prices.findIndex(price => Math.abs(price - 1) < 1e-9);
  if (paid === -1 || Math.abs(prices[1 - paid]!) > 1e-9) return null;
  const read = marketPicks(raw, type, home, away);
  if ('excluded' in read) return null;
  return { type, line: read.line, map: type === 'map_winner' || type === 'map_rounds' ? mapNumber(raw) : null, providerMarketId: String(raw?.id ?? ''), winnerKey: read.picks[paid]!.key };
}

/**
 * Total maps and map handicap from the series winner price, for the types Polymarket left without a usable book.
 * Lines follow Polymarket's own: 2.5 maps and the favourite's -1.5 in a BO3; 3.5/4.5 and -1.5/-2.5 in a BO5.
 */
export function derivedSeriesMarkets(priced: readonly EsportMarket[], bestOf: number, price: PriceOptions): EsportMarket[] {
  const winner = priced.find(market => market.type === 'winner');
  const homeProbability = winner?.odds.find(odd => odd.key === 'home')?.probability;
  if (homeProbability === undefined) return [];
  const q = mapProbabilityFor(homeProbability, bestOf);
  const lines = modelLines(bestOf);
  const out: EsportMarket[] = [];
  const build = (type: EsportMarketType, line: number, picks: MarketPick[], first: number) => {
    const probabilities = [first, 1 - first];
    const multipliers = multipliersFromProbabilities(probabilities, price);
    if (!multipliers) return;
    out.push({
      type, line, map: null, providerMarketId: '', spread: 0, derived: true,
      odds: picks.map((pick, i) => ({ ...pick, multiplier: multipliers[i]!, probability: probabilities[i]! })),
    });
  };
  if (!priced.some(market => market.type === 'total_maps')) {
    for (const line of lines.totals) {
      build('total_maps', line, [{ key: `big(${lineKey(line)})`, label: 'Over' }, { key: `small(${lineKey(line)})`, label: 'Under' }], overProbability(q, bestOf, line));
    }
  }
  if (!priced.some(market => market.type === 'map_handicap')) {
    const favourite = q >= 0.5 ? 'home' : 'away';
    const other = favourite === 'home' ? 'away' : 'home';
    for (const line of lines.handicaps) {
      build('map_handicap', line, [
        { key: `hcp_${favourite}(${lineKey(line)})`, label: favourite },
        { key: `hcp_${other}(${lineKey(-line)})`, label: other },
      ], handicapProbability(q, bestOf, favourite, line));
    }
  }
  return out;
}

/** Badge text: Polymarket's abbreviation, shortened to four characters. */
function teamTag(team: any, name: string): string {
  const source = text(team?.abbreviation) || name.replace(/[^\p{L}\p{N}]+/gu, '');
  return source.slice(0, 4).toUpperCase();
}

/**
 * Only https logos are kept, so a bad value can never end up as a script or data URL in an image tag.
 * Some real file names contain spaces, which `URL` percent-encodes.
 */
function teamLogo(team: any): string {
  try {
    const url = new URL(text(team?.logo));
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

/**
 * Parse one Polymarket Gamma event into a match with priced markets. Returns null for events that
 * cannot be used at all (no start time, no two teams). Unsupported market types are ignored and
 * supported markets that fail the quality checks are reported in `excluded`.
 */
export function buildEsportMatch(event: any, now: Date, quality: MarketQualityOptions = DEFAULT_QUALITY): EsportIncomingMatch | null {
  const id = String(event?.id ?? '').trim();
  const kickoff = new Date(event?.startTime ?? '');
  const teams: any[] = Array.isArray(event?.teams) ? event.teams : [];
  const home = teams.find(team => team?.ordering === 'home') ?? teams[0];
  const away = teams.find(team => team?.ordering === 'away') ?? teams[1];
  const homeTeam = text(home?.name);
  const awayTeam = text(away?.name);
  if (!id || Number.isNaN(kickoff.getTime()) || !homeTeam || !awayTeam || homeTeam === awayTeam) return null;

  const title = String(event?.title ?? '');
  const metadata = event?.eventMetadata ?? {};
  const score = /\|(\d+)-(\d+)\|/.exec(String(event?.score ?? ''));
  const state: EsportMatchState = event?.ended === true ? 'ended' : event?.live === true ? 'live'
    : kickoff.getTime() <= now.getTime() ? 'started' : 'pre';

  const markets: EsportMarket[] = [];
  const excluded: EsportExcludedMarket[] = [];
  const settled: EsportSettledMarket[] = [];
  const mapMarkets = new Set<number>();
  const roundMarkets = new Set<number>();
  for (const raw of Array.isArray(event?.markets) ? event.markets : []) {
    const type = marketType(raw);
    if (!type) continue;
    if (type === 'map_winner' || type === 'map_rounds') {
      const map = mapNumber(raw);
      if (map !== null) (type === 'map_winner' ? mapMarkets : roundMarkets).add(map);
    }
    const resolved = settledMarket(raw, type, homeTeam, awayTeam);
    if (resolved) settled.push(resolved);
    const built = buildMarket(raw, type, homeTeam, awayTeam, quality);
    if ('market' in built) markets.push(built.market);
    else excluded.push({ type, question: String(raw?.question ?? ''), reason: built.excluded });
  }
  const bestOf = Number(/\(BO(\d+)\)/i.exec(title)?.[1]) || null;
  // Before the start only: total maps and handicap priced from the series winner when Polymarket's own book is empty.
  if (state === 'pre' && quality.model && bestOf) markets.push(...derivedSeriesMarkets(markets, bestOf, quality.model));

  return {
    providerEventId: id,
    slug: String(event?.slug ?? ''),
    homeTeam,
    awayTeam,
    homeTag: teamTag(home, homeTeam),
    awayTag: teamTag(away, awayTeam),
    homeLogo: teamLogo(home),
    awayLogo: teamLogo(away),
    kickoff,
    bestOf,
    league: text(metadata.league),
    series: text(metadata.serie),
    stage: text(metadata.tournament),
    state,
    mapScoreHome: score ? Number(score[1]) : null,
    mapScoreAway: score ? Number(score[2]) : null,
    markets,
    excluded,
    settled,
    mapMarkets: [...mapMarkets].sort((a, b) => a - b),
    roundMarkets: [...roundMarkets].sort((a, b) => a - b),
  };
}

/** Matches players may still bet on: not started, priced, and not about to start. */
export function isBettable(match: EsportIncomingMatch, now: Date, lockLeadMs = 5 * 60_000): boolean {
  return match.state === 'pre' && match.markets.length > 0 && match.kickoff.getTime() - now.getTime() >= lockLeadMs;
}

/** Is this match's competition on the allow-list? Names compare case-insensitively and `*` allows everything. */
export function isAllowedLeague(match: Pick<EsportIncomingMatch, 'league'>, allowed: readonly string[]): boolean {
  if (allowed.some(name => name.trim() === '*')) return true;
  return match.league !== '' && allowed.some(name => sameName(name, match.league));
}

export interface GammaConfig {
  baseUrl: string;
  seriesId: number;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

const PAGE_SIZE = 50;
const MAX_PAGES = 5;

async function getJson(config: GammaConfig, url: string): Promise<unknown> {
  const doFetch = config.fetchImpl ?? fetch;
  const response = await doFetch(url, { signal: AbortSignal.timeout(config.timeoutMs), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`Polymarket request failed with HTTP ${response.status}`);
  return response.json();
}

/**
 * Open events of one game, soonest first. Pages through `offset` so a busy day cannot silently
 * truncate the list. Events above 50 per page are only served compressed, which fetch negotiates itself.
 */
export async function fetchGammaEvents(config: GammaConfig): Promise<any[]> {
  const events: any[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = `${config.baseUrl}/events?series_id=${config.seriesId}&closed=false&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}&order=startTime&ascending=true`;
    const body = await getJson(config, url);
    if (!Array.isArray(body)) throw new Error('Polymarket events response was not a list');
    events.push(...body);
    if (body.length < PAGE_SIZE) break;
  }
  return events;
}

/**
 * One event by id. A finished match leaves the open list once Polymarket settles its markets, so
 * tickets on it are settled from this call instead.
 */
export async function fetchGammaEvent(config: GammaConfig, id: string): Promise<any | null> {
  if (!/^\d+$/.test(id)) throw new Error('Polymarket event id must be numeric');
  const body = await getJson(config, `${config.baseUrl}/events/${id}`);
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}
