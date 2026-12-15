import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import type { AviatorBet } from './aviatorTypes';
import './aviator.css';

const aviatorKey = ['friends', 'cards', 'aviator'] as const;
const formatEmber = (value: number) => value.toLocaleString('vi-VN');
const formatMultiplier = (value: number) => `${value.toFixed(2)}x`;
const balancePill = (ember: number) => <span className="aviator-balance"><strong>{formatEmber(ember)}</strong> Ember</span>;

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

export function AviatorPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: aviatorKey, queryFn: ({ signal }) => cardsApi.aviatorState(signal), refetchInterval: 2_000, staleTime: 0 });
  const history = useQuery({ queryKey: [...aviatorKey, 'history'], queryFn: ({ signal }) => cardsApi.aviatorHistory(signal), staleTime: 5_000, refetchInterval: 10_000 });
  const [amount, setAmount] = useState('10');
  const [autoCashout, setAutoCashout] = useState('');
  const [busy, setBusy] = useState(false);
  const [clientNow, setClientNow] = useState(() => Date.now());

  useEffect(() => {
    if (query.data?.round.phase !== 'running') return undefined;
    const timer = window.setInterval(() => setClientNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [query.data?.round.phase]);

  const data = query.data;
  const activeBets = useMemo<AviatorBet[]>(() => data?.bets.filter(bet => bet.status === 'open' || bet.status === 'pending') ?? [], [data?.bets]);
  const lastBet = data?.bets[data.bets.length - 1] ?? null;
  const remaining = data ? Math.max(0, Date.parse(data.round.phaseEndsAt) - Date.parse(data.round.serverNow)) : 0;
  const countdown = Math.ceil(remaining / 1000);

  async function place() {
    if (!data || busy || data.round.phase !== 'waiting') return;
    const stake = Number(amount);
    const target = autoCashout.trim() ? Number(autoCashout) : null;
    if (!Number.isSafeInteger(stake) || stake < 1 || (target !== null && (!Number.isFinite(target) || target < 1.01))) {
      toast.error('Nhập số Ember và mốc auto cash out hợp lệ.');
      return;
    }
    setBusy(true);
    try {
      await cardsApi.aviatorBet(operation(data.revision), data.round.id, stake, target);
      await queryClient.invalidateQueries({ queryKey: aviatorKey });
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Không đặt được cược.');
    } finally { setBusy(false); }
  }

  async function cashout(bet: AviatorBet) {
    if (!data || busy || data.round.phase !== 'running' || bet.status !== 'open') return;
    setBusy(true);
    try {
      await cardsApi.aviatorCashout(operation(data.revision), bet.id, data.round.id);
      await queryClient.invalidateQueries({ queryKey: aviatorKey });
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Cash out không thành công.');
    } finally { setBusy(false); }
  }

  if (query.isError) return <Page title="Ember Aviator" back="/friends/cards" bell={false} className="aviator-page"><p role="alert" className="form-error">Không tải được vòng chơi. Hãy thử lại.</p></Page>;
  if (query.isLoading || !data) return <Page title="Ember Aviator" subtitle="Cất cánh cùng Ember" back="/friends/cards" bell={false} className="aviator-page"><Skeleton height={260} count={2} /></Page>;

  const round = data.round;
  const serverOffset = Date.parse(round.serverNow) - Date.now();
  const displayNow = clientNow + serverOffset;
  const localElapsed = Math.max(0, (displayNow - Date.parse(round.startAt)) / 1000);
  const crashTimeElapsed = Math.max(0, (Date.parse(round.phaseEndsAt) - Date.parse(round.startAt)) / 1000);
  const localMultiplier = Math.min(Math.exp(0.12 * crashTimeElapsed), Math.max(1, Math.exp(0.12 * localElapsed)));
  const multiplier = round.phase === 'waiting' ? 1 : round.phase === 'crashed' ? round.crashMultiplier ?? round.currentMultiplier : localMultiplier;
  const statusMessage = round.phase === 'waiting' ? `Mở cược trong ${countdown}s` : round.phase === 'running' ? 'Máy bay đang bay' : `Đã rơi tại ${formatMultiplier(multiplier)}`;

  return <Page title="Ember Aviator" subtitle="Cất cánh cùng Ember · server quyết định kết quả" back="/friends/cards" bell={false} className="aviator-page" actions={balancePill(data.ember)}>
    <main className={`aviator-room aviator-room--${round.phase}`}>
      <section className="aviator-stage" aria-live="polite">
        <div className="aviator-stage__orbit" aria-hidden="true" />
        <span className="aviator-stage__label">{statusMessage}</span>
        <strong className="aviator-stage__multiplier">{formatMultiplier(multiplier)}</strong>
        {round.phase === 'running' && <span className="aviator-stage__plane" aria-hidden="true">✈</span>}
        {round.phase === 'crashed' && <span className="aviator-stage__crash">ROUND KẾT THÚC</span>}
      </section>

      <section className="aviator-panel" aria-label="Cược Aviator">
        <div className="aviator-panel__head"><div><span className="eyebrow">Vòng hiện tại</span><strong>#{round.id.slice(-6)}</strong></div><Link to="/friends/cards" className="aviator-back">Ember Duel</Link></div>
        {activeBets.length > 0 && <div className="aviator-bets">{activeBets.map(bet => <div className="aviator-bet" key={bet.id}><div><span>Cược {formatEmber(bet.amount)} Ember</span><strong>{bet.status === 'open' ? 'Đang bay' : 'Đang xác nhận'}</strong></div>{round.phase === 'running' && bet.status === 'open' && <button type="button" className="aviator-action aviator-action--cashout" disabled={busy} onClick={() => void cashout(bet)}>Cash out · {formatMultiplier(multiplier)}</button>}</div>)}</div>}
        {round.phase === 'waiting' && activeBets.length === 0 && <div className="aviator-form"><label>Ember<input type="number" min="1" step="1" value={amount} onChange={event => setAmount(event.currentTarget.value)} /></label><label>Auto cash out <small>(tuỳ chọn)</small><input type="number" min="1.01" step="0.01" placeholder="Ví dụ 2.00" value={autoCashout} onChange={event => setAutoCashout(event.currentTarget.value)} /></label><button type="button" className="aviator-action" disabled={busy} onClick={() => void place()}>{busy ? 'Đang đặt…' : 'Đặt cược'}</button></div>}
        {round.phase === 'crashed' && lastBet?.status === 'lost' && <p className="aviator-note">Vòng này đã rơi trước khi bạn cash out.</p>}
        {lastBet?.status === 'cashed_out' && <p className="aviator-note aviator-note--win">Đã nhận {formatEmber(lastBet.payout)} Ember tại {formatMultiplier(lastBet.cashoutMultiplier ?? 1)}.</p>}
      </section>

      <details className="aviator-rules"><summary>Luật chơi và kiểm chứng</summary><p>Đặt cược trong thời gian chờ. Khi máy bay bay, hệ số tăng dần. Cash out trước khi rơi để nhận số Ember đã cược nhân hệ số. Kết quả do máy chủ quyết định, seed hash được công bố trước vòng và seed được mở sau khi vòng kết thúc.</p><p>Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p></details>
      {history.data?.rounds.length ? <section className="aviator-history" aria-label="Các vòng gần đây"><div className="aviator-history__head"><span className="eyebrow">Lịch sử</span><span>Seed mở sau khi vòng kết thúc</span></div><div className="aviator-history__list">{history.data.rounds.slice(0, 8).map(item => <div className="aviator-history__item" key={item.id}><span>#{item.id.slice(-6)}</span><strong>{formatMultiplier(item.crashMultiplier ?? item.currentMultiplier)}</strong>{item.bets.map(bet => <small key={bet.id}>{bet.status === 'cashed_out' ? `+${formatEmber(bet.payout)} Ember` : 'Thua cược'}</small>)}</div>)}</div></section> : null}
    </main>
  </Page>;
}
