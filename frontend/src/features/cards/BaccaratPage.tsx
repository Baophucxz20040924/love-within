import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Page } from '../../components/StatusViews';
import { Icon } from '../../components/Icon';
import { Dialog, ChipRail } from './DerbyParts';
import { DragGhost, useBetTable } from './betTable';
import { stakeLabel } from './derbyLogic';
import { cardsApi, cardsKey } from './api';
import { ApiRequestError } from '../../lib/apiClient';
import { useAuth } from '../auth/AuthContext';
import { useCardState } from './useCardGame';
import { BaccaratAudio } from './baccaratAudio';
import type { BaccaratBet, BaccaratHistory, BaccaratRound, BaccaratSpot, BaccaratStakes, BaccaratState } from './baccaratTypes';
import './cards.css';
import './derby.css';
import './baccarat.css';

const spots: BaccaratSpot[] = ['player', 'tie', 'banker', 'playerPair', 'bankerPair'];
const BATCH_DELAY_MS = 300;
const spotInfo: Record<BaccaratSpot, { label: string; payout: string; tone: string }> = {
  player: { label: 'Player', payout: '1 : 1', tone: 'blue' },
  tie: { label: 'Tie', payout: '8 : 1', tone: 'gold' },
  banker: { label: 'Banker', payout: '0,95 : 1', tone: 'red' },
  playerPair: { label: 'Player Pair', payout: '11 : 1', tone: 'purple' },
  bankerPair: { label: 'Banker Pair', payout: '11 : 1', tone: 'purple' },
};
const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const suits = ['♠', '♥', '♦', '♣'];
const money = (value: number) => value.toLocaleString('vi-VN');
const totalStake = (stakes: BaccaratStakes) => Object.values(stakes).reduce((sum, amount) => sum + amount, 0);
function addStakes(base: BaccaratStakes, extra: BaccaratStakes): BaccaratStakes {
  const next = { ...base };
  for (const spot of spots) next[spot] = (next[spot] ?? 0) + (extra[spot] ?? 0);
  return next;
}
function subtractStakes(base: BaccaratStakes, extra: BaccaratStakes): BaccaratStakes {
  const next = { ...base };
  for (const spot of spots) next[spot] = Math.max(0, (next[spot] ?? 0) - (extra[spot] ?? 0));
  return next;
}
const rankOf = (card: number) => ranks[Math.floor(card / 4)] ?? '?';
const suitOf = (card: number) => suits[card % 4] ?? '♠';
const totalOf = (cards: number[]) => cards.reduce((sum, card) => sum + Math.min(Math.floor(card / 4) + 1, 10), 0) % 10;

function PlayingCard({ card, lightning }: { card: number; lightning: boolean }) {
  const red = card % 4 === 1 || card % 4 === 2;
  const rank = rankOf(card);
  const suit = suitOf(card);
  return <span className="bc-playing-card" role="img" data-red={red || undefined} data-lightning={lightning || undefined}
    aria-label={`${rank} ${suit}`}>
    <span className="bc-card__corner" aria-hidden="true"><b>{rank}</b>{suit}</span>
    <span className="bc-card__pip" aria-hidden="true">{suit}</span>
    <span className="bc-card__corner bc-card__corner--opposite" aria-hidden="true"><b>{rank}</b>{suit}</span>
  </span>;
}

function Hand({ side, cards, lightning, winner }: {
  side: 'player' | 'banker';
  cards: number[] | null;
  lightning: BaccaratRound['lightning'];
  winner: BaccaratRound['winner'];
}) {
  const label = spotInfo[side].label;
  const shown = cards ?? [];
  const total = shown.length > 0 ? totalOf(shown) : null;
  return <div className="bc-hand" data-side={side} data-winner={winner === side || undefined} aria-label={label}>
    <header className="bc-hand__name"><span>{label}</span><strong aria-label={total === null ? 'Chưa có điểm' : `${total} điểm`}>{total ?? '—'}</strong></header>
    <div className="bc-cards">
      {[0, 1, 2].map(index => {
        const card = shown[index];
        return <span key={index} className="bc-card-slot" data-extra={index === 2 || undefined}>
          {card !== undefined ? (
            <PlayingCard card={card} lightning={Boolean(lightning?.some(item => item.card === Math.floor(card / 4)))} />
          ) : index < 2 ? <span className="bc-card-back" aria-hidden="true" /> : null}
        </span>;
      })}
    </div>
  </div>;
}

function dealStatus(round: BaccaratRound | undefined, betting: boolean): string {
  if (round?.winner) return 'Kết quả';
  if (betting) return 'Đang nhận cược';
  if (round?.phase !== 'dealing') return 'Đã khóa cược';

  const player = round.player?.length ?? 0;
  const banker = round.banker?.length ?? 0;
  if (banker === 3) return 'Banker rút lá thứ ba';
  if (player === 3) return 'Player rút lá thứ ba';
  if (banker === 2) return 'Đã chia bốn lá đầu';
  if (player === 2) return 'Player nhận lá thứ hai';
  if (banker === 1) return 'Banker nhận lá đầu';
  if (player === 1) return 'Player nhận lá đầu';
  return 'Chuẩn bị chia bài';
}

function RoundPayout({ bets, stake }: { bets: BaccaratBet[]; stake: number }) {
  const settled = bets.filter(bet => bet.status === 'settled');
  const paid = settled.reduce((sum, bet) => sum + bet.payout, 0);
  const ready = settled.reduce((sum, bet) => sum + bet.amount, 0) >= stake;
  const net = paid - stake;
  return <p className="bc-round-payout" role="status" data-win={ready && net > 0 || undefined}>
    {ready ? <>
      <span>Nhận <strong>{money(paid)} Ember</strong></span>
      <span>{net > 0 ? '+' : ''}{money(net)} Ember</span>
    </> : <span>Đang quyết toán cược…</span>}
  </p>;
}

function RoundHistory({ rounds, mine, loading, failed, current }: {
  rounds: BaccaratHistory['rounds'];
  mine: BaccaratHistory['mine'];
  loading: boolean;
  failed: boolean;
  current: BaccaratRound;
}) {
  const [tab, setTab] = useState<'rounds' | 'mine'>('rounds');
  const [selected, setSelected] = useState<BaccaratRound | null>(null);
  const detail = selected?.id === current.id ? current : selected;
  const detailLabel = detail?.winner ? spotInfo[detail.winner].label : null;

  return <aside className="bc-side" aria-label="Lịch sử Baccarat">
    <header className="bc-side__head"><h2>Lịch sử</h2></header>
    <div className="bc-side__tabs" role="group" aria-label="Loại lịch sử">
      <button type="button" onClick={() => setTab('rounds')} aria-pressed={tab === 'rounds'}>Kết quả bàn</button>
      <button type="button" onClick={() => setTab('mine')} aria-pressed={tab === 'mine'}>Cược của tôi</button>
    </div>
    <div className="bc-side__body">
      {loading ? <p>Đang tải lịch sử…</p> : failed ? <p role="status">Chưa tải được lịch sử.</p> : tab === 'rounds' ? (
        rounds.length > 0 ? <ol className="bc-road" aria-label="Kết quả gần nhất">
          {rounds.slice(0, 36).reverse().map(round => round.winner && <li key={round.id}>
            <button type="button" data-side={round.winner} onClick={() => setSelected(round)}
              aria-label={`Vòng ${round.id.slice(-6)} · ${spotInfo[round.winner].label}`}>
              {round.winner === 'player' ? 'P' : round.winner === 'banker' ? 'B' : 'T'}
            </button>
          </li>)}
        </ol> : <p>Chưa có vòng nào kết thúc.</p>
      ) : mine.length > 0 ? <ul className="bc-slip-list">{mine.slice(0, 8).map(slip => {
        const profit = slip.payout - slip.amount;
        return <li key={slip.roundId}>
          <span><strong>{spots.filter(spot => slip.stakes[spot]).map(spot => spotInfo[spot].label).join(' · ')}</strong>
            <small>{money(slip.amount)} Ember · #{slip.roundId.slice(-6)}</small></span>
          <b data-profit={profit > 0 || undefined}>{slip.status === 'settled' ? `${profit > 0 ? '+' : ''}${money(profit)}` : 'Chờ'}</b>
        </li>;
      })}</ul> : <p>Bạn chưa có cược nào.</p>}
    </div>
    <button type="button" className="bc-fair-link" onClick={() => setSelected(current)}>
      Kiểm chứng vòng <span>#{current.id.slice(-6)} ↗</span>
    </button>
    <Dialog open={Boolean(detail)} title={detail ? `Vòng #${detail.id.slice(-6)}` : 'Kiểm chứng vòng'} onClose={() => setSelected(null)}>
      {detail && <div className="bc-fair">
        {detailLabel && <strong>Kết quả · {detailLabel}</strong>}
        <dl>
          <div><dt>Hash đã công bố</dt><dd><code>{detail.fairness.seedCommit}</code></dd></div>
          <div><dt>Seed của vòng</dt><dd>{detail.fairness.serverSeed ? <code>{detail.fairness.serverSeed}</code> : 'Được mở khi có kết quả.'}</dd></div>
        </dl>
      </div>}
    </Dialog>
  </aside>;
}

export function BaccaratPage() {
  const client = useQueryClient();
  const { me } = useAuth();
  const userId = me?.user.id ?? '';
  const account = useCardState();
  const queryKey = ['friends', 'cards', 'baccarat', userId];
  const query = useQuery({
    queryKey, queryFn: ({ signal }) => cardsApi.baccaratState(signal),
    enabled: account.data?.onboarded === true, staleTime: 0, refetchOnWindowFocus: 'always',
    refetchInterval: ({ state }) => {
      const snapshot = state.data?.round;
      if (!snapshot?.nextTransitionAt || state.error) return 2_000;
      const elapsed = Date.now() - state.dataUpdatedAt;
      const untilMark = Date.parse(snapshot.nextTransitionAt) - Date.parse(snapshot.serverNow) - elapsed;
      return Math.max(100, Math.min(3_000, untilMark + 25));
    },
    retry: (count, cause) => !(cause instanceof ApiRequestError && cause.status < 500) && count < 2,
  });
  const data = query.data;
  const round = data?.round;
  const needsOnboarding = account.data?.onboarded === false || (query.error instanceof ApiRequestError && query.error.code === 'CARD_NOT_ONBOARDED');
  const history = useQuery({
    queryKey: [...queryKey, 'history'], queryFn: ({ signal }) => cardsApi.baccaratHistory(signal),
    enabled: Boolean(round) && !needsOnboarding, staleTime: 10_000,
  });
  const refreshHistory = history.refetch;
  useEffect(() => {
    if (round?.winner) void refreshHistory();
  }, [round?.id, round?.winner, refreshHistory]);
  const [chipChoice, setChip] = useState(0);
  const affordable = data?.config.chips.filter(value => value <= data.balance) ?? [];
  const chip = affordable.includes(chipChoice) ? chipChoice : affordable[0] ?? 0;
  const [clock, setClock] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  // Keep chips that are on their way visible and reserved. The API response is
  // serialized below, so the query snapshot can otherwise lag several taps.
  const [pendingStakes, setPendingStakes] = useState<BaccaratStakes>({});
  const pendingRef = useRef<BaccaratStakes>({});
  const nextBatch = useRef<BaccaratStakes>({});
  const batchTimer = useRef<number | undefined>(undefined);
  const pendingGeneration = useRef(0);
  const sending = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const serverNow = round ? Date.parse(round.serverNow) + (clock - query.dataUpdatedAt) : clock;
  const betting = round?.phase === 'betting' && Date.parse(round.lockAt) > serverNow && !query.isError;
  const seconds = round ? Math.max(0, Math.ceil((Date.parse(round.lockAt) - serverNow) / 1000)) : 0;
  const placed = useMemo(() => (data?.bets ?? []).reduce<BaccaratStakes>((sum, bet) => {
    if (bet.status !== 'open' && bet.status !== 'settled') return sum;
    for (const [spot, amount] of Object.entries(bet.stakes)) sum[spot as BaccaratSpot] = (sum[spot as BaccaratSpot] ?? 0) + (amount ?? 0);
    return sum;
  }, {}), [data?.bets]);
  const shownPlaced = useMemo(() => {
    const next = { ...placed };
    for (const spot of spots) next[spot] = (next[spot] ?? 0) + (pendingStakes[spot] ?? 0);
    return next;
  }, [placed, pendingStakes]);
  const staked = totalStake(shownPlaced);
  const repeat = staked === 0 ? data?.lastStakes : null;
  const repeatCost = repeat ? totalStake(repeat) : 0;
  // Bets are queued with fresh revisions, so users can tap or drop several chips without waiting for each response.
  const controlsOpen = betting;
  const betChain = useRef(Promise.resolve());
  const spendable = Math.max(0, (data?.balance ?? 0) - totalStake(pendingStakes));
  const audioRef = useRef<BaccaratAudio | null>(null);
  const cues = useRef<{ roundId: string | null; phase: string | null; cards: number; lightning: number; result: boolean }>({ roundId: null, phase: null, cards: 0, lightning: 0, result: false });
  const table = useBetTable({ roundId: round?.id ?? null, open: Boolean(betting), openBetIds: data?.bets.filter(b => b.status === 'open').map(b => b.id) ?? [], sending: busy,
    dropChip: (spot, value) => place({ [spot]: value } as BaccaratStakes), withdraw: async id => updateBet(() => cardsApi.baccaratWithdraw(id)),
    move: async (operationId, change) => { await updateBet(() => cardsApi.baccaratMove(operationId, round?.id ?? '', change)); }, onError: cause => setError(cause instanceof Error ? cause.message : 'Không thể cập nhật cược.'),
    onSound: kind => { if (kind === 'pick') audioRef.current?.chip(); else if (kind === 'drop') audioRef.current?.placed(); else audioRef.current?.chip(); } });

  useEffect(() => {
    setPendingStakes({});
    return () => {
      pendingGeneration.current += 1;
      pendingRef.current = {};
      nextBatch.current = {};
      window.clearTimeout(batchTimer.current);
      batchTimer.current = undefined;
    };
  }, [round?.id]);

  useEffect(() => {
    const audio = new BaccaratAudio();
    audioRef.current = audio;
    const unlock = () => { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); };
    const onVisibility = () => { if (document.hidden) audio.pause(); else audio.recover(); };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('pointerdown', unlock); document.removeEventListener('keydown', unlock); document.removeEventListener('visibilitychange', onVisibility); audio.dispose(); audioRef.current = null; };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !soundReady || !round) return;
    const cue = cues.current;
    if (cue.roundId !== round.id) Object.assign(cue, { roundId: round.id, phase: null, cards: 0, lightning: 0, result: false });
    const cards = (round.player?.length ?? 0) + (round.banker?.length ?? 0);
    const settledPaid = (data?.bets ?? []).filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0);
    const net = settledPaid - staked;
    const lightning = round.lightning?.length ?? 0;
    if (round.phase === 'locked' && cue.phase === 'betting') audio.lock();
    if (round.phase === 'dealing' && cards > cue.cards) for (let i = cue.cards; i < cards; i += 1) audio.deal(i);
    if (lightning > cue.lightning) for (let i = cue.lightning; i < lightning; i += 1) audio.lightning();
    if (round.phase === 'result' && !cue.result) { audio.reveal(round.winner === 'tie'); if (staked > 0) window.setTimeout(() => (net > 0 ? audio.win() : net < 0 ? audio.lose() : undefined), 300); }
    Object.assign(cue, { phase: round.phase, cards, lightning, result: round.phase === 'result' });
  }, [round, soundReady, staked, data?.bets]);

  async function updateBet(send: () => Promise<BaccaratState>) {
    if (!betting) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const next = await send();
      await client.cancelQueries({ queryKey, exact: true });
      client.setQueryData<BaccaratState>(queryKey, current => {
        if (!current) return next;
        if (current.round.openAt > next.round.openAt || current.revision > next.revision) return current;
        return current.round.id === next.round.id && current.round.serverNow > next.round.serverNow
          ? { ...next, round: current.round } : next;
      });
      void refreshHistory();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chưa cập nhật được cược. Hãy thử lại.');
      void query.refetch();
      throw cause;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function place(stakes: BaccaratStakes) {
    if (!data || !round) return;
    const snapshot = client.getQueryData<BaccaratState>(queryKey) ?? data;
    if (snapshot.round.id !== round.id) return;
    const cost = totalStake(stakes);
    const reserved = totalStake(pendingRef.current);
    if (cost <= 0 || cost + reserved > snapshot.balance) return;
    pendingRef.current = addStakes(pendingRef.current, stakes);
    setPendingStakes(pendingRef.current);
    nextBatch.current = addStakes(nextBatch.current, stakes);
    if (batchTimer.current !== undefined) window.clearTimeout(batchTimer.current);
    const queuedRoundId = round.id;
    const generation = pendingGeneration.current;
    const untilLock = Date.parse(round.lockAt) - serverNow;
    batchTimer.current = window.setTimeout(() => {
      batchTimer.current = undefined;
      betChain.current = betChain.current.then(async () => {
        if (pendingGeneration.current !== generation) return;
        const batch = nextBatch.current;
        nextBatch.current = {};
        if (!totalStake(batch)) return;
        try {
          const latest = client.getQueryData<BaccaratState>(queryKey);
          if (!latest || latest.round.id !== queuedRoundId) return;
          await updateBet(() => cardsApi.baccaratBet({ operationId: crypto.randomUUID(), expectedRevision: latest.revision }, latest.round.id, batch));
        } finally {
          if (pendingGeneration.current === generation) {
            pendingRef.current = subtractStakes(pendingRef.current, batch);
            setPendingStakes(pendingRef.current);
          }
        }
      }).catch(() => undefined);
    }, Math.max(0, Math.min(BATCH_DELAY_MS, untilLock - 150)));
  }

  async function claimStarter() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    try {
      const player = await cardsApi.state();
      const updated = player.onboarded ? player : (await cardsApi.onboard({
        operationId: crypto.randomUUID(), expectedRevision: player.revision,
      })).player;
      client.setQueryData(cardsKey(userId), updated);
      await query.refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Chưa nhận được vốn khởi đầu. Hãy thử lại.');
      void account.refetch();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  if (needsOnboarding || !data || query.isError) {
    const issue = query.error ?? account.error;
    return <Page title="Baccarat Lightning" back="/friends/cards/casino" bell={false} width="wide" className="baccarat-page">
      <section className="bc-entry">
        {needsOnboarding ? <>
          <h2>Nhận Ember để vào bàn</h2>
          <p>Dùng Ember trong bộ khởi đầu để đặt chip ở ván đầu tiên của bạn.</p>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void claimStarter()}>
            {busy ? 'Đang nhận Ember…' : 'Nhận vốn khởi đầu'}
          </button>
          {error && <p role="alert">{error}</p>}
        </> : issue ? <>
          <h2>Chưa kết nối được với bàn</h2>
          <p role="alert">{issue.message}</p>
          <button type="button" className="btn btn-primary" onClick={() => void (account.data?.onboarded ? query.refetch() : account.refetch())}>Thử lại</button>
        </> : <p role="status">Đang mở bàn Baccarat…</p>}
      </section>
    </Page>;
  }


  return <Page title="Baccarat Lightning" back="/friends/cards/casino" bell={false} width="wide" className="baccarat-page">
    <div className="bc-shell">
      <section className="bc-table" aria-label="Bàn Baccarat">
        <div className="bc-table__status">
          <span className="bc-live" data-open={betting || undefined} aria-live="polite"><i aria-hidden="true" />
            {dealStatus(round, betting)}
          </span>
          <div className="bc-status">
            {betting && <strong className="bc-countdown" data-urgent={seconds <= 3 || undefined}>{seconds}<small> giây</small></strong>}
            {round?.winner && <strong className="bc-result" data-side={round.winner} aria-live="polite">
              {round.winner === 'tie' ? 'Hòa' : `${spotInfo[round.winner].label} thắng`}
            </strong>}
          </div>
          <button type="button" className="bc-help" onClick={() => setHelpOpen(true)}>Cách chơi</button>
        </div>

        <div className="bc-felt" data-phase={round?.phase}>
          <div className="bc-felt__ornament" aria-hidden="true" />
          <div className="bc-felt__brand" aria-hidden="true">
            <span className="bc-felt__rule" /><span className="bc-felt__crest"><Icon name="zap" size={20} /><b>Lightning</b></span>
            <span className="bc-felt__rule" />
          </div>
          <Hand key={`${round?.id}-player`} side="player" cards={round?.player ?? null} lightning={round?.lightning ?? null} winner={round?.winner ?? null} />
          <Hand key={`${round?.id}-banker`} side="banker" cards={round?.banker ?? null} lightning={round?.lightning ?? null} winner={round?.winner ?? null} />
          <div className="bc-lightning" aria-label="Các lá Lightning">
            {round?.lightning?.map((item, index) => (
              <span key={item.card} style={{ animationDelay: `${index * 100}ms` }}>
                {ranks[item.card]} <b>×{item.multiplier}</b>
              </span>
            )) ?? <small>Lightning xuất hiện sau khi khóa cược</small>}
          </div>
        </div>

        <div className="bc-board">
          <div className="bc-spots" aria-label="Các cửa cược">{spots.map(spot => {
            const info = spotInfo[spot];
            const stake = shownPlaced[spot] ?? 0;
            const pair = spot === 'playerPair' ? round?.player : spot === 'bankerPair' ? round?.banker : null;
            const won = Boolean(round?.winner && (round.winner === spot
              || (pair && pair.length >= 2 && Math.floor(pair[0]! / 4) === Math.floor(pair[1]! / 4))));
            return <button key={spot} type="button" data-spot={spot} data-drop-spot={spot} data-drop-over={table.drag?.over === spot || undefined} data-win={won || undefined}
              className={`bc-spot bc-spot--${info.tone}`} disabled={!controlsOpen || (stake <= 0 && (!chip || chip > spendable))}
              onPointerDown={placed[spot] && !pendingStakes[spot] ? table.beginStack(spot, placed[spot]!) : undefined}
              onClick={() => { if (table.clickAllowed(spot)) place({ [spot]: chip }); }}>
              <span className="bc-spot__label">{info.label}</span><b>{info.payout}</b>
              <small className={stake > 0 ? 'has-stake' : undefined}>{stake > 0 ? `${stakeLabel(stake)} Ember` : '—'}</small>
            </button>;
          })}</div>
          <div className="bc-actions">
            <div><p className="bc-board__hint">Chọn chip rồi bấm vào cửa cược</p>
              <ChipRail chips={data.config.chips} value={chip} onChange={setChip} disabledAbove={spendable} onChipDown={betting ? table.beginChip : undefined} />
              <div className="bc-bet-controls" role="group" aria-label="Chỉnh cược">
                <button type="button" disabled={!controlsOpen || !repeatCost || repeatCost > spendable}
                  title="Dùng lại các cửa và số Ember của ván đã cược gần nhất" onClick={() => repeat && place(repeat)}>
                  <Icon name="refresh" size={16} />Đặt lại
                </button>
                <button type="button" disabled={!table.canUndo || totalStake(pendingStakes) > 0} title="Rút lại lần đặt gần nhất trong ván này"
                  onClick={() => void table.undo()}>
                  <Icon name="undo" size={16} />Hoàn tác
                </button>
                <button type="button" disabled={!controlsOpen || !staked || staked > spendable}
                  title="Thêm đúng số Ember đã đặt ở từng cửa" onClick={() => place(shownPlaced)}>
                  <b aria-hidden="true">×2</b>Gấp đôi
                </button>
              </div>
            </div>
            <dl className="bc-balance"><div><dt>Số dư</dt><dd>{money(spendable)} <small>Ember</small></dd></div>
              <div><dt>Cược vòng này</dt><dd>{money(staked)} <small>Ember</small></dd></div></dl>
          </div>
          {round?.winner && staked > 0 && <RoundPayout bets={data.bets} stake={staked} />}
          {error && <p className="bc-error" role="alert">{error}</p>}
          {data.balance < data.config.minBet && <p className="bc-error" role="status">
            Cần ít nhất {money(data.config.minBet)} Ember để đặt cược. <Link to="/friends/cards">Xem nhiệm vụ nhận Ember</Link>
          </p>}
        </div>
      </section>
      <DragGhost drag={table.drag} chips={data.config.chips} />
      {round && <RoundHistory rounds={history.data?.rounds ?? []} mine={history.data?.mine ?? []}
        loading={history.isLoading} failed={history.isError} current={round} />}
    </div>
    <Dialog open={helpOpen} title="Cách chơi Lightning Baccarat" onClose={() => setHelpOpen(false)}>
      <ol className="bc-help-list">
        <li>Chọn chip rồi bấm Player, Banker, Tie hoặc một cửa Đôi.</li>
        <li>Khi còn thời gian cược, Đặt lại dùng các cửa và số tiền của ván đã cược gần nhất. Gấp đôi thêm cùng số Ember vào từng cửa hiện tại. Hoàn tác rút cả lần đặt gần nhất, kể cả khi lần đó gồm nhiều cửa.</li>
        <li>Sau khi khóa cược, bàn tự chia lần lượt Player, Banker, Player, Banker. Át tính 1 điểm, 2 đến 9 tính theo số, 10 và J/Q/K tính 0. Chỉ lấy hàng đơn vị của tổng điểm.</li>
        <li>Nếu một bên có 8 hoặc 9 điểm ở hai lá đầu, cả hai dừng. Nếu không, Player rút lá thứ ba khi có 0–5 điểm. Khi Player dừng, Banker rút với 0–5 điểm. Khi Player rút, Banker rút với 0–2 điểm, hoặc theo điểm lá thứ ba của Player: Banker 3 rút trừ lá 8, Banker 4 rút với 2–7, Banker 5 rút với 4–7, Banker 6 rút với 6–7. Banker 7 dừng.</li>
        <li>Player thắng ăn 1:1, Banker ăn 0,95:1 và Tie ăn 8:1. Nếu hòa, cược Player và Banker hoàn vốn. Cửa Đôi ăn 11:1 nếu hai lá đầu cùng hạng.</li>
        <li>Sau khi khóa cược, bàn công bố các hạng Lightning và hệ số. Hệ số của hạng khớp đầu tiên được nhân vào khoản trả gồm cả vốn của cửa chính thắng. Cửa Đôi trả theo tỷ lệ cố định.</li>
      </ol>
    </Dialog>
  </Page>;
}
