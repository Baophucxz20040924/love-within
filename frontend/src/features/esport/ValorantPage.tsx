import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { ErrorState, Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { sportsApi, sportsKey } from '../sports/api';
import { formatDay, formatEmber, formatKickoff, formatOdds, matchesSearch, newOperationId } from '../sports/presentation';
import type { SportsBet, SportsMatch, SportsOdd } from '../sports/types';
import { ValorantMatchCard } from './ValorantMatchCard';
import { groupByLeague, matchPhase, pickTitle, valorantLocked, type LeagueGroup } from './valorantPresentation';
import riotWordmark from './assets/riot-games-wordmark.svg';
import valorantMark from './assets/valorant-mark.svg';
import valorantWordmark from './assets/valorant-wordmark.svg';
import './valorant.css';

const MAX_STAKE = 1_000_000;
const fullDate = new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
const valorantKey = [...sportsKey, 'valorant'] as const;

function betStatus(bet: SportsBet): string {
  if (bet.status === 'won') return `Thắng · nhận ${formatEmber(bet.payout)} Ember`;
  if (bet.status === 'lost') return 'Thua';
  if (bet.status === 'cancelled') return bet.payout ? `Hoàn ${formatEmber(bet.payout)} Ember` : 'Đã hủy';
  return bet.status === 'pending' ? 'Đang xử lý' : 'Chờ kết quả';
}

function Hero({ subtitle }: { subtitle: string }) {
  return <div className="vlr-hero">
    <img className="vlr-hero__mark" src={valorantMark} alt="" width="64" height="53" />
    <div>
      <img className="vlr-hero__word" src={valorantWordmark} alt="Valorant" height="22" />
      <p>{subtitle}</p>
    </div>
  </div>;
}

function Credit() {
  return <footer className="vlr-credit">
    <img src={riotWordmark} alt="Riot Games" height="26" />
    <p>Logo Valorant và Riot Games thuộc Riot Games, Inc. Chỉ dùng trong nhóm bạn, không liên kết với Riot Games.</p>
  </footer>;
}

function Rules() {
  return <details className="vlr-rules">
    <summary><Icon name="bookOpen" size={16} />Luật cược Valorant</summary>
    <p>Cược đóng 5 phút trước giờ đấu. Phiếu thắng nhận tiền cược nhân hệ số đã xác nhận, đã gồm vốn. Phiếu thua mất số Ember đã đặt.</p>
    <p><b>Thắng series:</b> đội thắng nhiều map hơn. <b>Tài/Xỉu:</b> tổng số map của hai đội vượt mốc thì Tài, không vượt thì Xỉu. <b>Chấp map:</b> cộng mức chấp vào hiệu số map, lớn hơn 0 thì thắng.</p>
    <p>Hệ số tham chiếu giá thị trường dự đoán của Polymarket. Trận không có kết quả sau 14 ngày được hoàn vốn.</p>
  </details>;
}

function Catalog({ groups }: { groups: LeagueGroup[] }) {
  if (!groups.length) return <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Chưa có trận mở cược</h2><p>Các trận mới sẽ xuất hiện khi Polymarket có giá.</p></div>;
  return <ul className="vlr-leagues" aria-label="Giải đấu">
    {groups.map(group => <li key={group.slug}>
      <Link to={`/friends/sports/valorant/${group.slug}`} className="vlr-league" aria-label={`${group.name}, ${group.matches.length} trận`}>
        <span className="vlr-league__icon" aria-hidden="true"><img src={valorantMark} alt="" /></span>
        <span className="vlr-league__body">
          <strong className="vlr-league__name">{group.name}</strong>
          <span className="vlr-league__count">{group.matches.length} trận{group.live > 0 && <em className="vlr-live vlr-live--inline"><i aria-hidden="true" />{group.live} LIVE</em>}</span>
          {group.series.filter(item => item.name).length > 0 && <span className="vlr-league__series">
            {group.series.filter(item => item.name).slice(0, 3).map(item => <span key={item.name} className="vlr-chip">{item.name}</span>)}
            {group.series.filter(item => item.name).length > 3 && <span className="vlr-chip">+{group.series.filter(item => item.name).length - 3}</span>}
          </span>}
          {group.next && <span className="vlr-league__next">Trận kế tiếp · {formatDay(group.next)} lúc {formatKickoff(group.next)}</span>}
        </span>
        <Icon name="chevronRight" size={22} />
      </Link>
    </li>)}
  </ul>;
}

function BetHistory({ bets }: { bets: SportsBet[] }) {
  if (!bets.length) return <div className="vlr-empty" role="status"><Icon name="list" /><h2>Chưa có phiếu cược Valorant</h2></div>;
  return <section className="vlr-history" aria-label="Lịch sử phiếu cược">
    {bets.map(bet => {
      const match = bet.match;
      const finished = match && match.status === 'closed' && !match.voided;
      return <article className="vlr-history__row" data-status={bet.status} key={bet.id}>
        <div>
          <time dateTime={bet.createdAt}>{formatDay(bet.createdAt)} · {formatKickoff(bet.createdAt)}</time>
          <h2>{match ? `${match.homeTeam} // ${match.awayTeam}` : 'Trận đã dọn lịch'}</h2>
          {match?.esport && <span className="vlr-chip">{match.esport.tournament}{match.esport.series ? ` · ${match.esport.series}` : ''}</span>}
          <p>{match ? pickTitle({ key: bet.pickKey }, match) : bet.pickKey} · ×{formatOdds(bet.multiplier)} · {formatEmber(bet.amount)} Ember</p>
          {finished && <p>Kết quả series {match.scoreHome ?? '—'}–{match.scoreAway ?? '—'}</p>}
          {match && match.status === 'open' && matchPhase(match) === 'live' && <p>Đang diễn ra · {match.scoreHome ?? 0}–{match.scoreAway ?? 0}</p>}
        </div>
        <strong className={`vlr-result vlr-result--${bet.status}`}>{betStatus(bet)}</strong>
      </article>;
    })}
  </section>;
}

interface RoomProps {
  group: LeagueGroup;
  ember: number;
  busy: boolean;
  selected: { matchId: string; odd: SportsOdd } | null;
  setSelected: (value: { matchId: string; odd: SportsOdd } | null) => void;
  amounts: Record<string, string>;
  setAmounts: (update: (previous: Record<string, string>) => Record<string, string>) => void;
  place: (match: SportsMatch) => void;
}

/** One competition: series filter, search and the matches by day. */
function LeagueRoom({ group, ember, busy, selected, setSelected, amounts, setAmounts, place }: RoomProps) {
  const [series, setSeries] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const names = group.series.filter(item => item.name);
  const visible = group.matches.filter(match => (series === null || (match.esport?.series ?? '') === series) && matchesSearch(match, query));
  const days = new Map<string, SportsMatch[]>();
  for (const match of visible) {
    const key = fullDate.format(new Date(match.kickoff));
    days.set(key, [...(days.get(key) ?? []), match]);
  }
  function filter(next: string | null) {
    setSeries(next);
    if (selected && !group.matches.some(match => match.id === selected.matchId && (next === null || (match.esport?.series ?? '') === next))) setSelected(null);
  }
  return <div className="vlr-league-room">
    {names.length > 1 && <div className="vlr-filters" role="group" aria-label="Chọn series">
      <button type="button" aria-pressed={series === null} onClick={() => filter(null)}>Tất cả <span>{group.matches.length}</span></button>
      {names.map(item => <button type="button" key={item.name} aria-pressed={series === item.name} onClick={() => filter(item.name)}>{item.name} <span>{item.count}</span></button>)}
    </div>}
    <div className="vlr-search" role="search">
      <Icon name="search" size={18} />
      <input type="search" aria-label="Tìm trận" placeholder="Tìm đội…" value={query} onChange={event => { setQuery(event.target.value); setSelected(null); }} />
    </div>
    {days.size === 0 && <div className="vlr-empty" role="status"><Icon name="search" /><h2>Không tìm thấy trận</h2></div>}
    {Array.from(days, ([date, matches]) => <section key={date} className="vlr-day" aria-label={date}>
      <header className="vlr-day__heading"><h2>{date}</h2><span>{matches.length} trận</span></header>
      <div className="vlr-fixtures">
        {matches.map(match => <ValorantMatchCard key={match.id} match={match} ember={ember} busy={busy}
          selected={selected?.matchId === match.id ? selected.odd : null} amount={amounts[match.id] ?? ''}
          onAmount={value => setAmounts(previous => ({ ...previous, [match.id]: value }))}
          onSelect={odd => setSelected(odd ? { matchId: match.id, odd } : null)}
          onConfirm={() => place(match)} />)}
      </div>
    </section>)}
  </div>;
}

export function ValorantPage() {
  const { league: slug } = useParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: valorantKey, queryFn: ({ signal }) => sportsApi.state(signal, 'valorant'), staleTime: 15_000, refetchInterval: 45_000,
  });
  const [tab, setTab] = useState<'catalog' | 'bets'>('catalog');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<{ matchId: string; odd: SportsOdd } | null>(null);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const previousRevision = useRef<number>();

  useEffect(() => {
    if (state.data && previousRevision.current !== state.data.revision) {
      previousRevision.current = state.data.revision;
      void queryClient.invalidateQueries({ queryKey: ['friends', 'cards'] });
    }
  }, [state.data, queryClient]);

  const groups = useMemo(() => groupByLeague(state.data?.matches ?? []), [state.data]);
  const group = slug ? groups.find(item => item.slug === slug) : undefined;

  async function place(match: SportsMatch) {
    if (submitting.current || !state.data || selected?.matchId !== match.id) return;
    if (valorantLocked(match)) { toast.error('Trận đã khóa cược.'); return; }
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
      await sportsApi.placeBet({ operationId: newOperationId(), expectedRevision: state.data.revision }, match.id, odd.key, amount, odd.multiplier);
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
  const pageProps = { title: group ? group.name : 'Valorant', subtitle: group ? 'Chọn series và cược' : 'Chọn giải đấu', back: group || slug ? '/friends/sports/valorant' : '/friends/sports', className: 'vlr-page', width: 'wide' } as const;
  if (!data) {
    const needsEmber = state.error instanceof ApiRequestError && state.error.code === 'CARD_NOT_ONBOARDED';
    return <Page {...pageProps}>
      {state.isLoading ? <Skeleton height={110} count={3} /> : needsEmber
        ? <div className="vlr-empty"><h2>Nhận Ember khởi đầu</h2><Link to="/friends/cards">Mở Ember Duel</Link></div>
        : <ErrorState onRetry={() => void state.refetch()} />}
    </Page>;
  }

  const balance = <div className="vlr-balance" aria-label={`Số dư ${formatEmber(data.ember)} Ember`}><Icon name="coins" size={17} /><strong>{formatEmber(data.ember)}</strong><span>Ember</span></div>;
  if (slug) {
    return <Page {...pageProps} actions={balance}>
      <div className="vlr-room">
        {group
          ? <LeagueRoom key={group.slug} group={group} ember={data.ember} busy={busy} selected={selected} setSelected={setSelected} amounts={amounts} setAmounts={setAmounts} place={match => void place(match)} />
          : <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Giải này hiện không có trận mở cược</h2><Link to="/friends/sports/valorant">Xem các giải khác</Link></div>}
        <Rules />
        <Credit />
      </div>
    </Page>;
  }
  return <Page {...pageProps} actions={balance}>
    <div className="vlr-room">
      <Hero subtitle="Cược series, tổng số map và chấp map bằng Ember" />
      <nav className="vlr-tabs" aria-label="Phòng cược Valorant">
        <button type="button" aria-pressed={tab === 'catalog'} onClick={() => setTab('catalog')}>Giải đấu <span>{groups.length}</span></button>
        <button type="button" aria-pressed={tab === 'bets'} onClick={() => { setTab('bets'); setSelected(null); }}>Phiếu của tôi <span>{data.bets.length}</span></button>
      </nav>
      {tab === 'bets' ? <BetHistory bets={data.bets} /> : <Catalog groups={groups} />}
      <Rules />
      <Credit />
    </div>
  </Page>;
}
