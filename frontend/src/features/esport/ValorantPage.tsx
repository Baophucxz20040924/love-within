import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { ErrorState, Page } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { sportsApi, sportsKey } from '../sports/api';
import { calculatePayout, formatDay, formatEmber, formatKickoff, formatOdds, matchesSearch, newOperationId } from '../sports/presentation';
import type { SportsBet, SportsMatch, SportsOdd, SportsState } from '../sports/types';
import { ValorantMatchCard, cardDomId } from './ValorantMatchCard';
import {
  betOutcome, countdown, dayLabel, groupByLeague, leagueBadge, leagueSlug, matchPhase, openBetsByMatch, pickTitle, seriesShortName, bettableOdds,
  type LeagueGroup,
} from './valorantPresentation';
import riotWordmark from './assets/riot-games-wordmark.svg';
import valorantMark from './assets/valorant-mark.svg';
import valorantWordmark from './assets/valorant-wordmark.svg';
import './valorant.css';

const MAX_STAKE = 1_000_000;
const valorantKey = [...sportsKey, 'valorant'] as const;
const dateOnly = new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: '2-digit', month: '2-digit' });
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' });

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
    <p>Cược trước trận đóng 5 phút trước giờ đấu và mở lại khi trận bắt đầu, lúc đó dùng hệ số trong trận (cập nhật mỗi phút). Phiếu thắng nhận tiền cược nhân hệ số đã xác nhận, đã gồm vốn. Phiếu thua mất số Ember đã đặt.</p>
    <p><b>Thắng series:</b> bấm vào đội để cược đội đó thắng nhiều map hơn. <b>Thắng từng map:</b> đội thắng map đó; map không được đá thì hoàn vốn. <b>Tài/Xỉu:</b> tổng số map của hai đội vượt mốc thì Tài, không vượt thì Xỉu. <b>Chấp map:</b> cộng mức chấp vào hiệu số map, lớn hơn 0 thì thắng.</p>
    <p>Hệ số tham chiếu giá thị trường dự đoán của Polymarket. Khi Polymarket chưa có giá Tài/Xỉu hay chấp map trước trận, hệ số được tính từ giá thắng series. Cược trong trận được kiểm lại với Polymarket lúc đặt: hệ số giảm thì phải xác nhận lại. Tỉ số round lấy từ vlr.gg. Giờ hiển thị là giờ Việt Nam. Trận không có kết quả sau 14 ngày được hoàn vốn.</p>
  </details>;
}

/** Loading placeholders in the shape of the content: a hero, then cut-corner cards. */
function LoadingCards({ count = 3 }: { count?: number }) {
  return <div className="vlr-skeletons" aria-busy="true" aria-label="Đang tải">
    {Array.from({ length: count }, (_, index) => <div key={index} className="vlr-skeleton" />)}
  </div>;
}

/** Each competition gets its own colour and letters, so the catalog does not read as a column of identical tiles. */
const leagueStyle = (name: string) => ({ '--vlr-league-hue': leagueBadge(name).hue } as CSSProperties);

function Catalog({ groups, pending, feed }: { groups: LeagueGroup[]; pending: Map<string, SportsBet[]>; feed: SportsState['feed'] }) {
  if (!groups.length) {
    if (feed?.stale) return <div className="vlr-empty vlr-empty--updating" role="status"><Icon name="refresh" /><h2>Đang cập nhật</h2><p>Chưa lấy được giá mới từ Polymarket{feed.updatedAt ? `, lần cuối lúc ${formatKickoff(feed.updatedAt)}` : ''}. Các trận sẽ hiện lại khi có giá, cược không nhận giá cũ.</p></div>;
    return <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Chưa có trận mở cược</h2><p>Các trận mới sẽ xuất hiện khi Polymarket có giá.</p></div>;
  }
  return <ul className="vlr-leagues" aria-label="Giải đấu">
    {groups.map(group => {
      const upcoming = group.matches.filter(match => matchPhase(match) === 'upcoming').slice(0, 2);
      const mine = group.matches.filter(match => pending.has(match.id)).length;
      return <li key={group.slug}>
        <Link to={`/friends/sports/valorant/${group.slug}`} className="vlr-league" style={leagueStyle(group.name)} aria-label={`${group.name}, ${group.matches.length} trận${mine ? `, ${mine} phiếu đang chờ` : ''}`}>
          <span className="vlr-league__icon" aria-hidden="true">{leagueBadge(group.name).text}</span>
          <span className="vlr-league__body">
            <strong className="vlr-league__name">{group.name}</strong>
            <span className="vlr-league__count">
              {group.matches.length} trận
              {group.live > 0 && <em className="vlr-live vlr-live--inline"><i aria-hidden="true" />{group.live} LIVE</em>}
              {mine > 0 && <em className="vlr-chip vlr-chip--mine"><Icon name="check" size={12} />{mine} phiếu chờ</em>}
            </span>
            {upcoming.length > 0 && <span className="vlr-league__preview">
              {upcoming.map(match => <span key={match.id}>
                <time dateTime={match.kickoff}>{dayLabel(match.kickoff)} {formatKickoff(match.kickoff)}</time>
                {match.esport?.homeTag || match.homeTeam} – {match.esport?.awayTag || match.awayTeam}
              </span>)}
            </span>}
            {group.next && <span className="vlr-league__next">Trận kế tiếp {countdown(group.next) || 'sắp bắt đầu'}</span>}
          </span>
          <Icon name="chevronRight" size={22} />
        </Link>
      </li>;
    })}
  </ul>;
}

function TicketRow({ bet }: { bet: SportsBet }) {
  const match = bet.match;
  const finished = match && match.status === 'closed' && !match.voided;
  const open = betOutcome(bet) === 'open';
  const target = match?.esport ? `/friends/sports/valorant/${leagueSlug(match.esport.tournament || 'Khác') || 'khac'}` : null;
  const body = <>
    <div className="vlr-history__meta">
      {match && <time dateTime={match.kickoff}>Trận {dayLabel(match.kickoff).toLowerCase()} {formatKickoff(match.kickoff)}</time>}
      <span>Đặt {formatDay(bet.createdAt)} {formatKickoff(bet.createdAt)}</span>
    </div>
    <h3>{match ? `${match.homeTeam} // ${match.awayTeam}` : 'Trận đã dọn lịch'}</h3>
    {match?.esport && <span className="vlr-chip">{match.esport.tournament}{match.esport.series ? ` · ${seriesShortName(match.esport.series)}` : ''}</span>}
    <p>{bet.inPlay && <span className="vlr-chip vlr-chip--inplay">Trong trận</span>} {match ? pickTitle({ key: bet.pickKey }, match) : bet.pickKey} · ×{formatOdds(bet.multiplier)} · {formatEmber(bet.amount)} Ember</p>
    {open && <p className="vlr-history__expect">Nếu thắng nhận {formatEmber(calculatePayout(bet.amount, bet.multiplier))} Ember</p>}
    {finished && <p>Kết quả series {match.scoreHome ?? '—'}–{match.scoreAway ?? '—'}{match.esport?.maps?.some(map => map.state === 'done') ? ` (${match.esport.maps.filter(map => map.state === 'done').map(map => `${map.name} ${map.home}–${map.away}`).join(', ')})` : ''}</p>}
    {match && match.status === 'open' && matchPhase(match) === 'live' && <p>Đang diễn ra · {match.scoreHome ?? 0}–{match.scoreAway ?? 0}</p>}
  </>;
  return <article className="vlr-history__row" data-status={bet.status}>
    {open && target && match ? <Link to={`${target}#${cardDomId(match.id)}`} className="vlr-history__link">{body}</Link> : <div>{body}</div>}
    <strong className={`vlr-result vlr-result--${bet.status}`}>{betStatus(bet)}</strong>
  </article>;
}

function BetHistory({ bets }: { bets: SportsBet[] }) {
  if (!bets.length) return <div className="vlr-empty" role="status"><Icon name="list" /><h2>Chưa có phiếu cược Valorant</h2></div>;
  const waiting = bets.filter(bet => betOutcome(bet) === 'open');
  const done = bets.filter(bet => betOutcome(bet) !== 'open');
  const staked = waiting.reduce((total, bet) => total + bet.amount, 0);
  return <div className="vlr-history">
    {waiting.length > 0 && <section aria-labelledby="vlr-history-waiting">
      <header className="vlr-day__heading"><h2 id="vlr-history-waiting">Đang chờ</h2><span>{waiting.length} phiếu · {formatEmber(staked)} Ember</span></header>
      <div className="vlr-history__list">{waiting.map(bet => <TicketRow key={bet.id} bet={bet} />)}</div>
    </section>}
    {done.length > 0 && <section aria-labelledby="vlr-history-done">
      <header className="vlr-day__heading"><h2 id="vlr-history-done">Đã xong</h2><span>{done.length} phiếu</span></header>
      <div className="vlr-history__list">{done.map(bet => <TicketRow key={bet.id} bet={bet} />)}</div>
    </section>}
  </div>;
}

interface RoomProps {
  group: LeagueGroup;
  ember: number;
  busy: boolean;
  updatedAt: number;
  selected: { matchId: string; odd: SportsOdd } | null;
  setSelected: (value: { matchId: string; odd: SportsOdd } | null) => void;
  amounts: Record<string, string>;
  setAmounts: (update: (previous: Record<string, string>) => Record<string, string>) => void;
  place: (match: SportsMatch) => void;
}

/** One competition: series filter, search and the matches by day. */
function LeagueRoom({ group, ember, busy, updatedAt, selected, setSelected, amounts, setAmounts, place }: RoomProps) {
  const [series, setSeries] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const names = group.series.filter(item => item.name);
  const visible = group.matches.filter(match => (series === null || (match.esport?.series ?? '') === series) && matchesSearch(match, query));
  const days = new Map<string, SportsMatch[]>();
  for (const match of visible) {
    const key = dayKey.format(new Date(match.kickoff));
    days.set(key, [...(days.get(key) ?? []), match]);
  }
  function filter(next: string | null) {
    setSeries(next);
    if (selected && !group.matches.some(match => match.id === selected.matchId && (next === null || (match.esport?.series ?? '') === next))) setSelected(null);
  }
  // A ticket link lands on its match card once the cards exist.
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const frame = window.requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView({ block: 'center' }));
    return () => window.cancelAnimationFrame(frame);
  }, [group.slug]);
  return <div className="vlr-league-room">
    <div className="vlr-room__status"><Icon name="refresh" size={14} />Hệ số cập nhật lúc <time dateTime={new Date(updatedAt).toISOString()}>{formatKickoff(new Date(updatedAt).toISOString())}</time> · giờ Việt Nam</div>
    {names.length > 1 && <div className="vlr-filters" role="group" aria-label="Chọn series">
      <button type="button" aria-pressed={series === null} onClick={() => filter(null)}>Tất cả <span>{group.matches.length}</span></button>
      {names.map(item => <button type="button" key={item.name} title={item.name} aria-pressed={series === item.name} onClick={() => filter(item.name)}>{seriesShortName(item.name)} <span>{item.count}</span></button>)}
    </div>}
    <div className="vlr-search" role="search">
      <Icon name="search" size={18} />
      <input type="search" aria-label="Tìm trận" placeholder="Tìm đội…" value={query} onChange={event => { setQuery(event.target.value); setSelected(null); }} />
    </div>
    {days.size === 0 && <div className="vlr-empty" role="status"><Icon name="search" /><h2>Không tìm thấy trận</h2></div>}
    {Array.from(days, ([key, matches]) => {
      const first = matches[0]!.kickoff;
      const relative = dayLabel(first);
      const date = dateOnly.format(new Date(first));
      const heading = /^(Hôm|Ngày)/.test(relative) ? `${relative} · ${date}` : date.charAt(0).toUpperCase() + date.slice(1);
      return <section key={key} className="vlr-day" aria-label={heading}>
        <header className="vlr-day__heading"><h2>{heading}</h2><span>{matches.length} trận</span></header>
        <div className="vlr-fixtures">
          {matches.map(match => <ValorantMatchCard key={match.id} match={match} ember={ember} busy={busy}
            selected={selected?.matchId === match.id ? selected.odd : null} amount={amounts[match.id] ?? ''}
            onAmount={value => setAmounts(previous => ({ ...previous, [match.id]: value }))}
            onSelect={odd => setSelected(odd ? { matchId: match.id, odd } : null)}
            onConfirm={() => place(match)} />)}
        </div>
      </section>;
    })}
  </div>;
}

export function ValorantPage() {
  const { league: slug } = useParams();
  const toast = useToast();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: valorantKey, queryFn: ({ signal }) => sportsApi.state(signal, 'valorant'), staleTime: 15_000,
    // In-play prices change every minute on the server: read twice a minute while a match runs.
    refetchInterval: query => (query.state.data?.matches.some(match => match.isLive && match.status === 'open') ? 20_000 : 45_000),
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
  const pending = useMemo(() => openBetsByMatch(state.data?.bets ?? []), [state.data]);
  const group = slug ? groups.find(item => item.slug === slug) : undefined;

  async function place(match: SportsMatch) {
    if (submitting.current || !state.data || selected?.matchId !== match.id) return;
    const book = bettableOdds(match);
    if (!book.length) { toast.error('Trận đã khóa cược.'); return; }
    const odd = selected.odd;
    if (!book.some(item => item.key === odd.key && item.multiplier === odd.multiplier)) {
      setSelected(null);
      toast.error('Hệ số đã đổi. Vui lòng chọn lại cửa cược.');
      return;
    }
    const amount = Number(amounts[match.id]);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > Math.min(state.data.ember, MAX_STAKE)) return;
    const inPlay = matchPhase(match) === 'live';
    submitting.current = true;
    setBusy(true);
    try {
      const result = await sportsApi.placeBet({ operationId: newOperationId(), expectedRevision: state.data.revision }, match.id, odd.key, amount, odd.multiplier);
      setSelected(null);
      setAmounts(previous => ({ ...previous, [match.id]: '' }));
      // In play the server gives a longer price when Polymarket has moved in the player's favour.
      const better = result.bet.multiplier > odd.multiplier ? ` với hệ số tốt hơn ×${formatOdds(result.bet.multiplier)}` : '';
      toast.success(`Đã đặt ${formatEmber(amount)} Ember vào ${pickTitle(odd, match)}${better}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sportsKey }),
        queryClient.invalidateQueries({ queryKey: ['friends', 'cards'] }),
      ]);
      document.getElementById(cardDomId(match.id))?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (error) {
      const moved = error instanceof ApiRequestError && error.code === 'SPORTS_ODDS_CHANGED';
      // In play the form stays open: the refetch below brings the new price into it and the player confirms again.
      if (inPlay && moved) toast.error('Hệ số trong trận vừa đổi. Kiểm tra hệ số mới rồi đặt lại.');
      else {
        toast.error(error instanceof Error ? error.message : 'Không đặt được cược.');
        setSelected(null);
      }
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
      <div className="vlr-room">
        {state.isLoading ? <LoadingCards /> : needsEmber
          ? <div className="vlr-empty"><h2>Nhận Ember khởi đầu</h2><Link to="/friends/cards">Mở Ember Duel</Link></div>
          : <div className="vlr-empty vlr-empty--error"><ErrorState onRetry={() => void state.refetch()} /></div>}
      </div>
    </Page>;
  }

  const waiting = data.bets.filter(bet => betOutcome(bet) === 'open').length;
  const updatedAt = data.feed?.updatedAt ? Date.parse(data.feed.updatedAt) : state.dataUpdatedAt;
  const balance = <div className="vlr-balance" aria-label={`Số dư ${formatEmber(data.ember)} Ember`}><Icon name="coins" size={17} /><strong>{formatEmber(data.ember)}</strong><span>Ember</span></div>;
  if (slug) {
    return <Page {...pageProps} actions={balance}>
      <div className="vlr-room">
        {group
          ? <LeagueRoom key={group.slug} group={group} ember={data.ember} busy={busy} updatedAt={updatedAt} selected={selected} setSelected={setSelected} amounts={amounts} setAmounts={setAmounts} place={match => void place(match)} />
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
        <button type="button" aria-pressed={tab === 'bets'} onClick={() => { setTab('bets'); setSelected(null); }}>Phiếu của tôi <span>{waiting ? `${waiting} chờ` : data.bets.length}</span></button>
        <Link to="/friends/sports/football" className="vlr-tabs__switch">Sang phòng bóng đá<Icon name="chevronRight" size={16} /></Link>
      </nav>
      {tab === 'bets' ? <BetHistory bets={data.bets} /> : <Catalog groups={groups} pending={pending} feed={data.feed} />}
      <Rules />
      <Credit />
    </div>
  </Page>;
}
