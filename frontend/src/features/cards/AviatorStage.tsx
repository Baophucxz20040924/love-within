import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type { AviatorRound } from './aviatorTypes';
import { GROWTH_RATE, curveAt, flightFrame, formatMultiplier, type FlightFrame, type FlightPhase } from './aviatorFlight';

interface Props {
  round: AviatorRound;
  clockOffset: number;
  /** Coarse phase from the page clock; the canvas itself redraws every frame. */
  phase: FlightPhase;
  reducedMotion: boolean;
  /** Line under the countdown, e.g. a call to bet or the player's placed bet. */
  waitingHint: string;
  children?: ReactNode;
}

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; hue: number }
interface Departure { roundId: string; at: number; x: number; y: number; angle: number }

const PAD = { left: 42, right: 18, top: 28, bottom: 28 };
/** Where the curve meets the plane, as a fraction of the plane box (the rear of the fuselage). */
const ANCHOR = { x: 0.2, y: 0.62 };
const Y_STEPS = [0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000];
const X_STEPS = [2, 5, 10, 15, 30, 60, 120, 300, 600, 1_200];

const niceStep = (range: number, maxTicks: number, steps: number[]) => steps.find(step => range / step <= maxTicks) ?? steps[steps.length - 1];
const axisLabel = (value: number) => `${value < 10 ? value.toFixed(1) : Math.round(value)}x`;

export function AviatorStage({ round, clockOffset, phase, reducedMotion, waitingHint, children }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const planeRef = useRef<HTMLDivElement>(null);
  const multiplierRef = useRef<HTMLElement>(null);
  const countdownRef = useRef<HTMLSpanElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const live = useRef({ round, clockOffset, reducedMotion });
  live.current = { round, clockOffset, reducedMotion };
  const gradientId = useId().replace(/:/g, '');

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
      const { round: current, clockOffset: offset, reducedMotion: still } = live.current;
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
      drawSparks(ctx, sparks);
    };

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
    <div className="avx-stage__center">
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
