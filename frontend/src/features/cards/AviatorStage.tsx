import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import type { AviatorCashout, AviatorRound } from './aviatorTypes';
import { GROWTH_RATE, curveAt, flightFrame, formatMultiplier, secondsToReach, type FlightFrame, type FlightPhase } from './aviatorFlight';

interface Props {
  round: AviatorRound;
  clockOffset: number;
  /** Coarse phase from the page clock; the canvas itself redraws every frame. */
  phase: FlightPhase;
  reducedMotion: boolean;
  /** Line under the countdown, e.g. a call to bet or the player's placed bet. */
  waitingHint: string;
  /** Everyone who cashed out in this round: each gets a parachute jump and a flag on the curve. */
  cashouts: AviatorCashout[];
  players: number;
  children?: ReactNode;
}

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; hue: number }
interface Departure { roundId: string; at: number; x: number; y: number; angle: number }
interface JumpNodes { root: HTMLDivElement; chute: HTMLDivElement | null; flag: HTMLDivElement | null; cloth: HTMLElement | null }
interface Box { l: number; r: number; t: number; b: number }

const PAD = { left: 42, right: 18, top: 44, bottom: 28 };
/** Parachute descent from the cash out point to the ground, then a short fade. */
const FALL_MS = 2_800;
const FADE_MS = 500;
/** Flag poles grow by one lane at a time until the label clears the others; past the last lane only the dot stays. */
const POLE_BASE = 30;
const LANE_STEP = 22;
const CLOTH_HEIGHT = 20;
/** Label spots in order of preference: taller and taller poles above the curve, then below it. */
const LABEL_SLOTS: ['above' | 'below', number][] = [['above', 0], ['above', 1], ['above', 2], ['above', 3], ['below', 0], ['below', 1]];
/** You first, then friends, then anonymous players get the lowest, clearest spots. */
const placementRank = (cashout: AviatorCashout) => cashout.me ? 0 : cashout.player ? 1 : 2;
/** Where the curve meets the plane, as a fraction of the plane box (the rear of the fuselage). */
const ANCHOR = { x: 0.2, y: 0.62 };
const Y_STEPS = [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000];
const X_STEPS = [2, 5, 10, 15, 30, 60, 120, 300, 600, 1_200];

const niceStep = (range: number, maxTicks: number, steps: number[]) => steps.find(step => range / step <= maxTicks) ?? steps[steps.length - 1];
const axisLabel = (value: number) => `${value < 10 ? value.toFixed(1) : Math.round(value)}x`;

export function AviatorStage({ round, clockOffset, phase, reducedMotion, waitingHint, cashouts, players, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const multiplierRef = useRef<HTMLElement>(null);
  const centreRef = useRef<HTMLDivElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const jumpsRef = useRef(new Map<string, JumpNodes>());
  // Label widths survive re-renders (ref callbacks re-bind the nodes on every render).
  const widthsRef = useRef(new Map<string, number>());
  // When each cash out was first seen. Ones already there when the page opens land instantly.
  const seenRef = useRef<{ roundId: string | null; times: Map<string, number> }>({ roundId: null, times: new Map() });
  const live = useRef({ round, clockOffset, reducedMotion, cashouts });
  live.current = { round, clockOffset, reducedMotion, cashouts };
  const gradientId = useId().replace(/:/g, '');

  useEffect(() => {
    const seen = seenRef.current;
    const firstLook = seen.roundId === null;
    if (seen.roundId !== round.id) {
      seen.roundId = round.id;
      seen.times = new Map();
      widthsRef.current.clear();
    }
    for (const cashout of cashouts) {
      if (!seen.times.has(cashout.id)) seen.times.set(cashout.id, firstLook ? Number.NEGATIVE_INFINITY : performance.now());
    }
  }, [round.id, cashouts]);

  // The root's subtree is mounted when its ref fires, so the parts can be looked up once here.
  const bindJump = (id: string) => (node: HTMLDivElement | null) => {
    const jumps = jumpsRef.current;
    if (!node) { jumps.delete(id); return; }
    jumps.set(id, {
      root: node, chute: node.querySelector<HTMLDivElement>('.avx-jump__chute'), flag: node.querySelector<HTMLDivElement>('.avx-jump__flag'),
      cloth: node.querySelector<HTMLElement>('.avx-jump__cloth'),
    });
  };

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!wrap || !canvas || !ctx) return;
    const size = { width: 0, height: 0, dpr: 1, planeW: 72, planeH: 35 };
    const resize = () => {
      const box = wrap.getBoundingClientRect();
      size.dpr = Math.min(2, window.devicePixelRatio || 1);
      size.width = box.width;
      size.height = box.height;
      canvas.width = Math.round(box.width * size.dpr);
      canvas.height = Math.round(box.height * size.dpr);
      if (planeRef.current) {
        size.planeW = planeRef.current.offsetWidth || size.planeW;
        size.planeH = planeRef.current.offsetHeight || size.planeH;
      }
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    const sparks: Spark[] = [];
    let departure: Departure | null = null;
    let lastFlight: { roundId: string; x: number; y: number; angle: number } | null = null;
    let raf = 0;

    const draw = (time: number) => {
      raf = requestAnimationFrame(draw);
      const { round: current, clockOffset: offset, reducedMotion: still, cashouts: jumpers } = live.current;
      const frame = flightFrame(current, offset);
      paintOverlay(frame);
      const { width: W, height: H, dpr } = size;
      if (!W || !H) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const gx = PAD.left;
      const gy = H - PAD.bottom;
      const pw = Math.max(1, W - PAD.left - PAD.right);
      const ph = Math.max(1, H - PAD.top - PAD.bottom);
      const flying = frame.phase === 'running' || frame.phase === 'crashed';
      const xMax = Math.max(10, flying ? frame.elapsed / 0.8 : 0);
      const yMax = Math.max(2, flying ? 1 + (frame.curve - 1) / 0.7 : 0);
      const X = (seconds: number) => gx + (seconds / xMax) * pw;
      const Y = (multiplier: number) => gy - ((multiplier - 1) / (yMax - 1)) * ph;

      drawAxes(ctx, { gx, gy, pw, ph, W, xMax, yMax, X, Y });

      let tip = { x: X(0), y: Y(1) };
      let angle = -6;
      if (flying) {
        const end = frame.elapsed;
        const crashed = frame.phase === 'crashed';
        const path = new Path2D();
        path.moveTo(X(0), Y(1));
        const steps = 64;
        for (let i = 1; i <= steps; i++) {
          const s = (end * i) / steps;
          path.lineTo(X(s), Y(i === steps ? frame.curve : curveAt(s)));
        }
        tip = { x: X(end), y: Y(frame.curve) };
        const area = new Path2D(path);
        area.lineTo(tip.x, gy);
        area.lineTo(X(0), gy);
        area.closePath();
        const fill = ctx.createLinearGradient(0, tip.y, 0, gy);
        fill.addColorStop(0, crashed ? 'rgba(255, 77, 94, .26)' : 'rgba(255, 122, 26, .38)');
        fill.addColorStop(1, crashed ? 'rgba(255, 77, 94, 0)' : 'rgba(255, 122, 26, 0)');
        ctx.fillStyle = fill;
        ctx.fill(area);
        const stroke = ctx.createLinearGradient(X(0), 0, Math.max(X(0) + 1, tip.x), 0);
        stroke.addColorStop(0, crashed ? '#8f2f3f' : '#ffd36b');
        stroke.addColorStop(1, crashed ? '#ff4d5e' : '#ff6a1f');
        ctx.save();
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = stroke;
        ctx.shadowColor = crashed ? 'rgba(255, 77, 94, .5)' : 'rgba(255, 106, 31, .65)';
        ctx.shadowBlur = 16;
        ctx.stroke(path);
        ctx.restore();
        // Slope of the drawn curve in screen space, so the plane noses along it.
        const slope = (GROWTH_RATE * frame.curve * (ph / (yMax - 1))) / (pw / xMax);
        angle = Math.max(-38, Math.min(-4, (-Math.atan(slope) * 180) / Math.PI));
        if (!crashed) {
          const glow = ctx.createRadialGradient(tip.x, tip.y, 0, tip.x, tip.y, 26);
          glow.addColorStop(0, 'rgba(255, 220, 140, .85)');
          glow.addColorStop(1, 'rgba(255, 140, 40, 0)');
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(tip.x, tip.y, 26, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Plane placement: parked at the origin, flying at the curve tip, or leaving after a crash.
      const plane = planeRef.current;
      let planeX = tip.x;
      let planeY = tip.y;
      let opacity = 1;
      if (frame.phase === 'running') {
        if (!still) {
          planeY += Math.sin(time / 240) * 2.2;
          angle += Math.sin(time / 410) * 1.4;
        }
        lastFlight = { roundId: current.id, x: planeX, y: planeY, angle };
        departure = null;
        if (!still) emitSparks(sparks, planeX, planeY);
      } else if (frame.phase === 'crashed') {
        if (lastFlight?.roundId === current.id && !departure) departure = { roundId: current.id, at: time, x: lastFlight.x, y: lastFlight.y, angle: lastFlight.angle };
        if (departure?.roundId === current.id && !still) {
          const p = Math.min(1, (time - departure.at) / 900);
          const ease = p * p;
          planeX = departure.x + (W + 140 - departure.x) * ease;
          planeY = departure.y - (departure.y + 120) * ease * 0.55;
          angle = departure.angle - 12 * ease;
          opacity = p >= 1 ? 0 : 1;
        } else {
          opacity = 0;
        }
      } else if (frame.phase === 'waiting') {
        planeX = X(0) + 6;
        planeY = Y(1) - 2 + (still ? 0 : Math.sin(time / 380) * 1.6);
        angle = -6;
      } else {
        opacity = 0;
      }
      if (plane) {
        plane.style.opacity = String(opacity);
        plane.style.transform = `translate3d(${planeX - size.planeW * ANCHOR.x}px, ${planeY - size.planeH * ANCHOR.y}px, 0) rotate(${angle}deg)`;
      }
      placeJumpers(jumpers, { flying, frame, X, Y, gy, time, still });
      drawSparks(ctx, sparks);
    };

    /**
     * Each cash out keeps a flag where it happened on the curve (its multiplier in data space, so it
     * follows the axes as they rescale). A parachutist drops from that point when it is first seen.
     */
    function placeJumpers(list: AviatorCashout[], at: { flying: boolean; frame: FlightFrame; X: (s: number) => number; Y: (m: number) => number; gy: number; time: number; still: boolean }) {
      // Pass 1: anchor every flag on the curve. The anchor dots and the big centre number are obstacles.
      const anchors: { cashout: AviatorCashout; nodes: JumpNodes; x: number; y: number }[] = [];
      for (const cashout of list) {
        const nodes = jumpsRef.current.get(cashout.id);
        if (!nodes) continue;
        if (!at.flying) { nodes.root.style.opacity = '0'; continue; }
        // A snapshot can be slightly ahead of the local curve; never place a flag past the plane.
        const multiplier = Math.min(cashout.multiplier, at.frame.curve);
        const x = at.X(Math.min(secondsToReach(multiplier), at.frame.elapsed));
        const y = at.Y(multiplier);
        nodes.root.style.opacity = '1';
        nodes.root.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        anchors.push({ cashout, nodes, x, y });
      }
      const placed: Box[] = anchors.map(({ x, y }) => ({ l: x - 6, r: x + 6, t: y - 6, b: y + 6 }));
      const centre = centreBox(at.time);
      if (centre) placed.push(centre);

      // Pass 2: labels, you first, then friends, then anonymous players. Try taller poles above the
      // curve, then below it; with no room left only the dot stays.
      anchors.sort((a, b) => placementRank(a.cashout) - placementRank(b.cashout) || a.cashout.multiplier - b.cashout.multiplier);
      for (const { cashout, nodes, x, y } of anchors) {
        // Measured once while the label is shown; it never changes for a given cash out.
        let measured = widthsRef.current.get(cashout.id) ?? 0;
        if (!measured && nodes.cloth) {
          measured = nodes.cloth.offsetWidth;
          if (measured) widthsRef.current.set(cashout.id, measured);
        }
        const width = (measured || 80) + 6;
        let slot = 'tucked';
        for (const [side, lane] of LABEL_SLOTS) {
          const top = side === 'above' ? y - (POLE_BASE + lane * LANE_STEP) : y + (POLE_BASE - CLOTH_HEIGHT) + lane * LANE_STEP;
          const box = { l: x - 2, r: x + width, t: top - 2, b: top + CLOTH_HEIGHT + 2 };
          if (placed.some(other => box.l < other.r && box.r > other.l && box.t < other.b && box.b > other.t)) continue;
          placed.push(box);
          slot = `${side}-${lane}`;
          break;
        }
        if (nodes.flag && nodes.flag.dataset.slot !== slot) {
          nodes.flag.dataset.slot = slot;
          const [side, lane] = slot.split('-');
          nodes.flag.style.setProperty('--lane', lane ?? '0');
          nodes.flag.classList.toggle('is-below', side === 'below');
          nodes.flag.classList.toggle('is-tucked', slot === 'tucked');
        }
      }

      for (const { cashout, nodes, y } of anchors) {

        if (nodes.chute) {
          const since = at.time - (seenRef.current.times.get(cashout.id) ?? Number.NEGATIVE_INFINITY);
          if (at.still || since >= FALL_MS + FADE_MS) {
            nodes.chute.style.opacity = '0';
          } else {
            const p = Math.min(1, since / FALL_MS);
            // Quick drop as the canopy opens, then a steady glide drifting back behind the plane.
            const fall = (at.gy - y) * (p < 0.12 ? (p / 0.12) * 0.18 : 0.18 + ((p - 0.12) / 0.88) * 0.82);
            nodes.chute.style.opacity = String(since <= FALL_MS ? 1 : 1 - (since - FALL_MS) / FADE_MS);
            nodes.chute.style.transform = `translate3d(${-42 * p}px, ${fall}px, 0)`;
          }
        }
      }
    }

    // The big number in the middle, measured a few times a second (its width only changes with digits).
    const centre: { at: number; box: Box | null } = { at: Number.NEGATIVE_INFINITY, box: null };
    function centreBox(time: number): Box | null {
      if (time - centre.at < 250) return centre.box;
      centre.at = time;
      const child = centreRef.current?.firstElementChild as HTMLElement | null | undefined;
      centre.box = child && child.offsetWidth
        ? { l: child.offsetLeft - 4, r: child.offsetLeft + child.offsetWidth + 4, t: child.offsetTop - 2, b: child.offsetTop + child.offsetHeight + 2 }
        : null;
      return centre.box;
    }

    function paintOverlay(frame: FlightFrame) {
      if (multiplierRef.current && frame.phase === 'running') multiplierRef.current.textContent = formatMultiplier(frame.multiplier);
      if (countdownRef.current) countdownRef.current.textContent = `${(frame.remainingMs / 1000).toFixed(1)}s`;
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${Math.min(1, frame.remainingMs / frame.totalWaitMs)})`;
    }

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, []);

  const crash = round.crashMultiplier ?? round.currentMultiplier;
  return <div ref={wrapRef} className={`avx-stage avx-stage--${phase}`}>
    <canvas ref={canvasRef} className="avx-stage__canvas" aria-hidden="true" />
    <div ref={planeRef} className="avx-plane" aria-hidden="true"><PlaneArt id={gradientId} /></div>
    <div className="avx-jumps" aria-hidden="true">
      {cashouts.map(cashout => {
        const tone = cashout.me ? 'me' : cashout.player ? 'friend' : 'anon';
        const name = cashout.me ? 'Bạn' : cashout.player?.displayName ?? null;
        return <div key={cashout.id} ref={bindJump(cashout.id)} className={`avx-jump avx-jump--${tone}`}>
          <div className="avx-jump__chute"><ParachuteArt tone={tone} /></div>
          <div className="avx-jump__flag">
            <span className="avx-jump__dot" />
            <span className="avx-jump__pole" />
            <span className="avx-jump__cloth">
              {name && <span className="avx-jump__avatar">{cashout.player?.avatarUrl ? <img src={cashout.player.avatarUrl} alt="" /> : name.slice(0, 1).toUpperCase()}</span>}
              {name && <span className="avx-jump__name">{name}</span>}
              <b>{formatMultiplier(cashout.multiplier)}</b>
            </span>
          </div>
        </div>;
      })}
    </div>
    {(phase === 'waiting' || phase === 'running' || phase === 'crashed') && players > 0 && <span className="avx-stage__crowd">
      <Icon name="users" size={14} />{players} người chơi{cashouts.length > 0 ? ` · ${cashouts.length} đã nhảy dù` : ''}
    </span>}
    <div ref={centreRef} className="avx-stage__center">
      {phase === 'waiting' && <div className="avx-stage__waiting">
        <span className="avx-stage__caption">Vòng mới cất cánh sau</span>
        <strong className="avx-stage__countdown"><span ref={countdownRef}>0.0s</span></strong>
        <span className="avx-stage__progress"><span ref={progressRef} /></span>
        <span className="avx-stage__hint">{waitingHint}</span>
      </div>}
      {phase === 'running' && <strong ref={multiplierRef} className="avx-stage__multiplier">{formatMultiplier(1)}</strong>}
      {phase === 'crashed' && <div className="avx-stage__crash">
        <span className="avx-stage__caption">Máy bay đã rơi</span>
        <strong className="avx-stage__multiplier">{formatMultiplier(crash)}</strong>
      </div>}
      {phase === 'preparing' && <div className="avx-stage__preparing">
        <span className="avx-stage__spinner" aria-hidden="true" />
        <span className="avx-stage__caption">Đang chuẩn bị vòng mới…</span>
      </div>}
    </div>
    {children}
  </div>;
}

interface Axes {
  gx: number; gy: number; pw: number; ph: number; W: number; xMax: number; yMax: number;
  X: (seconds: number) => number; Y: (multiplier: number) => number;
}

function drawAxes(ctx: CanvasRenderingContext2D, { gx, gy, ph, W, xMax, yMax, X, Y }: Axes) {
  ctx.save();
  ctx.font = '600 10px "Be Vietnam Pro", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const yStep = niceStep(yMax - 1, 4, Y_STEPS);
  ctx.setLineDash([3, 6]);
  ctx.lineWidth = 1;
  for (let value = 1 + yStep; value < yMax - yStep * 0.15; value += yStep) {
    const y = Y(value);
    ctx.strokeStyle = 'rgba(160, 178, 220, .12)';
    ctx.beginPath();
    ctx.moveTo(gx, y);
    ctx.lineTo(W - PAD.right, y);
    ctx.stroke();
    ctx.fillStyle = 'rgba(176, 190, 224, .62)';
    ctx.textAlign = 'right';
    ctx.fillText(axisLabel(value), gx - 8, y);
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(160, 178, 220, .28)';
  ctx.beginPath();
  ctx.moveTo(gx, gy - ph);
  ctx.lineTo(gx, gy);
  ctx.lineTo(W - PAD.right, gy);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xStep = niceStep(xMax, 5, X_STEPS);
  for (let seconds = xStep; seconds < xMax - xStep * 0.15; seconds += xStep) {
    const x = X(seconds);
    ctx.fillStyle = 'rgba(176, 190, 224, .42)';
    ctx.beginPath();
    ctx.arc(x, gy, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(176, 190, 224, .62)';
    ctx.fillText(`${seconds}s`, x, gy + 8);
  }
  ctx.restore();
}

function emitSparks(sparks: Spark[], x: number, y: number) {
  for (let i = 0; i < 2 && sparks.length < 140; i++) {
    sparks.push({
      x: x - 4 + Math.random() * 6, y: y - 2 + Math.random() * 5,
      vx: -0.7 - Math.random() * 1.6, vy: 0.15 + Math.random() * 0.75,
      life: 0, max: 34 + Math.random() * 40, size: 1.2 + Math.random() * 2.2, hue: 18 + Math.random() * 26,
    });
  }
}

function drawSparks(ctx: CanvasRenderingContext2D, sparks: Spark[]) {
  if (!sparks.length) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = sparks.length - 1; i >= 0; i--) {
    const spark = sparks[i];
    spark.life += 1;
    spark.x += spark.vx;
    spark.y += spark.vy;
    spark.vy += 0.012;
    if (spark.life >= spark.max) {
      sparks.splice(i, 1);
      continue;
    }
    const fade = 1 - spark.life / spark.max;
    ctx.fillStyle = `hsla(${spark.hue}, 100%, ${55 + fade * 20}%, ${fade * 0.85})`;
    ctx.beginPath();
    ctx.arc(spark.x, spark.y, spark.size * (0.5 + fade * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A small skydiver under a scalloped canopy; colour follows who jumped (you, a friend, someone else). */
function ParachuteArt({ tone }: { tone: 'me' | 'friend' | 'anon' }) {
  return <svg viewBox="0 0 40 54" width="100%" height="100%" className={`avx-chute avx-chute--${tone}`}>
    <path className="avx-chute__canopy" d="M2 17C2 6.5 10 1.5 20 1.5S38 6.5 38 17c-2.6-2.6-6.4-2.6-9 0-2.6-2.6-6.4-2.6-9 0-2.6-2.6-6.4-2.6-9 0-2.6-2.6-6.4-2.6-9 0Z" />
    <path className="avx-chute__panels" d="M11 17C11 9 15 3 20 1.5M29 17c0-8-4-14-9-15.5" fill="none" strokeWidth="1.6" />
    <path className="avx-chute__lines" d="M2.5 17 19 37M11 17l8.4 20M29 17l-8.4 20M37.5 17 21 37" fill="none" strokeWidth=".8" />
    <circle className="avx-chute__body" cx="20" cy="39.5" r="3.1" />
    <path className="avx-chute__body" d="M17.2 43.2h5.6l.9 5.6h-2.3l-1.4-3-1.4 3h-2.3Z" />
    <path className="avx-chute__lines" d="M17.4 44.2 14.6 41M22.6 44.2l2.8-3.2" fill="none" strokeWidth="1.3" strokeLinecap="round" />
  </svg>;
}

/** An original ember jet: swept wings, warm fuselage and a flickering exhaust. */
function PlaneArt({ id }: { id: string }) {
  return <svg viewBox="0 0 132 64" width="100%" height="100%">
    <defs>
      <linearGradient id={`${id}-body`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#ffe3a1" />
        <stop offset=".45" stopColor="#ff9a3c" />
        <stop offset="1" stopColor="#e2471b" />
      </linearGradient>
      <linearGradient id={`${id}-flame`} x1="1" y1="0" x2="0" y2="0">
        <stop offset="0" stopColor="#fff6c8" />
        <stop offset=".35" stopColor="#ffb13b" />
        <stop offset="1" stopColor="#ff5a1f" stopOpacity="0" />
      </linearGradient>
    </defs>
    <path className="avx-plane__flame" d="M31 31.5C19 26 7 29.5 0 34c7 4.5 19 7.5 31 2.5Z" fill={`url(#${id}-flame)`} />
    <path d="M70 30 56 9h9l22 20Z" fill="#b93a12" />
    <path d="M34 34 25 14h8.5l15 17Z" fill="#b93a12" />
    <path d="M30 36c12-10 52-12 82-9 8 1 14 4 16 7-2 3-8 5-16 6-30 2-66 2-82-4Z" fill={`url(#${id}-body)`} />
    <path d="M44 33.5c22-3.5 48-4 74-1.5" stroke="#fff4d6" strokeOpacity=".55" strokeWidth="1.4" fill="none" strokeLinecap="round" />
    <path d="M101 28.5c6-1 12.5.2 17 2.6l-14 1.4Z" fill="#14213d" />
    <path d="M104 29.4c3-.3 6 .2 8.5 1.1" stroke="#9fd8ff" strokeOpacity=".8" strokeWidth="1" fill="none" strokeLinecap="round" />
    <path d="M36 37.5 26 47h8.5l14-8.5Z" fill="#d4521a" />
    <path d="M67 38 49 59h10l29-21Z" fill="#f06a22" />
    <path d="M67 38 49 59h4l20-21Z" fill="#ffd08a" fillOpacity=".55" />
  </svg>;
}
