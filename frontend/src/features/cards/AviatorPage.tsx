import { useMemo, useState } from 'react';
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
  const [amount, setAmount] = useState('10');
  const [autoCashout, setAutoCashout] = useState('');
  const [busy, setBusy] = useState(false);

  const data = query.data;
  const activeBet = useMemo<AviatorBet | null>(() => data?.bets.find(bet => bet.status === 'open' || bet.status === 'pending') ?? null, [data?.bets]);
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

  async function cashout() {
    if (!data || !activeBet || busy || data.round.phase !== 'running') return;
    setBusy(true);
    try {
      await cardsApi.aviatorCashout(operation(data.revision), activeBet.id, data.round.id);
      await queryClient.invalidateQueries({ queryKey: aviatorKey });
    } catch (error) {
      toast.error(error instanceof ApiRequestError ? error.message : 'Cash out không thành công.');
    } finally { setBusy(false); }
  }

  if (query.isError) return <Page title="Ember Aviator" back="/friends/cards" bell={false} className="aviator-page"><p role="alert" className="form-error">Không tải được vòng chơi. Hãy thử lại.</p></Page>;
  if (query.isLoading || !data) return <Page title="Ember Aviator" subtitle="Cất cánh cùng Ember" back="/friends/cards" bell={false} className="aviator-page"><Skeleton height={260} count={2} /></Page>;

  const round = data.round;
  const multiplier = round.phase === 'waiting' ? 1 : round.phase === 'crashed' ? round.crashMultiplier ?? round.currentMultiplier : round.currentMultiplier;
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
        {activeBet && <div className="aviator-bet"><div><span>Cược của bạn</span><strong>{formatEmber(activeBet.amount)} Ember</strong></div><div><span>Trạng thái</span><strong>{activeBet.status === 'open' ? 'Đang bay' : activeBet.status === 'pending' ? 'Đang xác nhận' : activeBet.status}</strong></div></div>}
        {round.phase === 'waiting' && !activeBet && <div className="aviator-form"><label>Ember<input type="number" min="1" step="1" value={amount} onChange={event => setAmount(event.currentTarget.value)} /></label><label>Auto cash out <small>(tuỳ chọn)</small><input type="number" min="1.01" step="0.01" placeholder="Ví dụ 2.00" value={autoCashout} onChange={event => setAutoCashout(event.currentTarget.value)} /></label><button type="button" className="aviator-action" disabled={busy} onClick={() => void place()}>{busy ? 'Đang đặt…' : 'Đặt cược'}</button></div>}
        {round.phase === 'running' && activeBet?.status === 'open' && <button type="button" className="aviator-action aviator-action--cashout" disabled={busy} onClick={() => void cashout()}>Cash out · {formatMultiplier(multiplier)}</button>}
        {round.phase === 'crashed' && lastBet?.status === 'lost' && <p className="aviator-note">Vòng này đã rơi trước khi bạn cash out.</p>}
        {lastBet?.status === 'cashed_out' && <p className="aviator-note aviator-note--win">Đã nhận {formatEmber(lastBet.payout)} Ember tại {formatMultiplier(lastBet.cashoutMultiplier ?? 1)}.</p>}
      </section>

      <details className="aviator-rules"><summary>Luật chơi và kiểm chứng</summary><p>Đặt cược trong thời gian chờ. Khi máy bay bay, hệ số tăng dần. Cash out trước khi rơi để nhận số Ember đã cược nhân hệ số. Kết quả do máy chủ quyết định, seed hash được công bố trước vòng và seed được mở sau khi vòng kết thúc.</p><p>Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p></details>
    </main>
  </Page>;
}
