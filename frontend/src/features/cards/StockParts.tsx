import { useId, type PointerEvent as ReactPointerEvent } from 'react';
import { TIER_LABEL, changePct, formatEmber, formatPct, formatPrice, priceAt, signedEmber, toneOf } from './stockLogic';
import { stakeLabel } from './derbyLogic';
import type { StockMine, StockNews, StockSession, StockSide, StockTier } from './stockTypes';

/** The chart's drawing box; the line keeps a strip on the right for the price tag. */
const W = 1000;
const H = 400;
const PLOT_W = 880;
const CANDLE_POINTS = 10;

interface PriceChartProps {
  points: readonly number[];
  /** Where the chart is along the path, in points (fractional between two points). */
  at: number;
  steps: number;
  open: number;
  news: StockNews | null;
  candles: boolean;
  /** Before the session: last session's path, faded. */
  ghost?: readonly number[] | null;
  closed: boolean;
}

/**
 * The session's price as a line (or candles of ten points), green above the open and red below, with the open as a
 * dashed line and the price tag following the line's head. The y range only widens as the price reaches new highs and
 * lows, so the line never jumps.
 */
export function PriceChart({ points, at, steps, open, news, candles, ghost, closed }: PriceChartProps) {
  const id = useId().replace(/:/g, '');
  const live = points.length > 0;
  const shown = live ? points.slice(0, Math.floor(at) + 1) : [];
  const head = live ? priceAt(points, at) : open;
  const path = live ? [...shown, ...(at > shown.length - 1 ? [head] : [])] : (ghost ?? []);
  const xs = (index: number) => (index / steps) * PLOT_W;
  const values = path.length ? [...path, open] : [open];
  let low = Math.min(...values);
  let high = Math.max(...values);
  const floorSpan = open * 0.04;
  if (high - low < floorSpan) { const mid = (high + low) / 2; low = mid - floorSpan / 2; high = mid + floorSpan / 2; }
  const pad = (high - low) * 0.14;
  low -= pad;
  high += pad;
  const y = (price: number) => H - ((price - low) / (high - low)) * H;
  const baseY = y(open);
  const headX = live ? xs(Math.min(at, steps)) : 0;
  const line = path.map((price, index) => `${index ? 'L' : 'M'}${(index === path.length - 1 && live ? headX : xs(index)).toFixed(1)} ${y(price).toFixed(1)}`).join(' ');
  const area = path.length ? `${line} L${(live ? headX : xs(path.length - 1)).toFixed(1)} ${baseY.toFixed(1)} L0 ${baseY.toFixed(1)} Z` : '';
  const grid = [0.2, 0.4, 0.6, 0.8].map(share => low + (high - low) * (1 - share));
  const tone = toneOf(head, open);
  const percent = (value: number, of: number) => `${((value / of) * 100).toFixed(3)}%`;

  const groups: { x: number; o: number; c: number; h: number; l: number }[] = [];
  if (candles && live) {
    for (let start = 0; start < steps && start <= at; start += CANDLE_POINTS) {
      const end = Math.min(start + CANDLE_POINTS, at);
      const slice = path.slice(start, Math.floor(end) + 1).concat(end > Math.floor(end) ? [head] : []);
      if (slice.length < 2) continue;
      groups.push({ x: xs(start + CANDLE_POINTS / 2), o: slice[0]!, c: slice[slice.length - 1]!, h: Math.max(...slice), l: Math.min(...slice) });
    }
  }
  const newsShown = live && news && news.step <= at ? news : null;

  return <div className="sk-chart" data-tone={tone} data-live={live || undefined} data-closed={closed || undefined}>
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="sk-chart__svg" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-up`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--sk-up)" stopOpacity=".42" /><stop offset="1" stopColor="var(--sk-up)" stopOpacity=".02" /></linearGradient>
        <linearGradient id={`${id}-down`} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="var(--sk-down)" stopOpacity=".42" /><stop offset="1" stopColor="var(--sk-down)" stopOpacity=".02" /></linearGradient>
        <clipPath id={`${id}-above`}><rect x="0" y="0" width={W} height={Math.max(0, baseY)} /></clipPath>
        <clipPath id={`${id}-below`}><rect x="0" y={baseY} width={W} height={Math.max(0, H - baseY)} /></clipPath>
      </defs>
      {grid.map(price => <line key={price} x1="0" x2={W} y1={y(price)} y2={y(price)} className="sk-chart__grid" vectorEffect="non-scaling-stroke" />)}
      <line x1="0" x2={W} y1={baseY} y2={baseY} className="sk-chart__base" vectorEffect="non-scaling-stroke" />
      {!live && path.length > 1 && <path d={line} className="sk-chart__ghost" vectorEffect="non-scaling-stroke" />}
      {live && !candles && <>
        <path d={area} fill={`url(#${id}-up)`} clipPath={`url(#${id}-above)`} />
        <path d={area} fill={`url(#${id}-down)`} clipPath={`url(#${id}-below)`} />
        <path d={line} className="sk-chart__line is-up" clipPath={`url(#${id}-above)`} vectorEffect="non-scaling-stroke" />
        <path d={line} className="sk-chart__line is-down" clipPath={`url(#${id}-below)`} vectorEffect="non-scaling-stroke" />
      </>}
      {live && candles && groups.map(group => {
        const width = (CANDLE_POINTS / steps) * PLOT_W * 0.62;
        const rising = group.c >= group.o;
        return <g key={group.x} className={rising ? 'sk-candle is-up' : 'sk-candle is-down'}>
          <line x1={group.x} x2={group.x} y1={y(group.h)} y2={y(group.l)} vectorEffect="non-scaling-stroke" />
          <rect x={group.x - width / 2} width={width} y={Math.min(y(group.o), y(group.c))} height={Math.max(2, Math.abs(y(group.o) - y(group.c)))} />
        </g>;
      })}
      {live && <line x1={headX} x2={PLOT_W + 8} y1={y(head)} y2={y(head)} className="sk-chart__track" vectorEffect="non-scaling-stroke" />}
      {newsShown && <line x1={xs(newsShown.step)} x2={xs(newsShown.step)} y1="0" y2={H} className="sk-chart__news" vectorEffect="non-scaling-stroke" />}
    </svg>
    <ul className="sk-chart__axis" aria-hidden="true">
      {grid.map(price => <li key={price} style={{ top: percent(y(price), H) }}>{formatPrice(price)}</li>)}
    </ul>
    <span className="sk-chart__open" style={{ top: percent(baseY, H) }} aria-hidden="true">Mở {formatPrice(open)}</span>
    {newsShown && <span className="sk-chart__flash" data-tone={newsShown.pct > 0 ? 'up' : 'down'} style={{ left: percent(xs(newsShown.step), W) }} aria-hidden="true">
      <SparkIcon size={12} />Tin nóng {newsShown.pct > 0 ? '+' : '−'}{Math.abs(newsShown.pct)}%
    </span>}
    {live && <>
      <span className="sk-chart__head" style={{ left: percent(headX, W), top: percent(y(head), H) }} aria-hidden="true" />
      <span className="sk-chart__tag" data-tone={tone} style={{ top: percent(y(head), H) }} aria-hidden="true">{formatPrice(head)}</span>
    </>}
  </div>;
}

export function SparkIcon({ size = 14 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 4 14h6l-1 8 9-12h-6z" fill="currentColor" /></svg>;
}

export function TierBadge({ tier }: { tier: StockTier }) {
  return <span className="sk-tier" data-tier={tier}>
    <span className="sk-tier__bars" aria-hidden="true"><i /><i /><i /></span>{TIER_LABEL[tier]}
  </span>;
}

interface SideSpotProps {
  side: StockSide;
  placed: number;
  pending: number;
  chip: number;
  disabled: boolean;
  note: string | null;
  /** During the session: what the side's stake is worth at the price on screen. */
  value: number | null;
  outcome: 'win' | 'lose' | 'even' | null;
  onBet: () => void;
  dropOver?: boolean;
  onStackDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** Lên or Xuống: a big spot with the player's stake, and while the session runs, what that stake is worth now. */
export function SideSpot({ side, placed, pending, chip, disabled, note, value, outcome, onBet, dropOver, onStackDown }: SideSpotProps) {
  const staked = placed + pending;
  const name = side === 'up' ? 'Lên' : 'Xuống';
  const valueTone = value === null || !staked ? null : value > staked ? 'up' : value < staked ? 'down' : 'flat';
  return <button type="button" className={`sk-spot sk-spot--${side}`} data-outcome={outcome ?? undefined} disabled={disabled} onClick={onBet}
    data-drop-spot={side} data-drop-over={dropOver || undefined}
    aria-label={`${name}: ${side === 'up' ? 'lãi khi giá tăng' : 'lãi khi giá giảm'}. ${disabled ? note ?? 'Đang khóa' : `Đặt ${formatEmber(chip)} Ember`}${staked ? `. Bạn đã đặt ${formatEmber(staked)} Ember` : ''}${value !== null && staked ? `, lúc này đáng ${formatEmber(value)} Ember` : ''}`}>
    <span className="sk-spot__arrow" aria-hidden="true">{side === 'up' ? '▲' : '▼'}</span>
    <span className="sk-spot__name">{name}</span>
    <span className="sk-spot__rule">{side === 'up' ? 'Giá tăng bao nhiêu % lãi bấy nhiêu' : 'Giá giảm bao nhiêu % lãi bấy nhiêu'}</span>
    <span className={`sk-spot__stake${onStackDown ? ' dby-grab' : ''}`} data-empty={staked === 0 || undefined} onPointerDown={onStackDown}
      title={onStackDown ? 'Kéo sang ô kia để chuyển' : undefined}>
      {staked > 0 ? <><i className="dby-coin" aria-hidden="true" />{stakeLabel(staked)}{pending > 0 && <small> đang gửi</small>}</> : note ?? 'Chưa đặt'}
    </span>
    {value !== null && staked > 0 && <span className="sk-spot__value" data-tone={valueTone ?? undefined}>
      <small>{outcome ? 'Nhận' : 'Lúc này'}</small>{stakeLabel(value)}
    </span>}
  </button>;
}

function Sparkline({ values, open }: { values: readonly number[]; open: number }) {
  if (values.length < 2) return null;
  const low = Math.min(open, ...values);
  const high = Math.max(open, ...values);
  const span = Math.max(1, high - low);
  const y = (value: number) => 22 - ((value - low) / span) * 20;
  const d = values.map((value, index) => `${index ? 'L' : 'M'}${((index / (values.length - 1)) * 56 + 2).toFixed(1)} ${y(value).toFixed(1)}`).join(' ');
  return <svg viewBox="0 0 60 24" className="sk-spark" aria-hidden="true">
    <line x1="2" x2="58" y1={y(open)} y2={y(open)} className="sk-spark__base" />
    <path d={d} />
  </svg>;
}

/** The last sessions, newest first: a small chart and the close in percent. Each opens its seed check. */
export function StockRoad({ rows, onPick }: { rows: readonly StockSession[]; onPick: (id: string) => void }) {
  if (!rows.length) return <p className="dby-muted">Chưa có phiên nào đóng cửa.</p>;
  return <ol className="sk-road" aria-label="Các phiên gần nhất, mới trước">
    {rows.slice(0, 24).map(row => {
      const pct = changePct(row.close, row.open);
      return <li key={row.id}>
        <button type="button" className="sk-road__item" data-tone={toneOf(row.close, row.open)} onClick={() => onPick(row.id)}
          aria-label={`Phiên ${TIER_LABEL[row.tier].toLowerCase()}, đóng cửa ${formatPct(pct)}${row.news ? ', có tin nóng' : ''}. Xem kiểm chứng`}>
          <Sparkline values={row.spark} open={row.open} />
          <b>{formatPct(pct)}</b>
          {row.news && <i className="sk-road__news" aria-hidden="true"><SparkIcon size={10} /></i>}
        </button>
      </li>;
    })}
  </ol>;
}

/** From the last sessions: how many closed up and down, and the biggest moves. */
export function StockStats({ rows }: { rows: readonly StockSession[] }) {
  if (!rows.length) return null;
  const ups = rows.filter(row => row.close > row.open).length;
  const downs = rows.filter(row => row.close < row.open).length;
  const moves = rows.map(row => changePct(row.close, row.open));
  const best = Math.max(...moves);
  const worst = Math.min(...moves);
  const share = (count: number) => `${Math.round((count / rows.length) * 100)}%`;
  return <div className="sk-stats">
    <div className="sb-stats__split" aria-label={`${rows.length} phiên gần nhất: lên ${share(ups)}, xuống ${share(downs)}`}>
      <span className="is-up" style={{ flexGrow: Math.max(ups, 0.5) }}>Lên {share(ups)}</span>
      <span className="is-down" style={{ flexGrow: Math.max(downs, 0.5) }}>Xuống {share(downs)}</span>
    </div>
    <p className="sb-stats__note">{rows.length} phiên gần nhất{best > 0 && <> · tăng mạnh nhất <b className="is-up">{formatPct(best)}</b></>}{worst < 0 && <> · giảm mạnh nhất <b className="is-down">{formatPct(worst)}</b></>}</p>
  </div>;
}

export function StockMineList({ rows, loading, open }: { rows: readonly StockMine[]; loading: boolean; open: number }) {
  if (loading) return <p className="dby-muted">Đang tải…</p>;
  if (!rows.length) return <p className="dby-muted">Bạn chưa đặt lệnh phiên nào.</p>;
  return <ul className="dby-mine">
    {rows.map(row => {
      const net = row.payout - row.amount;
      const tone = !row.settled ? 'open' : net > 0 ? 'won' : net < 0 ? 'lost' : 'even';
      const text = [row.stakes.up ? `Lên ${stakeLabel(row.stakes.up)}` : null, row.stakes.down ? `Xuống ${stakeLabel(row.stakes.down)}` : null].filter(Boolean).join(' · ');
      return <li key={row.roundId} className="dby-mine__row" data-tone={tone}>
        <div>
          <strong>{text}</strong>
          <span>{new Date(row.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}{row.close !== null ? ` · đóng cửa ${formatPct(changePct(row.close, open))}` : ' · đang giao dịch'}</span>
        </div>
        <b>{row.settled ? signedEmber(net) : 'Chờ'}</b>
      </li>;
    })}
  </ul>;
}
