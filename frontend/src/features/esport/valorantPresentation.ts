import type { SportsBet, SportsMatch, SportsOdd } from '../sports/types';

/** The server stops taking tickets this long before the start; the card locks at the same moment. */
export const LOCK_LEAD_MS = 5 * 60_000;

export type MatchPhase = 'upcoming' | 'live' | 'ended' | 'final';

/** URL-safe key for a competition name: "Esports World Cup" becomes "esports-world-cup". */
export function leagueSlug(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export const competitionOf = (match: SportsMatch): string => match.esport?.tournament || 'Khác';

/** Closed with a result; ended but waiting for the result to be confirmed; running (or past its start); not started. */
export function matchPhase(match: SportsMatch, now = Date.now()): MatchPhase {
  if (match.status === 'closed') return 'final';
  if (match.feedState === 'post') return 'ended';
  return match.isLive || Date.parse(match.kickoff) <= now ? 'live' : 'upcoming';
}

export function valorantLocked(match: SportsMatch, now = Date.now()): boolean {
  return match.betLocked || match.isLive || match.status !== 'open' || Date.parse(match.kickoff) - now < LOCK_LEAD_MS;
}

/** In-play prices count as current for this long; the server refreshes them once a minute and uses the same limit. */
export const LIVE_TTL_MS = 3 * 60_000;

/** A running match taking in-play tickets: it has in-play prices and they are recent. */
export function liveBettable(match: SportsMatch, now = Date.now()): boolean {
  if (match.status !== 'open' || !match.isLive || !match.liveOdds?.length || !match.liveOddsAt) return false;
  return now - Date.parse(match.liveOddsAt) <= LIVE_TTL_MS;
}

/** The prices a card bets on: in-play ones while the match runs, pre-match ones before, none once it has ended. */
export function bettableOdds(match: SportsMatch, now = Date.now()): SportsOdd[] {
  const phase = matchPhase(match, now);
  if (phase === 'live') return liveBettable(match, now) ? match.liveOdds ?? [] : [];
  if (phase !== 'upcoming') return [];
  return valorantLocked(match, now) ? [] : match.odds;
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
/** Total rounds of one map: "map2_big(21.5)". */
const ROUND_PICK = /^map(\d+)_(big|small)\(([-+]?\d+(?:\.\d+)?)\)$/;

/** The label of a pick in Valorant terms: the team for a series winner, "Tài 2,5 map", "Team −1,5 map", "Map 2 · Team". */
export function pickTitle(odd: Pick<SportsOdd, 'key'>, match: Pick<SportsMatch, 'homeTeam' | 'awayTeam'>): string {
  if (odd.key === 'home') return match.homeTeam;
  if (odd.key === 'away') return match.awayTeam;
  const rounds = ROUND_PICK.exec(odd.key);
  if (rounds) return `Map ${rounds[1]} · ${rounds[2] === 'big' ? 'Tài' : 'Xỉu'} ${number.format(Number(rounds[3]))} round`;
  const map = /^map(\d+)_(home|away)$/.exec(odd.key);
  if (map) return `Map ${map[1]} · ${map[2] === 'home' ? match.homeTeam : match.awayTeam}`;
  const line = /^(big|small|hcp_home|hcp_away)\(([-+]?\d+(?:\.\d+)?)\)$/.exec(odd.key);
  if (!line) return odd.key;
  const value = Number(line[2]);
  if (line[1] === 'big') return `Tài ${number.format(value)} map`;
  if (line[1] === 'small') return `Xỉu ${number.format(value)} map`;
  const team = line[1] === 'hcp_home' ? match.homeTeam : match.awayTeam;
  return `${team} ${value > 0 ? '+' : value < 0 ? '−' : ''}${number.format(Math.abs(value))}`;
}

export interface MarketRow { id: string; odds: SportsOdd[]; label?: string }
export interface MarketGroup { id: 'winner' | 'maps' | 'total' | 'handicap' | 'rounds'; title: string; rows: MarketRow[] }

const lineOf = (key: string) => Number(/\(([-+]?\d+(?:\.\d+)?)\)/.exec(key)?.[1] ?? NaN);

/** Winner, map winners, total maps and map handicap, each as rows of two opposing picks. Missing sides leave the row out. */
export function marketGroups(odds: readonly SportsOdd[]): MarketGroup[] {
  const find = (key: string) => odds.find(odd => odd.key === key);
  const groups: MarketGroup[] = [];

  const winner = [find('home'), find('away')].filter((odd): odd is SportsOdd => !!odd);
  if (winner.length) groups.push({ id: 'winner', title: 'Thắng series', rows: [{ id: 'winner', odds: winner }] });

  const mapNumbers = [...new Set(odds.map(odd => Number(/^map(\d+)_/.exec(odd.key)?.[1])).filter(Number.isInteger))].sort((a, b) => a - b);
  const mapRows = mapNumbers.flatMap(map => {
    const pair = [find(`map${map}_home`), find(`map${map}_away`)].filter((odd): odd is SportsOdd => !!odd);
    return pair.length === 2 ? [{ id: `map-${map}`, odds: pair, label: `Map ${map}` }] : [];
  });
  if (mapRows.length) groups.push({ id: 'maps', title: 'Thắng từng map', rows: mapRows });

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

  // Total rounds of each map: one row per map and line, Tài first.
  const roundPairs = new Map<string, { map: number; line: number }>();
  for (const odd of odds) {
    const round = ROUND_PICK.exec(odd.key);
    if (round) roundPairs.set(`${round[1]}|${round[3]}`, { map: Number(round[1]), line: Number(round[3]) });
  }
  const roundRows = [...roundPairs.values()].sort((a, b) => a.map - b.map || a.line - b.line).flatMap(({ map, line }) => {
    const pair = odds.filter(odd => { const round = ROUND_PICK.exec(odd.key); return round && Number(round[1]) === map && Number(round[3]) === line; })
      .sort((a, b) => (a.key.includes('_big(') ? 0 : 1) - (b.key.includes('_big(') ? 0 : 1));
    return pair.length === 2 ? [{ id: `rounds-${map}-${line}`, odds: pair, label: `Map ${map}` }] : [];
  });
  if (roundRows.length) groups.push({ id: 'rounds', title: 'Tổng round từng map', rows: roundRows });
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

/** Tickets still waiting for a result, by match id, newest first. Everything the "already bet" markers need. */
export function openBetsByMatch(bets: readonly SportsBet[]): Map<string, SportsBet[]> {
  const byMatch = new Map<string, SportsBet[]>();
  for (const bet of bets) {
    if (betOutcome(bet) !== 'open') continue;
    byMatch.set(bet.matchId, [...(byMatch.get(bet.matchId) ?? []), bet]);
  }
  return byMatch;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** From this long before the lock the card says the market is about to close. */
export const CLOSING_SOON_MS = 30 * MINUTE;

/** Days between two instants in the Vietnam calendar (the players' timezone), 0 for the same day. */
function dayDistance(target: number, now: number, timeZone = 'Asia/Ho_Chi_Minh'): number {
  const key = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
    return Date.UTC(Number(parts.slice(0, 4)), Number(parts.slice(5, 7)) - 1, Number(parts.slice(8, 10)));
  };
  return Math.round((key(target) - key(now)) / (24 * HOUR));
}

const weekday = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: '2-digit', month: '2-digit' });

/** "Hôm nay", "Ngày mai", or the weekday and date, always in Vietnam time. */
export function dayLabel(kickoff: string, now = Date.now()): string {
  const distance = dayDistance(Date.parse(kickoff), now);
  if (distance === 0) return 'Hôm nay';
  if (distance === 1) return 'Ngày mai';
  if (distance === -1) return 'Hôm qua';
  const text = weekday.format(new Date(kickoff));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Time left until the start, in words: "còn 12 phút", "còn 2 giờ 10 phút", "còn 3 ngày". Empty once started. */
export function countdown(kickoff: string, now = Date.now()): string {
  const left = Date.parse(kickoff) - now;
  if (!Number.isFinite(left) || left <= 0) return '';
  if (left < MINUTE) return 'còn dưới 1 phút';
  if (left < HOUR) return `còn ${Math.floor(left / MINUTE)} phút`;
  if (left < 24 * HOUR) {
    const hours = Math.floor(left / HOUR);
    const minutes = Math.floor((left % HOUR) / MINUTE);
    return minutes ? `còn ${hours} giờ ${minutes} phút` : `còn ${hours} giờ`;
  }
  return `còn ${Math.floor(left / (24 * HOUR))} ngày`;
}

/** True in the last half hour before the market locks (five minutes before the start). */
export function closingSoon(match: SportsMatch, now = Date.now()): boolean {
  const untilLock = Date.parse(match.kickoff) - LOCK_LEAD_MS - now;
  return !valorantLocked(match, now) && untilLock > 0 && untilLock <= CLOSING_SOON_MS;
}

const SERIES_WORDS: [RegExp, string][] = [
  [/last chance qualifier/i, 'LCQ'],
  [/regular season/i, 'Mùa chính'],
  [/group stage/i, 'Vòng bảng'],
  [/qualifiers?/i, 'Vòng loại'],
  [/playoffs?/i, 'Playoffs'],
  [/stage (\d)/i, 'Stage $1'],
  [/split (\d)/i, 'Split $1'],
  [/\bchampions\b/i, 'Champions'],
];

/** A series name short enough for a filter chip: "Americas Kickoff: Last Chance Qualifier" becomes "Americas Kickoff · LCQ". */
export function seriesShortName(name: string): string {
  const parts = name.split(/\s*(?::|\s[-–—]\s)\s*/).map(part => part.trim()).filter(Boolean);
  const shortened = parts.map(part => SERIES_WORDS.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), part));
  return shortened.join(' · ');
}

export interface LeagueBadge {
  /** Up to four characters shown in the badge. */
  text: string;
  /** Hue of the badge, so each competition reads differently at a glance. */
  hue: number;
}

const LEAGUE_BADGES: Record<string, LeagueBadge> = {
  'vct': { text: 'VCT', hue: 352 },
  'vcl': { text: 'VCL', hue: 205 },
  'esports world cup': { text: 'EWC', hue: 42 },
  'china national tournament': { text: 'CNT', hue: 150 },
  'asia pacific predator league': { text: 'APL', hue: 268 },
};

/** The badge of a competition: a fixed one for the allowed leagues, initials and a hue derived from the name otherwise. */
export function leagueBadge(name: string): LeagueBadge {
  const known = LEAGUE_BADGES[name.trim().toLowerCase()];
  if (known) return known;
  const initials = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(word => word[0]!.toUpperCase()).join('').slice(0, 4);
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return { text: initials || '?', hue: hash };
}

export type OddsMove = 'up' | 'down';

/** Which picks changed price between two snapshots of the same match. */
export function oddsMoves(previous: readonly SportsOdd[], current: readonly SportsOdd[]): Map<string, OddsMove> {
  const before = new Map(previous.map(odd => [odd.key, odd.multiplier]));
  const moves = new Map<string, OddsMove>();
  for (const odd of current) {
    const old = before.get(odd.key);
    if (old !== undefined && old !== odd.multiplier) moves.set(odd.key, odd.multiplier > old ? 'up' : 'down');
  }
  return moves;
}

/** Stake shortcuts for the confirm form: the six highest steps below the balance, then everything they have. */
export function stakePresets(ember: number): { label: string; value: number }[] {
  const presets = [10, 50, 100, 500, 1_000, 5_000, 25_000, 100_000, 500_000].filter(value => value < ember).slice(-6)
    .map(value => ({ label: value.toLocaleString('vi-VN'), value }));
  if (ember >= 1) presets.push({ label: 'Tất cả', value: ember });
  return presets;
}

/** The six columns of a list row, 1xBet style: series winner 1 and 2, the first total line, the first handicap line. */
export interface MainColumns {
  home: SportsOdd | null;
  away: SportsOdd | null;
  over: SportsOdd | null;
  under: SportsOdd | null;
  handicapHome: SportsOdd | null;
  handicapAway: SportsOdd | null;
}

export function mainColumns(book: readonly SportsOdd[]): MainColumns {
  const groups = marketGroups(book);
  const total = groups.find(group => group.id === 'total')?.rows[0]?.odds ?? [];
  const handicap = groups.find(group => group.id === 'handicap')?.rows[0]?.odds ?? [];
  const find = (key: string) => book.find(odd => odd.key === key) ?? null;
  return {
    home: find('home'), away: find('away'),
    over: total[0] ?? null, under: total[1] ?? null,
    handicapHome: handicap.find(odd => odd.key.startsWith('hcp_home')) ?? null,
    handicapAway: handicap.find(odd => odd.key.startsWith('hcp_away')) ?? null,
  };
}

/** Number of markets (pairs of opposing picks) a match offers: the "+N" of a list row. */
export function marketCount(book: readonly SportsOdd[]): number {
  return marketGroups(book).reduce((total, group) => total + group.rows.length, 0);
}

/** The line of a total or handicap pick for a compact cell: "2,5", "−1,5", "+1,5". */
export function lineLabel(key: string): string {
  const line = /\(([-+]?\d+(?:\.\d+)?)\)/.exec(key);
  if (!line) return '';
  const value = Number(line[1]);
  const text = number.format(Math.abs(value));
  return key.startsWith('hcp_') ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${text}` : text;
}

export interface DetailSection { id: string; title: string; rows: MarketRow[] }

/** The markets of the match page, one section per market: series, each map, total maps, handicap, rounds of each map. */
export function detailSections(book: readonly SportsOdd[]): DetailSection[] {
  const sections: DetailSection[] = [];
  for (const group of marketGroups(book)) {
    if (group.id === 'maps') {
      for (const row of group.rows) sections.push({ id: row.id, title: `Thắng ${(row.label ?? 'Map').replace('Map', 'map')}`, rows: [row] });
    } else if (group.id === 'rounds') {
      for (const row of group.rows) {
        const id = `rounds-${row.label}`;
        const section = sections.find(item => item.id === id);
        if (section) section.rows.push(row);
        else sections.push({ id, title: `Tổng round ${(row.label ?? 'Map').replace('Map', 'map')}`, rows: [row] });
      }
    } else {
      sections.push({ id: group.id, title: group.title, rows: group.rows });
    }
  }
  return sections;
}

/** The name of a pick inside its own market: the team for winners, "Tài 2,5" for totals, "Team −1,5" for handicaps. */
export function outcomeLabel(odd: Pick<SportsOdd, 'key'>, match: Pick<SportsMatch, 'homeTeam' | 'awayTeam'>): string {
  const rounds = ROUND_PICK.exec(odd.key);
  if (rounds) return `${rounds[2] === 'big' ? 'Tài' : 'Xỉu'} ${number.format(Number(rounds[3]))}`;
  const map = /^map\d+_(home|away)$/.exec(odd.key);
  if (map) return map[1] === 'home' ? match.homeTeam : match.awayTeam;
  return pickTitle(odd, match).replace(/ map$/, '');
}

/** The market a pick belongs to, for the bet slip: "Thắng series", "Thắng map 2", "Tổng số map", "Chấp map", "Tổng round map 2". */
export function marketName(key: string): string {
  if (key === 'home' || key === 'away') return 'Thắng series';
  const rounds = ROUND_PICK.exec(key);
  if (rounds) return `Tổng round map ${rounds[1]}`;
  const map = /^map(\d+)_/.exec(key);
  if (map) return `Thắng map ${map[1]}`;
  if (/^(big|small)\(/.test(key)) return 'Tổng số map';
  if (/^hcp_/.test(key)) return 'Chấp map';
  return '';
}

/** The map being played with its round score, from vlr.gg: "Map 2 · 10–8", or the period alone without vlr data. */
export function liveMapLabel(match: SportsMatch): string {
  const maps = match.esport?.maps ?? [];
  const index = maps.findIndex(map => map.state === 'live');
  if (index >= 0) return `Map ${index + 1} · ${maps[index]!.home}–${maps[index]!.away}`;
  const played = (match.scoreHome ?? 0) + (match.scoreAway ?? 0);
  return `Map ${played + 1}`;
}

