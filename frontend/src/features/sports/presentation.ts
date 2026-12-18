import type { SportsLeague, SportsMatch, SportsOdd } from './types';

const time = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit' });
const ember = new Intl.NumberFormat('vi-VN');
const odds = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const formatKickoff = (value: string) => time.format(new Date(value));
export const formatDay = (value: string) => day.format(new Date(value));
export const formatEmber = (value: number) => ember.format(value);
export const formatOdds = (value: number) => odds.format(value);

export const leagueLabel = (league: SportsLeague): string => league === 'laliga' ? 'La Liga' : league === 'valorant' ? 'Valorant' : 'Premier League';

/** A fresh idempotency key for one bet request. */
export function newOperationId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 15) | 64;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Keep payout rounding deterministic at the two-decimal odds precision. */
export function calculatePayout(amount: number, multiplier: number): number {
  const cents = Math.round(multiplier * 100);
  return Math.floor((amount * cents + 50) / 100);
}

export function isBetLocked(match: SportsMatch): boolean {
  return match.betLocked || match.isLive || match.status !== 'open' || Date.parse(match.kickoff) <= Date.now();
}

export function pickLabel(odd: Pick<SportsOdd, 'key'>, match: Pick<SportsMatch, 'homeTeam' | 'awayTeam'>): string {
  if (odd.key === 'home') return match.homeTeam;
  if (odd.key === 'away') return match.awayTeam;
  if (odd.key === 'draw') return 'Hòa';
  const line = /^(big|small|hcp_home|hcp_away)\(([-+]?\d+(?:\.\d+)?)\)$/.exec(odd.key);
  if (!line) return odd.key;
  const value = Number(line[2]).toLocaleString('vi-VN');
  if (line[1] === 'big') return `Tài ${value}`;
  if (line[1] === 'small') return `Xỉu ${value}`;
  const sign = Number(line[2]) > 0 ? '+' : '';
  return `${line[1] === 'hcp_home' ? match.homeTeam : match.awayTeam} (${sign}${value})`;
}

function normalize(value: string): string {
  return value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const clubAliases: Record<string, string> = {
  'manchester united': 'mu man utd man united',
  'manchester city': 'man city mcfc',
  'tottenham hotspur': 'spurs',
  'wolverhampton wanderers': 'wolves',
  'newcastle united': 'newcastle utd',
  'nottingham forest': 'nottm forest',
};

export function matchesSearch(match: SportsMatch, query: string): boolean {
  const terms = normalize(query).split(' ').filter(term => term && term !== 'vs');
  if (!terms.length) return true;
  const teams = [match.homeTeam, match.awayTeam].map(normalize);
  const fixture = [...teams, ...teams.map(team => clubAliases[team] ?? ''), normalize(match.stadium)].join(' ');
  return terms.every(term => fixture.includes(term));
}
