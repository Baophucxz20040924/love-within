import { env } from '../../config/env.js';

export interface EspnIncomingMatch {
  espnEventId: string;
  homeTeam: string;
  awayTeam: string;
  stadium: string;
  kickoff: Date;
  state: string;
  scoreHome: number | null;
  scoreAway: number | null;
  odds: { key: string; multiplier: number }[];
}

const USER_AGENT = 'Mozilla/5.0 (compatible; LookWithin/1.0)';

export function parseAmericanOddsToMultiplier(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim().toUpperCase();
  if (!raw) return null;
  if (raw === 'EVEN' || raw === 'EV') return 2;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed === 0) return null;
  const decimal = parsed > 0 ? 1 + parsed / 100 : 1 + 100 / Math.abs(parsed);
  const multiplier = Math.round(decimal * 100) / 100;
  return Number.isFinite(multiplier) && multiplier >= 1.01 ? multiplier : null;
}

function lineNumber(value: unknown): number | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim().replace(/^[ou]/i, '').trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? n : null;
}

function lineKey(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function parseScore(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function competitionOf(event: any): any | null {
  return Array.isArray(event?.competitions) && event.competitions.length ? event.competitions[0] : null;
}

function eventIdOf(event: any, competition = competitionOf(event)): string {
  return String(event?.id ?? '').trim() || String(competition?.id ?? '').trim();
}

function matchState(competitionType: any, eventType: any): string {
  for (const type of [competitionType, eventType]) {
    for (const value of [type?.name, type?.description, type?.state]) {
      const status = String(value ?? '').trim().toLowerCase().replace(/^status_/, '');
      if (status === 'cancelled' || status === 'canceled' || status === 'abandoned') return 'void';
      if (status === 'postponed') return 'postponed';
    }
  }

  const state = String(competitionType?.state ?? eventType?.state ?? '').trim().toLowerCase();
  const completed = competitionType?.completed === undefined ? eventType?.completed : competitionType.completed;
  return state === 'post' && completed !== undefined && completed !== true ? 'pending' : state;
}

function oddsOf(competition: any): { key: string; multiplier: number }[] {
  const odds = Array.isArray(competition?.odds) ? competition.odds[0] : null;
  const moneyline = odds?.moneyline ?? {};
  const mapped: { key: string; multiplier: number }[] = [];
  const money = [
    ['home', moneyline?.home?.close?.odds ?? moneyline?.home?.open?.odds],
    ['draw', moneyline?.draw?.close?.odds ?? moneyline?.draw?.open?.odds ?? odds?.drawOdds?.moneyLine],
    ['away', moneyline?.away?.close?.odds ?? moneyline?.away?.open?.odds],
  ] as const;
  for (const [key, value] of money) {
    const multiplier = parseAmericanOddsToMultiplier(value);
    if (multiplier !== null) mapped.push({ key, multiplier });
  }

  const totals = odds?.total ?? odds?.totals ?? null;
  for (const [side, key] of [['over', 'big'], ['under', 'small']] as const) {
    const node = totals?.[side];
    const quote = node?.close ?? node?.open ?? node;
    const line = lineNumber(quote?.line);
    const multiplier = parseAmericanOddsToMultiplier(quote?.odds);
    if (line !== null && multiplier !== null) mapped.push({ key: `${key}(${lineKey(line)})`, multiplier });
  }

  const pointSpread = odds?.pointSpread ?? {};
  for (const [side, node] of [['home', pointSpread?.home], ['away', pointSpread?.away]] as const) {
    const quote = node?.close ?? node?.open ?? node;
    const spreadLine = lineNumber(quote?.line);
    const multiplier = parseAmericanOddsToMultiplier(quote?.odds);
    if (spreadLine !== null && multiplier !== null) mapped.push({ key: `hcp_${side}(${lineKey(spreadLine)})`, multiplier });
  }
  return [...new Map(mapped.map(item => [item.key, item])).values()];
}

/** Parse an ESPN soccer scoreboard event. The payload shape is shared by EPL and La Liga. */
export function buildSoccerMatch(event: any): EspnIncomingMatch | null {
  const competition = competitionOf(event);
  if (!competition) return null;
  const competitors = Array.isArray(competition.competitors) ? competition.competitors : [];
  const home = competitors.find((item: any) => item?.homeAway === 'home') ?? competitors[0];
  const away = competitors.find((item: any) => item?.homeAway === 'away') ?? competitors[1];
  const homeTeam = String(home?.team?.displayName ?? home?.team?.name ?? '').trim();
  const awayTeam = String(away?.team?.displayName ?? away?.team?.name ?? '').trim();
  const kickoff = new Date(competition.date ?? event?.date ?? '');
  const eventId = eventIdOf(event, competition);
  if (!homeTeam || !awayTeam || !eventId || Number.isNaN(kickoff.getTime())) return null;
  return {
    espnEventId: eventId,
    homeTeam,
    awayTeam,
    stadium: String(competition?.venue?.fullName ?? competition?.venue?.displayName ?? event?.venue?.displayName ?? ''),
    kickoff,
    state: matchState(competition?.status?.type, event?.status?.type),
    scoreHome: parseScore(home?.score),
    scoreAway: parseScore(away?.score),
    odds: oddsOf(competition),
  };
}

/** Backwards-compatible EPL parser name used by existing integrations. */
export const buildEplMatch = buildSoccerMatch;
/** Explicit La Liga parser alias for league-aware callers. */
export const buildLaLigaMatch = buildSoccerMatch;

function dateToken(date: Date): string {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
}

export function splitDateToken(dates: string): string[] {
  const match = /^(\d{8})(?:-(\d{8}))?$/.exec(String(dates).trim());
  if (!match) throw new Error('Invalid ESPN date token');
  const start = match[1]!;
  const end = match[2] ?? start;
  const cursor = new Date(`${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}T00:00:00Z`);
  const last = new Date(`${end.slice(0, 4)}-${end.slice(4, 6)}-${end.slice(6, 8)}T00:00:00Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime()) || cursor > last) throw new Error('Invalid ESPN date range');
  const days: string[] = [];
  for (; cursor <= last; cursor.setUTCDate(cursor.getUTCDate() + 1)) days.push(dateToken(cursor));
  return days;
}

function retryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

type EspnFetchError = Error & { retryable?: boolean };

async function fetchOne(url: string, date: string, timeoutMs = env.sports.espnTimeoutMs): Promise<any[]> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const request = new URL(url);
      request.searchParams.set('dates', date);
      const response = await fetch(request, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) {
        const payload = await response.json() as { events?: unknown };
        return Array.isArray(payload.events) ? payload.events : [];
      }
      const error = new Error(`ESPN scoreboard failed with HTTP ${response.status}`) as EspnFetchError;
      if (!retryableStatus(response.status)) {
        error.retryable = false;
        throw error;
      }
      lastError = error;
    } catch (error) {
      lastError = error;
      if ((error as EspnFetchError)?.retryable === false) throw error;
      if (attempt === 3) throw error;
    }
    if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 500 * attempt));
  }
  throw lastError instanceof Error ? lastError : new Error('ESPN scoreboard request failed');
}

/** ESPN rejects hyphenated `dates` ranges. Fetch each UTC day and deduplicate by event id. */
export async function fetchScoreboardEvents(url: string, dates: string, timeoutMs = env.sports.espnTimeoutMs): Promise<any[]> {
  const events: any[] = [];
  const seen = new Set<string>();
  for (const date of splitDateToken(dates)) {
    for (const event of await fetchOne(url, date, timeoutMs)) {
      const id = eventIdOf(event);
      if (id && seen.has(id)) continue;
      if (id) seen.add(id);
      events.push(event);
    }
  }
  return events;
}

export function eplDateRange(startOffsetDays: number, endOffsetDays: number, now = new Date()): string {
  const start = new Date(now);
  const end = new Date(now);
  start.setUTCDate(start.getUTCDate() + startOffsetDays);
  end.setUTCDate(end.getUTCDate() + endOffsetDays);
  return `${dateToken(start)}-${dateToken(end)}`;
}

export const soccerDateRange = eplDateRange;
export const laLigaDateRange = eplDateRange;
export const laligaDateRange = eplDateRange;

export function deriveWinnerKeys(scoreHome: number, scoreAway: number, odds: readonly { key: string }[]): string[] {
  const winners: string[] = [];
  if (scoreHome > scoreAway) winners.push('home');
  else if (scoreAway > scoreHome) winners.push('away');
  else if (odds.some(odd => odd.key === 'draw')) winners.push('draw');
  for (const odd of odds) {
    const total = /^(big|small)\((-?\d+(?:\.\d+)?)\)$/.exec(odd.key);
    if (total) {
      const line = Number(total[2]);
      if (total[1] === 'big' && scoreHome + scoreAway > line) winners.push(odd.key);
      if (total[1] === 'small' && scoreHome + scoreAway <= line) winners.push(odd.key);
      continue;
    }
    const spread = /^hcp_(home|away)\(([-+]?\d+(?:\.\d+)?)\)$/.exec(odd.key);
    if (!spread) continue;
    const margin = spread[1] === 'home' ? scoreHome - scoreAway : scoreAway - scoreHome;
    if (margin + Number(spread[2]) > 0) winners.push(odd.key);
  }
  return winners;
}

export function resolveMarketWinnerKeys(scoreHome: number, scoreAway: number, odds: readonly { key: string }[]): string[] {
  return [...new Set(deriveWinnerKeys(scoreHome, scoreAway, odds))];
}
