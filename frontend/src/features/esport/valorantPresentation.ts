import type { SportsBet, SportsMatch, SportsOdd } from '../sports/types';

/** The server stops taking tickets this long before the start; the card locks at the same moment. */
export const LOCK_LEAD_MS = 5 * 60_000;

export type MatchPhase = 'upcoming' | 'live' | 'final';

/** URL-safe key for a competition name: "Esports World Cup" becomes "esports-world-cup". */
export function leagueSlug(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export const competitionOf = (match: SportsMatch): string => match.esport?.tournament || 'Khác';

export function matchPhase(match: SportsMatch, now = Date.now()): MatchPhase {
  if (match.status === 'closed') return 'final';
  return match.isLive || Date.parse(match.kickoff) <= now ? 'live' : 'upcoming';
}

export function valorantLocked(match: SportsMatch, now = Date.now()): boolean {
  return match.betLocked || match.isLive || match.status !== 'open' || Date.parse(match.kickoff) - now < LOCK_LEAD_MS;
}

export interface LeagueGroup {
  slug: string;
  name: string;
  matches: SportsMatch[];
  live: number;
  next: string | null;
  series: { name: string; count: number }[];
}

/** Catalog of competitions: live ones first, then by the soonest match. */
export function groupByLeague(matches: readonly SportsMatch[], now = Date.now()): LeagueGroup[] {
  const groups = new Map<string, LeagueGroup>();
  for (const match of [...matches].sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff))) {
    const name = competitionOf(match);
    const slug = leagueSlug(name) || 'khac';
    const group = groups.get(slug) ?? { slug, name, matches: [], live: 0, next: null, series: [] };
    group.matches.push(match);
    const phase = matchPhase(match, now);
    if (phase === 'live') group.live += 1;
    if (phase === 'upcoming' && group.next === null) group.next = match.kickoff;
    const seriesName = match.esport?.series || '';
    const entry = group.series.find(item => item.name === seriesName);
    if (entry) entry.count += 1; else group.series.push({ name: seriesName, count: 1 });
    groups.set(slug, group);
  }
  return [...groups.values()].sort((a, b) => {
    if ((b.live > 0 ? 1 : 0) !== (a.live > 0 ? 1 : 0)) return (b.live > 0 ? 1 : 0) - (a.live > 0 ? 1 : 0);
    return Date.parse(a.next ?? a.matches[0]!.kickoff) - Date.parse(b.next ?? b.matches[0]!.kickoff);
  });
}

const number = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 2 });

/** The label of a pick in Valorant terms: the team for a series winner, "Tài 2,5 map", "Team −1,5 map". */
export function pickTitle(odd: Pick<SportsOdd, 'key'>, match: Pick<SportsMatch, 'homeTeam' | 'awayTeam'>): string {
  if (odd.key === 'home') return match.homeTeam;
  if (odd.key === 'away') return match.awayTeam;
  const line = /^(big|small|hcp_home|hcp_away)\(([-+]?\d+(?:\.\d+)?)\)$/.exec(odd.key);
  if (!line) return odd.key;
  const value = Number(line[2]);
  if (line[1] === 'big') return `Tài ${number.format(value)} map`;
  if (line[1] === 'small') return `Xỉu ${number.format(value)} map`;
  const team = line[1] === 'hcp_home' ? match.homeTeam : match.awayTeam;
  return `${team} ${value > 0 ? '+' : value < 0 ? '−' : ''}${number.format(Math.abs(value))}`;
}

export interface MarketRow { id: string; odds: SportsOdd[] }
export interface MarketGroup { id: 'winner' | 'total' | 'handicap'; title: string; rows: MarketRow[] }

const lineOf = (key: string) => Number(/\(([-+]?\d+(?:\.\d+)?)\)/.exec(key)?.[1] ?? NaN);

/** Winner, total maps and map handicap, each as rows of two opposing picks. Missing sides leave the row out. */
export function marketGroups(odds: readonly SportsOdd[]): MarketGroup[] {
  const find = (key: string) => odds.find(odd => odd.key === key);
  const groups: MarketGroup[] = [];

  const winner = [find('home'), find('away')].filter((odd): odd is SportsOdd => !!odd);
  if (winner.length) groups.push({ id: 'winner', title: 'Thắng series', rows: [{ id: 'winner', odds: winner }] });

  const totalLines = [...new Set(odds.filter(odd => /^(big|small)\(/.test(odd.key)).map(odd => lineOf(odd.key)))].sort((a, b) => a - b);
  const totalRows = totalLines.flatMap(line => {
    const pair = [find(`big(${line})`), find(`small(${line})`)].filter((odd): odd is SportsOdd => !!odd);
    return pair.length === 2 ? [{ id: `total-${line}`, odds: pair }] : [];
  });
  if (totalRows.length) groups.push({ id: 'total', title: 'Tổng số map', rows: totalRows });

  const handicaps = odds.filter(odd => /^hcp_(home|away)\(/.test(odd.key));
  const handicapLines = [...new Set(handicaps.map(odd => Math.abs(lineOf(odd.key))))].sort((a, b) => a - b);
  const handicapRows = handicapLines.flatMap(line => {
    const pair = handicaps.filter(odd => Math.abs(lineOf(odd.key)) === line).sort((a, b) => (a.key.startsWith('hcp_home') ? 0 : 1) - (b.key.startsWith('hcp_home') ? 0 : 1));
    return pair.length === 2 ? [{ id: `hcp-${line}`, odds: pair }] : [];
  });
  if (handicapRows.length) groups.push({ id: 'handicap', title: 'Chấp map', rows: handicapRows });
  return groups;
}

/** One pip per map a team needs to win the series; filled for maps already won. */
export function mapPips(bestOf: number | null, won: number | null): boolean[] {
  const need = Math.ceil((bestOf ?? 3) / 2);
  return Array.from({ length: need }, (_, index) => index < (won ?? 0));
}

export function betOutcome(bet: SportsBet): 'won' | 'lost' | 'cancelled' | 'open' {
  if (bet.status === 'won') return 'won';
  if (bet.status === 'lost') return 'lost';
  if (bet.status === 'cancelled') return 'cancelled';
  return 'open';
}
