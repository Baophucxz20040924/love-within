import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { sportsApi, sportsKey } from './api';
import { MatchCard } from './MatchCard';
import { formatDay, formatEmber, formatKickoff, formatOdds, isBetLocked, leagueLabel, matchesSearch, pickLabel } from './presentation';
import type { SportsBet, SportsLeague, SportsMatch, SportsOdd } from './types';
import './sports.css';

const fullDate = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const MAX_STAKE = 1_000_000;
const score = (value: number | null) => value === null ? '—' : String(value);

function operationId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function betStatus(bet: SportsBet): string {
  if (bet.status === 'won') return `Thắng · nhận ${formatEmber(bet.payout)} Ember`;
  if (bet.status === 'lost') return 'Thua';
  if (bet.status === 'cancelled') return bet.payout ? `Đã hủy · hoàn ${formatEmber(bet.payout)} Ember` : 'Đã hủy';
  return bet.status === 'pending' ? 'Đang xử lý' : 'Chờ kết quả';
}

function BetHistory({ bets }: { bets: SportsBet[] }) {
  if (!bets.length) return <div className="sports-empty"><Icon name="list" /><h2>Chưa có phiếu cược</h2></div>;
  return <section className="sports-history" aria-label="Lịch sử phiếu cược">
    {bets.map(bet => {
      const match = bet.match;
      return <article className="sports-history-row" key={bet.id}>
        <div>
          <time dateTime={bet.createdAt}>{formatDay(bet.createdAt)} · {formatKickoff(bet.createdAt)}</time>
          <h2>{match ? `${match.homeTeam} – ${match.awayTeam}` : 'Trận đã dọn lịch'}</h2>
          {match && <span className="sports-history-row__league">{leagueLabel(match.league)}</span>}
          <p>{pickLabel({ key: bet.pickKey }, match ?? { homeTeam: 'Đội nhà', awayTeam: 'Đội khách' })}
            {' · '}×{formatOdds(bet.multiplier)} · {formatEmber(bet.amount)} Ember</p>
          {match && (match.isLive || match.status === 'closed') && !match.voided &&
            <p>{match.isLive ? 'Đang đá' : 'Kết thúc'} · {score(match.scoreHome)}–{score(match.scoreAway)}</p>}
        </div>
        <strong className={`sports-result sports-result--${bet.status}`}>{betStatus(bet)}</strong>
      </article>;
    })}
  </section>;
}

export function SportsBettingPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: sportsKey, queryFn: ({ signal }) => sportsApi.state(signal), staleTime: 15_000, refetchInterval: 60_000,
  });
  const [section, setSection] = useState<'matches' | 'bets'>('matches');
  const [query, setQuery] = useState('');
  const [league, setLeague] = useState<'all' | SportsLeague>('all');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<{ matchId: string; odd: SportsOdd } | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const searchInput = useRef<HTMLInputElement>(null);
  const previousRevision = useRef<number>();

  useEffect(() => {
    if (state.data && previousRevision.current !== state.data.revision) {
      previousRevision.current = state.data.revision;
      void queryClient.invalidateQueries({ queryKey: ['friends', 'cards'] });
    }
  }, [state.data, queryClient]);

  async function place(match: SportsMatch) {
    if (submitting.current || !state.data || selected?.matchId !== match.id) return;
    if (isBetLocked(match)) { toast.error('Trận đã khóa cược.'); return; }
    const odd = selected.odd;
    if (!match.odds.some(item => item.key === odd.key && item.multiplier === odd.multiplier)) {
      setSelected(null);
      toast.error('Hệ số đã đổi. Vui lòng chọn lại cửa cược.');
      return;
    }
    const amount = Number(amounts[match.id]);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > Math.min(state.data.ember, MAX_STAKE)) return;
    submitting.current = true;
    setBusy(true);
    try {
      await sportsApi.placeBet({ operationId: operationId(), expectedRevision: state.data.revision },
        match.id, odd.key, amount, odd.multiplier);
      setSelected(null);
      setAmounts(previous => ({ ...previous, [match.id]: '' }));
      toast.success('Đã đặt cược.');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sportsKey }),
        queryClient.invalidateQueries({ queryKey: ['friends', 'cards'] }),
      ]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Không đặt được cược.');
      setSelected(null);
      await state.refetch();
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  const data = state.data;
  const pageProps = { title: 'Bóng đá', subtitle: 'Premier League · La Liga', back: '/friends/sports', className: 'sports-page', width: 'wide' } as const;
  if (!data) {
    const needsEmber = state.error instanceof ApiRequestError && state.error.code === 'CARD_NOT_ONBOARDED';
    return <Page {...pageProps}>
      {state.isLoading ? <Skeleton height={125} count={2} /> : needsEmber
        ? <div className="sports-empty"><h2>Nhận Ember khởi đầu</h2><Link to="/friends/cards">Mở Ember Duel</Link></div>
        : <ErrorState onRetry={() => void state.refetch()} />}
    </Page>;
  }

  const leagueMatches = data.matches.filter(match => league === 'all' || match.league === league);
  const visibleBets = league === 'all' ? data.bets : data.bets.filter(bet => bet.match?.league === league);
  const days = new Map<string, SportsMatch[]>();
  for (const match of leagueMatches.filter(match => matchesSearch(match, query))) {
    const date = fullDate.format(new Date(match.kickoff));
    if (!days.has(date)) days.set(date, []);
    days.get(date)!.push(match);
  }
  function search(value: string) {
    setQuery(value);
    if (selected && !leagueMatches.some(match => match.id === selected.matchId && matchesSearch(match, value))) {
      setSelected(null);
    }
  }
  function selectLeague(value: 'all' | SportsLeague) {
    setLeague(value);
    if (selected && !data?.matches.some(match => match.id === selected.matchId && (value === 'all' || match.league === value))) {
      setSelected(null);
    }
  }
  function clearSearch() {
    search('');
    searchInput.current?.focus();
  }
  return <Page {...pageProps} actions={<div className="sports-balance" aria-label={`Số dư ${formatEmber(data.ember)} Ember`}>
    <Icon name="coins" size={17} /><strong>{formatEmber(data.ember)}</strong><span>Ember</span>
  </div>}>
    <div className="sports-room">
      <div className="sports-leagues" role="group" aria-label="Chọn giải đấu">
        <span className="sports-leagues__label">Giải đấu</span>
        <button type="button" aria-pressed={league === 'all'} onClick={() => selectLeague('all')}>Tất cả <span>{data.matches.length}</span></button>
        <button type="button" aria-pressed={league === 'epl'} onClick={() => selectLeague('epl')}>Premier League <span>{data.matches.filter(match => match.league === 'epl').length}</span></button>
        <button type="button" aria-pressed={league === 'laliga'} onClick={() => selectLeague('laliga')}>La Liga <span>{data.matches.filter(match => match.league === 'laliga').length}</span></button>
      </div>
      <div className="sports-tools">
        <nav className="sports-sections" aria-label="Phòng cược bóng đá">
          <button type="button" aria-pressed={section === 'matches'} onClick={() => setSection('matches')}>
            Lịch đấu <span>{leagueMatches.length}</span>
          </button>
          <button type="button" aria-pressed={section === 'bets'} onClick={() => { setSection('bets'); setSelected(null); }}>
            Phiếu của tôi <span>{visibleBets.length}</span>
          </button>
        </nav>
        {section === 'matches' && <div className="sports-search" role="search">
          <Icon name="search" size={18} />
          <input type="search" aria-label="Tìm trận" placeholder="Tìm đội bóng hoặc sân…" ref={searchInput}
            value={query} onChange={event => search(event.target.value)} />
          {query && <button type="button" aria-label="Xóa tìm kiếm" onClick={clearSearch}><Icon name="x" size={16} /></button>}
        </div>}
      </div>
      {section === 'bets' ? <BetHistory bets={visibleBets} /> : <>
        {days.size === 0 && <div className="sports-empty" role="status">
          <Icon name={query.trim() ? 'search' : 'calendar'} />
          <h2>{query.trim() ? 'Không tìm thấy trận' : 'Chưa có trận mở cược'}</h2>
          {query.trim() && <button type="button" onClick={clearSearch}>Xem tất cả trận</button>}
        </div>}
        {Array.from(days, ([date, matches]) => <section key={date} className="sports-day" aria-label={date}>
          <header className="sports-day__heading"><h2>{date}</h2><span>{matches.length} trận</span></header>
          <div className="sports-fixtures">
            {matches.map(match => <MatchCard key={match.id} match={match} ember={data.ember} busy={busy}
              selected={selected?.matchId === match.id ? selected.odd : null} amount={amounts[match.id] ?? ''}
              onAmount={value => setAmounts(previous => ({ ...previous, [match.id]: value }))}
              onSelect={odd => setSelected(odd ? { matchId: match.id, odd } : null)}
              onConfirm={() => void place(match)} />)}
          </div>
        </section>)}
      </>}
      <details className="sports-rules">
        <summary><Icon name="bookOpen" size={16} />Luật cược Ember</summary>
        <p>Cửa cược khóa khi bóng lăn. Phiếu thắng nhận tiền cược nhân hệ số đã xác nhận, làm tròn đến Ember gần nhất và bao gồm vốn. Phiếu thua mất số Ember đã đặt.</p>
        <p>Tổng bàn đúng mốc tính Xỉu. Nếu hiệu số sau chấp bằng 0, cả hai cửa chấp đều thua. Trận bị hủy được hoàn vốn. Lịch, hệ số và kết quả của Premier League và La Liga lấy từ ESPN.</p>
      </details>
    </div>
  </Page>;
}
