/**
 * vlr.gg through vlrggapi (https://github.com/axsddlr/vlrggapi), for the round score of every map. Polymarket only
 * carries the series score in maps. This is display data plus a cross-check of the map winners before settling; the
 * feed works without it. The public host is someone else's project with no commitment, so every failure is tolerated.
 */

export interface VlrConfig {
  baseUrl: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

export interface VlrLiveMatch {
  id: string;
  team1: string;
  team2: string;
}

export type VlrMapState = 'done' | 'live' | 'upcoming';

export interface VlrMap {
  name: string;
  team1: number;
  team2: number;
  state: VlrMapState;
}

export interface VlrDetails {
  id: string;
  live: boolean;
  team1: string;
  team2: string;
  maps: VlrMap[];
}

const GENERIC = new Set(['esports', 'esport', 'gaming', 'team', 'club', 'gg', 'the']);

/** "Sharper Esport" and "Sharper Esports", "Gen.G" and "Gen.G Esports" are the same team. */
export function teamKey(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .split(/[^a-z0-9]+/).filter(word => word && !GENERIC.has(word)).join('');
}

export function sameTeam(a: string, b: string): boolean {
  const left = teamKey(a);
  const right = teamKey(b);
  if (!left || !right) return false;
  return left === right || (Math.min(left.length, right.length) >= 4 && (left.startsWith(right) || right.startsWith(left)));
}

/** The vlr match of two Polymarket teams, and whether vlr lists them the other way round. */
export function findVlrMatch(home: string, away: string, live: readonly VlrLiveMatch[]): { id: string; swapped: boolean } | null {
  for (const item of live) {
    if (sameTeam(item.team1, home) && sameTeam(item.team2, away)) return { id: item.id, swapped: false };
    if (sameTeam(item.team1, away) && sameTeam(item.team2, home)) return { id: item.id, swapped: true };
  }
  return null;
}

/** A Valorant map is over once a team has 13 rounds and leads by two (overtime is won by two). */
export function mapFinished(a: number, b: number): boolean {
  return Math.max(a, b) >= 13 && Math.abs(a - b) >= 2;
}

const count = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n < 100 ? n : 0;
};

/** Map rows in play order. The first unfinished map of a live match is the one being played. */
export function readMaps(raw: unknown, live: boolean): VlrMap[] {
  const rows = Array.isArray(raw) ? raw : [];
  let current = live;
  return rows.map(row => {
    const team1 = count(row?.score?.team1);
    const team2 = count(row?.score?.team2);
    const name = typeof row?.map_name === 'string' ? row.map_name.trim().slice(0, 40) : '';
    let state: VlrMapState = 'upcoming';
    if (mapFinished(team1, team2)) state = 'done';
    else if (current) { state = 'live'; current = false; }
    return { name, team1, team2, state };
  }).filter(map => map.name);
}

async function getJson(config: VlrConfig, path: string): Promise<any> {
  const doFetch = config.fetchImpl ?? fetch;
  const response = await doFetch(`${config.baseUrl}${path}`, { signal: AbortSignal.timeout(config.timeoutMs), headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`vlrggapi request failed with HTTP ${response.status}`);
  return response.json();
}

/** Every match vlr.gg shows as live: one request. */
export async function fetchVlrLive(config: VlrConfig): Promise<VlrLiveMatch[]> {
  const body = await getJson(config, '/v2/match?q=live_score');
  const segments: any[] = Array.isArray(body?.data?.segments) ? body.data.segments : [];
  return segments
    .map(item => ({ id: String(item?.match_id ?? '').trim(), team1: String(item?.team1 ?? '').trim(), team2: String(item?.team2 ?? '').trim() }))
    .filter(item => /^\d+$/.test(item.id) && item.team1 && item.team2);
}

/** Round score of every map of one match. */
export async function fetchVlrDetails(config: VlrConfig, id: string): Promise<VlrDetails | null> {
  if (!/^\d+$/.test(id)) throw new Error('vlr match id must be numeric');
  const body = await getJson(config, `/v2/match/details?match_id=${id}`);
  const segment = Array.isArray(body?.data?.segments) ? body.data.segments[0] : null;
  if (!segment) return null;
  const live = String(segment.status ?? '').toLowerCase() === 'live';
  const teams: any[] = Array.isArray(segment.teams) ? segment.teams : [];
  return {
    id, live,
    team1: String(teams[0]?.name ?? '').trim(),
    team2: String(teams[1]?.name ?? '').trim(),
    maps: readMaps(segment.maps, live),
  };
}
