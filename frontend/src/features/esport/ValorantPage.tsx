import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { ErrorState, Page } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { sportsApi, sportsKey } from '../sports/api';
import { calculatePayout, formatDay, formatEmber, formatKickoff, formatOdds, matchesSearch, newOperationId } from '../sports/presentation';
import type { SportsBet, SportsMatch, SportsOdd } from '../sports/types';
import { MAX_STAKE, ValorantBetSlip } from './ValorantBetSlip';
import { ValorantMatchDetail } from './ValorantMatchDetail';
import { ValorantMatchRow, matchSearch } from './ValorantMatchRow';
import {
  betOutcome, bettableOdds, competitionOf, dayLabel, groupByLeague, leagueBadge, matchPhase, pickTitle, seriesShortName,
} from './valorantPresentation';
import riotWordmark from './assets/riot-games-wordmark.svg';
import './valorant.css';

const valorantKey = [...sportsKey, 'valorant'] as const;
type Tab = 'live' | 'upcoming' | 'bets';

function betStatus(bet: SportsBet): string {
  if (bet.status === 'won') return `Thắng · nhận ${formatEmber(bet.payout)} Ember`;
  if (bet.status === 'lost') return 'Thua';
  if (bet.status === 'cancelled') return bet.payout ? `Hoàn ${formatEmber(bet.payout)} Ember` : 'Đã hủy';
  return bet.status === 'pending' ? 'Đang xử lý' : 'Chờ kết quả';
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
    <p>Bấm một hệ số để đưa vào phiếu cược, nhập số Ember rồi bấm Đặt cược. Cược trước trận đóng 5 phút trước giờ đấu và mở lại khi trận bắt đầu, lúc đó dùng hệ số LIVE (cập nhật mỗi phút). Phiếu thắng nhận tiền cược nhân hệ số, đã gồm vốn. Phiếu thua mất số Ember đã đặt.</p>
    <p><b>1 / 2:</b> đội thắng series. <b>Thắng map:</b> đội thắng map đó; map không được đá thì hoàn vốn. <b>Tài/Xỉu:</b> tổng số map của hai đội vượt mốc thì Tài, không vượt thì Xỉu. <b>Chấp:</b> cộng mức chấp vào hiệu số map, lớn hơn 0 thì thắng.</p>
    <p>Hệ số tham chiếu giá thị trường dự đoán của Polymarket. Khi Polymarket chưa có giá Tài/Xỉu hay chấp map trước trận, hệ số được tính từ giá thắng series. Cược LIVE được kiểm lại với Polymarket lúc đặt: hệ số giảm thì phải xác nhận lại. Tỉ số round lấy từ vlr.gg. Giờ hiển thị là giờ Việt Nam. Trận không có kết quả sau 14 ngày được hoàn vốn.</p>
  </details>;
}

/** Loading placeholders in the shape of the list: a tab bar, then rows. */
function LoadingRows({ count = 5 }: { count?: number }) {
  return <div className="vlr-skeletons" aria-busy="true" aria-label="Đang tải">
    {Array.from({ length: count }, (_, index) => <div key={index} className="vlr-skeleton" />)}
  </div>;
}

function TicketRow({ bet }: { bet: SportsBet }) {
  const match = bet.match;
  const finished = match && match.status === 'closed' && !match.voided;
  const open = betOutcome(bet) === 'open';
  const body = <>
    <div className="vlr-history__meta">
      {match && <time dateTime={match.kickoff}>Trận {dayLabel(match.kickoff).toLowerCase()} {formatKickoff(match.kickoff)}</time>}
      <span>Đặt {formatDay(bet.createdAt)} {formatKickoff(bet.createdAt)}</span>
    </div>
    <h3>{match ? `${match.homeTeam} – ${match.awayTeam}` : 'Trận đã dọn lịch'}</h3>
    {match?.esport && <span className="vlr-chip">{match.esport.tournament}{match.esport.series ? ` · ${seriesShortName(match.esport.series)}` : ''}</span>}
    <p>{bet.inPlay && <span className="vlr-chip vlr-chip--inplay">LIVE</span>} {match ? pickTitle({ key: bet.pickKey }, match) : bet.pickKey} · {formatOdds(bet.multiplier)} · {formatEmber(bet.amount)} Ember</p>
    {open && <p className="vlr-history__expect">Nếu thắng nhận {formatEmber(calculatePayout(bet.amount, bet.multiplier))} Ember</p>}
    {finished && <p>Kết quả series {match.scoreHome ?? '—'}–{match.scoreAway ?? '—'}{match.esport?.maps?.some(map => map.state === 'done') ? ` (${match.esport.maps.filter(map => map.state === 'done').map(map => `${map.name} ${map.home}–${map.away}`).join(', ')})` : ''}</p>}
    {match && match.status === 'open' && matchPhase(match) === 'live' && <p>LIVE · {match.scoreHome ?? 0}–{match.scoreAway ?? 0}</p>}
    {match && match.status === 'open' && matchPhase(match) === 'ended' && <p>Kết thúc {match.scoreHome ?? 0}–{match.scoreAway ?? 0} · chờ kết quả</p>}
  </>;
  return <article className="vlr-history__row" data-status={bet.status}>
    {open && match ? <Link to={`/friends/sports/valorant${matchSearch(match.id)}`} className="vlr-history__link">{body}</Link> : <div>{body}</div>}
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
      <header className="vlr-group__head"><h2 id="vlr-history-waiting">Đang chờ</h2><span>{waiting.length} phiếu · {formatEmber(staked)} Ember</span></header>
      <div className="vlr-history__list">{waiting.map(bet => <TicketRow key={bet.id} bet={bet} />)}</div>
    </section>}
    {done.length > 0 && <section aria-labelledby="vlr-history-done">
      <header className="vlr-group__head"><h2 id="vlr-history-done">Đã xong</h2><span>{done.length} phiếu</span></header>
      <div className="vlr-history__list">{done.map(bet => <TicketRow key={bet.id} bet={bet} />)}</div>
    </section>}
  </div>;
}

/** Rows of one tab, grouped like 1xBet's championships: competition and series, in the order of their first match. */
function groupRows(matches: readonly SportsMatch[]): { key: string; title: string; hue: number; matches: SportsMatch[] }[] {
  const groups = new Map<string, { key: string; title: string; hue: number; matches: SportsMatch[] }>();
  for (const match of matches) {
    const tournament = competitionOf(match);
    const series = match.esport?.series ?? '';
    const key = `${tournament}|${series}`;
    const group = groups.get(key) ?? { key, title: series ? `${tournament} · ${seriesShortName(series)}` : tournament, hue: leagueBadge(tournament).hue, matches: [] };
    group.matches.push(match);
    groups.set(key, group);
  }
  return [...groups.values()];
}

const hueStyle = (hue: number) => ({ '--vlr-league-hue': hue } as CSSProperties);

export function ValorantPage() {
  const { league: slug } = useParams();
  const [params] = useSearchParams();
  const detailId = params.get('m');
  const toast = useToast();
  const queryClient = useQueryClient();
  const state = useQuery({
    queryKey: valorantKey, queryFn: ({ signal }) => sportsApi.state(signal, 'valorant'), staleTime: 15_000,
    // In-play prices change every minute on the server: read twice a minute while a match runs.
    refetchInterval: query => (query.state.data?.matches.some(match => match.isLive && match.status === 'open') ? 20_000 : 45_000),
  });
  const [tab, setTab] = useState<Tab | null>(null);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<{ matchId: string; odd: SportsOdd } | null>(null);
  const [stake, setStake] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const previousRevision = useRef<number>();

  useEffect(() => {
    if (state.data && previousRevision.current !== state.data.revision) {
      previousRevision.current = state.data.revision;
      void queryClient.invalidateQueries({ queryKey: ['friends', 'cards'] });
    }
  }, [state.data, queryClient]);
  // The match page opens at its top.
  useEffect(() => { if (detailId) window.scrollTo({ top: 0 }); }, [detailId]);

  const matches = useMemo(() => state.data?.matches ?? [], [state.data]);
  // An ended match waiting for its result leaves LIVE (and every list); its match page and tickets still show it.
  const listable = useMemo(() => matches.filter(match => matchPhase(match) !== 'ended'), [matches]);
  const leagues = useMemo(() => groupByLeague(listable), [listable]);
  const league = slug ? leagues.find(item => item.slug === slug) : undefined;
  const scoped = slug ? league?.matches ?? [] : listable;
  const byKickoff = (a: SportsMatch, b: SportsMatch) => Date.parse(a.kickoff) - Date.parse(b.kickoff);
  const live = scoped.filter(match => matchPhase(match) === 'live').sort(byKickoff);
  const upcoming = scoped.filter(match => matchPhase(match) === 'upcoming').sort(byKickoff);
  const activeTab: Tab = tab ?? (live.length ? 'live' : 'upcoming');
  const listed = (activeTab === 'live' ? live : upcoming).filter(match => matchesSearch(match, query));
  const sections = groupRows(listed);
  const detail = detailId ? matches.find(match => match.id === detailId) ?? null : null;
  const selectedMatch = selected ? matches.find(match => match.id === selected.matchId) ?? null : null;
  const waiting = (state.data?.bets ?? []).filter(bet => betOutcome(bet) === 'open').length;

  // A pick whose match left the list (finished, or the feed dropped it) leaves the slip.
  useEffect(() => { if (selected && state.data && !selectedMatch) setSelected(null); }, [selected, selectedMatch, state.data]);

  const pick = useCallback((match: SportsMatch, odd: SportsOdd) => {
    setSelected(previous => (previous?.matchId === match.id && previous.odd.key === odd.key ? null : { matchId: match.id, odd }));
  }, []);
  const reprice = useCallback((odd: SportsOdd) => {
    setSelected(previous => (previous ? { ...previous, odd } : previous));
  }, []);
  const clear = useCallback(() => setSelected(null), []);

  async function place() {
    if (submitting.current || !state.data || !selected || !selectedMatch) return;
    const match = selectedMatch;
    const odd = selected.odd;
    const book = bettableOdds(match);
    if (!book.some(item => item.key === odd.key && item.multiplier === odd.multiplier)) {
      toast.error('Hệ số đã đổi. Kiểm tra lại phiếu cược.');
      return;
    }
    const amount = Number(stake);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > Math.min(state.data.ember, MAX_STAKE)) return;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await sportsApi.placeBet({ operationId: newOperationId(), expectedRevision: state.data.revision }, match.id, odd.key, amount, odd.multiplier);
      setSelected(null);
      setStake('');
      // In play the server gives a longer price when Polymarket has moved in the player's favour.
      const better = result.bet.multiplier > odd.multiplier ? ` với hệ số tốt hơn ${formatOdds(result.bet.multiplier)}` : '';
      toast.success(`Đã đặt ${formatEmber(amount)} Ember vào ${pickTitle(odd, match)}${better}.`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: sportsKey }),
        queryClient.invalidateQueries({ queryKey: ['friends', 'cards'] }),
      ]);
    } catch (error) {
      const moved = error instanceof ApiRequestError && error.code === 'SPORTS_ODDS_CHANGED';
      // The slip stays and explains the change itself once the refetch below brings the new price in, so no toast
      // covers it; any other failure empties the slip and says why.
      if (!moved) {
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
  const pageProps = { title: league ? league.name : 'Valorant', subtitle: 'LIVE và sắp diễn ra', back: '/friends/sports', className: 'vlr-page', width: 'wide' } as const;
  if (!data) {
    const needsEmber = state.error instanceof ApiRequestError && state.error.code === 'CARD_NOT_ONBOARDED';
    return <Page {...pageProps}>
      <div className="vlr-room">
        {state.isLoading ? <LoadingRows /> : needsEmber
          ? <div className="vlr-empty"><h2>Nhận Ember khởi đầu</h2><Link to="/friends/cards">Mở Ember Duel</Link></div>
          : <div className="vlr-empty vlr-empty--error"><ErrorState onRetry={() => void state.refetch()} /></div>}
      </div>
    </Page>;
  }

  const updatedAt = data.feed?.updatedAt ? Date.parse(data.feed.updatedAt) : state.dataUpdatedAt;
  const balance = <div className="vlr-balance" aria-label={`Số dư ${formatEmber(data.ember)} Ember`}><Icon name="coins" size={17} /><strong>{formatEmber(data.ember)}</strong><span>Ember</span></div>;
  const selectedKey = (match: SportsMatch) => (selected?.matchId === match.id ? selected.odd.key : null);

  function list() {
    if (slug && !league) return <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Giải này hiện không có trận mở cược</h2><Link to="/friends/sports/valorant">Xem các giải khác</Link></div>;
    if (!matches.length && data!.feed?.stale) {
      return <div className="vlr-empty vlr-empty--updating" role="status"><Icon name="refresh" /><h2>Đang cập nhật</h2><p>Chưa lấy được giá mới từ Polymarket{data!.feed.updatedAt ? `, lần cuối lúc ${formatKickoff(data!.feed.updatedAt)}` : ''}. Các trận sẽ hiện lại khi có giá, cược không nhận giá cũ.</p></div>;
    }
    if (!sections.length) {
      if (query) return <div className="vlr-empty" role="status"><Icon name="search" /><h2>Không tìm thấy trận</h2></div>;
      return activeTab === 'live'
        ? <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Không có trận LIVE lúc này</h2><button type="button" className="vlr-link" onClick={() => setTab('upcoming')}>Xem trận sắp diễn ra</button></div>
        : <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Chưa có trận mở cược</h2><p>Các trận mới sẽ xuất hiện khi Polymarket có giá.</p></div>;
    }
    return sections.map(section => <section className="vlr-group" key={section.key} style={hueStyle(section.hue)} aria-label={section.title}>
      <header className="vlr-group__head vlr-group__head--columns">
        <h2>{section.title}</h2>
        <span className="vlr-group__cols" aria-hidden="true"><i>1</i><i>2</i><i data-col="over">Tài</i><i data-col="under">Xỉu</i><i data-col="h1">Chấp 1</i><i data-col="h2">Chấp 2</i><i /></span>
      </header>
      {section.matches.map(match => <ValorantMatchRow key={match.id} match={match} selectedKey={selectedKey(match)} busy={busy} onPick={pick} />)}
    </section>);
  }

  return <Page {...pageProps} actions={balance}>
    <div className="vlr-board" data-slip={selected ? 'open' : 'empty'}>
      <div className="vlr-board__main">
        {detailId
          ? detail
            ? <ValorantMatchDetail match={detail} selectedKey={selectedKey(detail)} busy={busy} onPick={pick} />
            : <div className="vlr-empty" role="status"><Icon name="calendar" /><h2>Trận này không còn trong danh sách</h2><Link to={{ search: '' }}>Về danh sách trận</Link></div>
          : <>
            <nav className="vlr-tabs" aria-label="Phòng cược Valorant">
              <button type="button" aria-pressed={activeTab === 'live'} onClick={() => setTab('live')}>{live.length > 0 && <i className="vlr-tabs__dot" aria-hidden="true" />}LIVE <span>{live.length}</span></button>
              <button type="button" aria-pressed={activeTab === 'upcoming'} onClick={() => setTab('upcoming')}>Sắp diễn ra <span>{upcoming.length}</span></button>
              <button type="button" aria-pressed={activeTab === 'bets'} onClick={() => setTab('bets')}>Phiếu của tôi <span title={waiting ? `${waiting} phiếu đang chờ` : undefined}>{waiting || data.bets.length}</span></button>
            </nav>
            {activeTab === 'bets' ? <BetHistory bets={data.bets} /> : <>
              <div className="vlr-toolbar">
                <nav className="vlr-leaguebar" aria-label="Giải đấu">
                  <Link to="/friends/sports/valorant" aria-current={!slug ? 'page' : undefined}>Tất cả <span>{listable.length}</span></Link>
                  {leagues.map(item => <Link key={item.slug} to={`/friends/sports/valorant/${item.slug}`} aria-current={slug === item.slug ? 'page' : undefined} style={hueStyle(leagueBadge(item.name).hue)}>
                    <i aria-hidden="true" />{item.name} <span>{item.matches.length}</span>
                  </Link>)}
                </nav>
                <div className="vlr-search" role="search">
                  <Icon name="search" size={16} />
                  <input type="search" aria-label="Tìm trận" placeholder="Tìm đội…" value={query} onChange={event => setQuery(event.target.value)} />
                </div>
              </div>
              <p className="vlr-room__status"><Icon name="refresh" size={13} />Cập nhật {formatKickoff(new Date(updatedAt).toISOString())} · giờ Việt Nam · <Link to="/friends/sports/football">Sang phòng bóng đá</Link></p>
              {list()}
            </>}
          </>}
        <Rules />
        <Credit />
      </div>
      <ValorantBetSlip match={selectedMatch} odd={selected?.odd ?? null} stake={stake} ember={data.ember} busy={busy}
        onStake={setStake} onClear={clear} onReprice={reprice} onConfirm={() => void place()} />
    </div>
  </Page>;
}
