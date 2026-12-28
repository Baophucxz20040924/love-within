import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { multiplierLabel } from './aviaEngine';
import { DECK_ALT, altitudeAt, buildTimeline, counterAt, inWindow, scrollAt, type Held, type Timeline, type TimelineCue, type TimelineObject } from './aviaTimeline';
import type { AviaFlight, AviaMath } from './aviaTypes';

/**
 * Aviator Ember 2 stage: a side-scrolling canvas over the Harbor sea. The plane stays at a third of the width, the
 * world (clouds, sea, objects, islands) scrolls past. Everything drawn comes from the server flight through
 * aviaTimeline.ts; the stage only decides how it looks. Speed is read every frame, so it can change mid-flight.
 */

export class AviaPlaybackCancelled extends Error {
  constructor() { super('cancelled'); this.name = 'AviaPlaybackCancelled'; }
}

export interface AviaPlayOptions {
  bet: number;
  /** Current playback speed (1 = "Đi bộ"). */
  speed: () => number;
  signal: AbortSignal;
  reducedMotion: boolean;
  /** Every cue as the plane passes it (counter, boosters, landing). */
  onCue: (cue: TimelineCue) => void;
}

export interface AviaStageHandle {
  play(flight: AviaFlight, math: Pick<AviaMath, 'laserShots' | 'nitroEvents' | 'magnetEvents'>, options: AviaPlayOptions): Promise<void>;
  /** Plane parked on the carrier, waiting for take-off. */
  idle(): void;
  /** The last frame of a flight, without playing it (first paint after a reload). */
  showFinal(flight: AviaFlight, math: Pick<AviaMath, 'laserShots' | 'nitroEvents' | 'magnetEvents'>, bet: number): void;
}

interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; kind: 'dot' | 'ring' | 'smoke' }
interface Popup { text: string; color: string; born: number; x: number; y: number }

interface Scene {
  timeline: Timeline | null;
  flight: AviaFlight | null;
  bet: number;
  t: number;
  phase0: number;
  cueIndex: number;
  held: Held;
  particles: Particle[];
  popups: Popup[];
  /** Last counter change: +1 up, -1 down, with its time. */
  flash: { dir: number; at: number };
  shake: number;
}

const EMPTY_HELD: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
function mixColor(a: string, b: string, k: number): string {
  const pa = [1, 3, 5].map(i => parseInt(a.slice(i, i + 2), 16));
  const pb = [1, 3, 5].map(i => parseInt(b.slice(i, i + 2), 16));
  return `rgb(${pa.map((v, i) => Math.round(mix(v, pb[i], k))).join(',')})`;
}
/** Day (0), sunset (0.5), night (1). */
function skyColors(phase: number): [string, string] {
  const day: [string, string] = ['#4aa8f0', '#cfeefe'];
  const dusk: [string, string] = ['#3b3f8f', '#ffa36b'];
  const night: [string, string] = ['#07112e', '#25366b'];
  if (phase <= 0.5) { const k = phase / 0.5; return [mixColor(day[0], dusk[0], k), mixColor(day[1], dusk[1], k)]; }
  const k = (phase - 0.5) / 0.5;
  return [mixColor(dusk[0], night[0], k), mixColor(dusk[1], night[1], k)];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const CLOUDS = [[0.1, 0.16, 1], [0.42, 0.1, 0.8], [0.7, 0.22, 1.2], [0.95, 0.13, 0.9], [1.25, 0.26, 0.7], [1.55, 0.08, 1.1]];
const STARS = Array.from({ length: 46 }, (_, i) => [((i * 97) % 100) / 100, ((i * 53) % 47) / 100, (i % 3) + 1]);
const HILLS = [[0.2, 0.9], [0.65, 1.3], [1.1, 0.8], [1.5, 1.1]];

export const AviaStage = forwardRef<AviaStageHandle, { reducedMotion: boolean; calm: boolean }>(function AviaStage({ reducedMotion, calm }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>({ timeline: null, flight: null, bet: 0, t: 0, phase0: 0.08, cueIndex: 0, held: EMPTY_HELD, particles: [], popups: [], flash: { dir: 0, at: -10 }, shake: 0 });
  const size = useRef({ w: 360, h: 240, dpr: 1 });
  const playing = useRef(false);
  const motion = useRef({ reducedMotion, calm });
  motion.current = { reducedMotion, calm };
  const ambient = useRef(0);
  const drawRef = useRef<() => void>(() => {});

  useEffect(() => {
    const wrap = wrapRef.current, canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w: Math.max(240, rect.width), h: Math.max(180, rect.height), dpr };
      canvas.width = Math.round(size.current.w * dpr);
      canvas.height = Math.round(size.current.h * dpr);
      drawRef.current();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Ambient loop while idle or frozen: waves and clouds drift. Throttled, and off on calm devices.
  useEffect(() => {
    let raf = 0, last = performance.now(), frame = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (playing.current) { last = now; return; }
      frame++;
      if (motion.current.calm || motion.current.reducedMotion) { if (frame % 30 !== 0) return; }
      else if (frame % 2 !== 0) return;
      ambient.current += Math.min(0.1, (now - last) / 1000);
      last = now;
      const s = scene.current;
      if (s.particles.length) stepParticles(s, 1 / 30);
      drawRef.current();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  function stepParticles(s: Scene, dt: number) {
    for (const p of s.particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.kind === 'smoke' ? -10 : 260) * dt; p.life -= dt; }
    s.particles = s.particles.filter(p => p.life > 0);
  }

  function burst(s: Scene, x: number, y: number, color: string, count: number, speed = 160, kind: Particle['kind'] = 'dot') {
    const n = motion.current.reducedMotion ? Math.ceil(count / 3) : count;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const v = speed * (0.4 + Math.random() * 0.8);
      s.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (kind === 'smoke' ? 20 : 60), life: 0.5 + Math.random() * 0.5, max: 1, size: kind === 'smoke' ? 10 + Math.random() * 10 : 2 + Math.random() * 3, color, kind });
    }
  }

  const geometry = () => {
    const { w, h } = size.current;
    const scale = Math.min(w / 640, h / 400) * 1.15 + 0.15;
    const seaY = h * 0.76;
    const top = h * 0.13;
    const planeX = w * 0.3;
    const v = Math.max(150, w * 0.34);
    const altY = (alt: number) => seaY - 10 * scale - alt * (seaY - 10 * scale - top);
    return { w, h, scale, seaY, top, planeX, v, altY };
  };

  function draw() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { dpr } = size.current;
    const g = geometry();
    const s = scene.current;
    const tl = s.timeline;
    const t = s.t;
    const scroll = tl ? scrollAt(tl, t) : 0;
    const screenX = (world: number) => g.planeX + (world - scroll) * g.v;
    const phase = Math.min(1, s.phase0 + (tl ? t / 45 : 0));
    const clock = ambient.current + t;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    if (s.shake > 0 && !motion.current.reducedMotion) ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);

    // Sky, sun or moon, stars.
    const [skyTop, skyBottom] = skyColors(phase);
    const sky = ctx.createLinearGradient(0, 0, 0, g.seaY);
    sky.addColorStop(0, skyTop); sky.addColorStop(1, skyBottom);
    ctx.fillStyle = sky;
    ctx.fillRect(-20, -20, g.w + 40, g.seaY + 20);
    if (phase > 0.55) {
      ctx.fillStyle = `rgba(255,255,255,${Math.min(1, (phase - 0.55) * 2.4)})`;
      for (const [x, y, r] of STARS) { ctx.globalAlpha = 0.5 + 0.5 * Math.sin(clock * 2 + x * 40); ctx.fillRect(x * g.w, y * g.seaY, r * 0.8, r * 0.8); }
      ctx.globalAlpha = 1;
    }
    const sunY = g.top + phase * g.seaY * 0.55;
    if (phase < 0.8) {
      ctx.fillStyle = phase < 0.4 ? 'rgba(255,240,180,.95)' : 'rgba(255,170,90,.9)';
      ctx.beginPath(); ctx.arc(g.w * 0.82, sunY, 26 * g.scale, 0, Math.PI * 2); ctx.fill();
    }
    if (phase > 0.6) {
      ctx.fillStyle = `rgba(240,244,255,${(phase - 0.6) * 2.5})`;
      ctx.beginPath(); ctx.arc(g.w * 0.16, g.top + 10 * g.scale, 16 * g.scale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = skyTop;
      ctx.beginPath(); ctx.arc(g.w * 0.16 + 7 * g.scale, g.top + 6 * g.scale, 14 * g.scale, 0, Math.PI * 2); ctx.fill();
    }

    // Clouds (parallax 0.25) and far hills (0.5).
    const span = g.w + 260 * g.scale;
    for (const [bx, by, k] of CLOUDS) {
      const x = (((bx * span - scroll * g.v * 0.25 - ambient.current * 6) % span) + span) % span - 130 * g.scale;
      drawCloud(ctx, x, by * g.seaY + g.top * 0.3, 46 * g.scale * k, phase);
    }
    const hillSpan = g.w * 1.8;
    ctx.fillStyle = phase > 0.6 ? 'rgba(20,32,70,.9)' : mixColor('#5d8fb8', '#3c3d72', Math.min(1, phase * 1.6));
    for (const [bx, k] of HILLS) {
      const x = (((bx * hillSpan - scroll * g.v * 0.5) % hillSpan) + hillSpan) % hillSpan - 120 * g.scale;
      ctx.beginPath();
      ctx.moveTo(x - 90 * k * g.scale, g.seaY);
      ctx.quadraticCurveTo(x, g.seaY - 46 * k * g.scale, x + 90 * k * g.scale, g.seaY);
      ctx.fill();
    }

    // Sea.
    drawSea(ctx, g, scroll, clock, phase);

    // Carrier at the start.
    drawCarrier(ctx, g, screenX(0.12), phase);

    // Islands.
    if (tl) for (const ending of tl.endings) {
      if (ending.islandAt === null) continue;
      let at = ending.islandAt;
      if (ending.islandFrom !== undefined && ending.pullFrom !== undefined && ending.pullTo !== undefined) {
        const k = Math.max(0, Math.min(1, (t - ending.pullFrom) / (ending.pullTo - ending.pullFrom)));
        at = mix(ending.islandFrom, ending.islandAt, k * k * (3 - 2 * k));
      }
      const x = screenX(at);
      if (x > -400 * g.scale && x < g.w + 400 * g.scale) drawIsland(ctx, g, x, ending.end === 'max', phase);
    }

    const planeAlt = tl ? altitudeAt(tl, t) : DECK_ALT;
    const planeY = g.altY(planeAlt);

    // Objects.
    if (tl) for (const object of tl.objects) drawObject(ctx, g, object, screenX, t, planeY, clock);

    // Laser beams.
    if (tl) for (const cue of tl.cues) {
      if (cue.kind !== 'shot' || t < cue.t || t > cue.t + 0.18 || !cue.object) continue;
      const tx = screenX(cue.object.t), ty = g.altY(cue.object.alt);
      ctx.strokeStyle = 'rgba(255,60,90,.95)'; ctx.lineWidth = 3 * g.scale;
      ctx.shadowColor = '#ff3b6b'; ctx.shadowBlur = 12;
      ctx.beginPath(); ctx.moveTo(g.planeX + 26 * g.scale, planeY - 8 * g.scale); ctx.lineTo(tx, ty); ctx.stroke();
      ctx.shadowBlur = 0;
    }
    // Magnet beam toward a sliding island.
    if (tl) for (const ending of tl.endings) {
      if (ending.end !== 'magnet' || ending.pullFrom === undefined || t < ending.pullFrom || t > ending.touch) continue;
      ctx.strokeStyle = 'rgba(150,120,255,.7)'; ctx.lineWidth = 2 * g.scale; ctx.setLineDash([6 * g.scale, 6 * g.scale]);
      ctx.beginPath(); ctx.moveTo(g.planeX, planeY + 10 * g.scale); ctx.lineTo(g.planeX + 40 * g.scale, g.seaY); ctx.stroke(); ctx.setLineDash([]);
    }

    // Plane.
    const slope = tl ? (altitudeAt(tl, t + 0.06) - altitudeAt(tl, t - 0.06)) / 0.12 : 0;
    const sinking = tl && tl.final.end === 'sea' && t > tl.stopAt;
    let angle = Math.max(-0.55, Math.min(0.6, -slope * 0.9));
    if (sinking) angle = 0.6;
    const nitroOn = tl ? inWindow(tl.nitro, t) : false;
    const magnetOn = tl ? inWindow(tl.magnet, t) : false;
    const floatsOn = tl ? inWindow(tl.floats, t) : false;
    drawPlane(ctx, g, planeY, angle, clock, { nitro: nitroOn, magnet: magnetOn, floats: floatsOn, held: s.held, idle: !tl || t < 0.5, sinking: Boolean(sinking) });

    // Water over a sinking plane.
    if (sinking) {
      ctx.fillStyle = phase > 0.6 ? 'rgba(10,30,70,.88)' : 'rgba(20,90,150,.85)';
      ctx.fillRect(0, g.seaY + 2, g.w, g.h - g.seaY);
    }

    // Counter above the plane.
    if (tl && s.flight && !(tl.final.end === 'sea' && t > tl.stopAt + 0.6)) {
      const m100 = counterAt(tl, t);
      drawCounter(ctx, g, planeY, m100, s.bet, t - s.flash.at < 0.5 ? s.flash.dir : 0);
    }

    // Particles and popups.
    for (const p of s.particles) {
      const a = Math.max(0, p.life / p.max);
      if (p.kind === 'smoke') { ctx.fillStyle = `rgba(80,80,90,${a * 0.5})`; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.6 - a), 0, Math.PI * 2); ctx.fill(); continue; }
      if (p.kind === 'ring') { ctx.strokeStyle = p.color; ctx.globalAlpha = a; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, p.size + (1 - a) * 40, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1; continue; }
      ctx.globalAlpha = a; ctx.fillStyle = p.color; ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
    }
    for (const popup of s.popups) {
      const age = t - popup.born;
      if (age < 0 || age > 1.1) continue;
      ctx.globalAlpha = 1 - age / 1.1;
      ctx.font = `900 ${Math.round(20 * g.scale)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4 * g.scale; ctx.strokeStyle = 'rgba(10,20,40,.7)';
      ctx.strokeText(popup.text, popup.x, popup.y - age * 50 * g.scale);
      ctx.fillStyle = popup.color;
      ctx.fillText(popup.text, popup.x, popup.y - age * 50 * g.scale);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }
  drawRef.current = draw;

  /** Visual reaction to a cue: particles, popups, shake. Sound and HUD go through onCue. */
  function react(cue: TimelineCue, previous: number) {
    const s = scene.current;
    const g = geometry();
    const tl = s.timeline;
    if (!tl) return;
    const planeY = g.altY(altitudeAt(tl, cue.t));
    s.held = cue.held;
    if (cue.kind === 'event' && cue.object) {
      const o = cue.object;
      if (o.kind === 'add') { s.popups.push({ text: `+${o.value}`, color: '#7dffb2', born: cue.t, x: g.planeX, y: planeY - 40 * g.scale }); burst(s, g.planeX + 10, planeY, '#9dffc8', 12); }
      else if (o.kind === 'mul') { s.popups.push({ text: `×${o.value}`, color: '#ffd35a', born: cue.t, x: g.planeX, y: planeY - 40 * g.scale }); burst(s, g.planeX + 10, planeY, '#ffe27a', 18, 200); }
      else if (o.kind === 'rocket') {
        if (o.effect === 'hit') { s.popups.push({ text: '÷2', color: '#ff6a6a', born: cue.t, x: g.planeX, y: planeY - 40 * g.scale }); burst(s, g.planeX + 14, planeY, '#ff8a3d', 22, 220); burst(s, g.planeX + 14, planeY, '#555', 6, 60, 'smoke'); s.shake = 9; }
        else if (o.effect === 'shield') { burst(s, g.planeX + 30 * g.scale, planeY, '#7fe7ff', 14, 180); s.popups.push({ text: 'CHẶN', color: '#9ff0ff', born: cue.t, x: g.planeX, y: planeY - 40 * g.scale }); }
      } else {
        const label = o.kind === 'laser' ? 'LASER' : o.kind === 'nitro' ? 'NITRO' : o.kind === 'magnet' ? 'NAM CHÂM' : 'PHAO';
        s.popups.push({ text: label, color: '#d9b8ff', born: cue.t, x: g.planeX, y: planeY - 44 * g.scale });
        burst(s, g.planeX, planeY, '#c9a2ff', 16, 170, 'ring');
      }
      s.flash = { dir: cue.m100 > previous ? 1 : cue.m100 < previous ? -1 : 0, at: cue.t };
    } else if (cue.kind === 'near') {
      s.popups.push({ text: 'HÚT!', color: '#c7b4ff', born: cue.t, x: g.planeX + 24 * g.scale, y: planeY - 62 * g.scale });
      burst(s, g.planeX, planeY, '#b9a4ff', 10);
      s.flash = { dir: 1, at: cue.t };
    } else if (cue.kind === 'shot' && cue.object) {
      const x = g.planeX + 0.42 * g.v, y = g.altY(cue.object.alt);
      burst(s, x, y, '#ff7a3d', 18, 200); burst(s, x, y, '#555', 5, 50, 'smoke');
    } else if (cue.kind === 'bounce') {
      burst(s, g.planeX, g.seaY, '#cfefff', 26, 240); burst(s, g.planeX, g.seaY, '#ffffff', 8, 80, 'ring');
      s.popups.push({ text: 'PHAO CỨU SINH!', color: '#ffb25a', born: cue.t, x: g.planeX, y: g.seaY - 70 * g.scale });
    } else if (cue.kind === 'touch') {
      if (cue.end === 'sea') { burst(s, g.planeX + 10, g.seaY, '#d8f2ff', 34, 260); s.shake = 6; }
      else if (cue.end === 'water') burst(s, g.planeX - 20, g.seaY, '#e6f7ff', 22, 160);
      else { burst(s, g.planeX - 10, planeY + 14 * g.scale, '#d9c08a', 14, 90, 'smoke'); s.shake = 3; }
    } else if (cue.kind === 'magnetPull') {
      s.popups.push({ text: 'NAM CHÂM KÉO ĐẢO!', color: '#c7b4ff', born: cue.t, x: g.planeX + 30 * g.scale, y: planeY - 60 * g.scale });
    }
  }

  function prepare(flight: AviaFlight, math: Pick<AviaMath, 'laserShots' | 'nitroEvents' | 'magnetEvents'>, bet: number) {
    const timeline = buildTimeline(flight, math);
    const s = scene.current;
    s.timeline = timeline; s.flight = flight; s.bet = bet; s.t = 0; s.cueIndex = 0; s.held = EMPTY_HELD; s.particles = []; s.popups = []; s.shake = 0; s.flash = { dir: 0, at: -10 };
    const objects = flight.legs.reduce((sum, leg) => sum + leg.events.length, 0);
    s.phase0 = ((objects * 7 + flight.bet) % 5) / 14;
    return timeline;
  }

  useImperativeHandle(ref, () => ({
    play(flight, math, options) {
      const timeline = prepare(flight, math, options.bet);
      const s = scene.current;
      playing.current = true;
      return new Promise<void>((resolve, reject) => {
        let last = performance.now();
        let raf = 0;
        let previous = 100;
        const finish = (error?: Error) => {
          cancelAnimationFrame(raf);
          options.signal.removeEventListener('abort', onAbort);
          playing.current = false;
          if (error) reject(error); else resolve();
        };
        const onAbort = () => finish(new AviaPlaybackCancelled());
        if (options.signal.aborted) { finish(new AviaPlaybackCancelled()); return; }
        options.signal.addEventListener('abort', onAbort);
        const frame = (now: number) => {
          const dt = Math.min(0.05, (now - last) / 1000);
          last = now;
          const speed = options.speed();
          s.t = Math.min(timeline.duration, s.t + dt * speed);
          while (s.cueIndex < timeline.cues.length && timeline.cues[s.cueIndex].t <= s.t) {
            const cue = timeline.cues[s.cueIndex++];
            react(cue, previous);
            if (cue.kind === 'event' || cue.kind === 'near') previous = cue.m100;
            try { options.onCue(cue); } catch { /* the HUD never stops the flight */ }
          }
          stepParticles(s, dt * speed);
          s.shake = Math.max(0, s.shake - dt * 30);
          draw();
          if (s.t >= timeline.duration) { finish(); return; }
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      });
    },
    idle() {
      const s = scene.current;
      s.timeline = null; s.flight = null; s.t = 0; s.held = EMPTY_HELD; s.particles = []; s.popups = []; s.phase0 = 0.08;
      draw();
    },
    showFinal(flight, math, bet) {
      const timeline = prepare(flight, math, bet);
      const s = scene.current;
      s.t = timeline.duration;
      s.cueIndex = timeline.cues.length;
      s.held = timeline.cues.at(-1)?.held ?? EMPTY_HELD;
      s.popups = [];
      draw();
    },
  }), []);

  return <div ref={wrapRef} className="avia-stage">
    <canvas ref={canvasRef} className="avia-stage__canvas" aria-hidden="true" />
  </div>;
});

type Geometry = { w: number; h: number; scale: number; seaY: number; top: number; planeX: number; v: number; altY: (alt: number) => number };

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, phase: number) {
  ctx.fillStyle = phase > 0.6 ? 'rgba(120,130,170,.35)' : phase > 0.35 ? 'rgba(255,210,190,.75)' : 'rgba(255,255,255,.88)';
  ctx.beginPath();
  ctx.arc(x, y, r * 0.55, 0, Math.PI * 2);
  ctx.arc(x + r * 0.55, y - r * 0.2, r * 0.6, 0, Math.PI * 2);
  ctx.arc(x + r * 1.15, y, r * 0.5, 0, Math.PI * 2);
  ctx.fill();
}

function drawSea(ctx: CanvasRenderingContext2D, g: Geometry, scroll: number, clock: number, phase: number) {
  const sea = ctx.createLinearGradient(0, g.seaY, 0, g.h);
  sea.addColorStop(0, phase > 0.6 ? '#173a6e' : mixColor('#2f8fd0', '#2c5a9a', Math.min(1, phase * 1.6)));
  sea.addColorStop(1, phase > 0.6 ? '#071833' : '#0e3f78');
  ctx.fillStyle = sea;
  ctx.fillRect(-20, g.seaY, g.w + 40, g.h - g.seaY + 20);
  ctx.strokeStyle = phase > 0.6 ? 'rgba(160,190,255,.25)' : 'rgba(255,255,255,.35)';
  ctx.lineWidth = 1.5;
  for (let row = 0; row < 4; row++) {
    const y = g.seaY + 6 + row * (g.h - g.seaY) / 4.2;
    const offset = (scroll * g.v * (0.8 + row * 0.15) + clock * 12) % 60;
    ctx.beginPath();
    for (let x = -60 - offset; x < g.w + 60; x += 60) {
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + 15, y - 4, x + 30, y);
    }
    ctx.stroke();
  }
}

function drawCarrier(ctx: CanvasRenderingContext2D, g: Geometry, x: number, phase: number) {
  if (x < -400 * g.scale) return;
  const s = g.scale, deck = g.altY(DECK_ALT) + 13 * s;
  ctx.fillStyle = phase > 0.6 ? '#2f3a4e' : '#56657a';
  ctx.beginPath();
  ctx.moveTo(x - 150 * s, deck); ctx.lineTo(x + 130 * s, deck); ctx.lineTo(x + 110 * s, g.seaY + 10 * s); ctx.lineTo(x - 130 * s, g.seaY + 10 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = phase > 0.6 ? '#3e4b63' : '#7b8aa0';
  ctx.fillRect(x - 150 * s, deck - 4 * s, 280 * s, 5 * s);
  ctx.fillStyle = phase > 0.6 ? '#273246' : '#46546a';
  ctx.fillRect(x + 50 * s, deck - 36 * s, 34 * s, 32 * s);
  ctx.fillRect(x + 60 * s, deck - 50 * s, 6 * s, 14 * s);
  ctx.fillStyle = '#ffd36a';
  ctx.fillRect(x + 56 * s, deck - 28 * s, 6 * s, 5 * s); ctx.fillRect(x + 70 * s, deck - 28 * s, 6 * s, 5 * s);
  ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.setLineDash([10 * s, 8 * s]); ctx.lineWidth = 1.5 * s;
  ctx.beginPath(); ctx.moveTo(x - 140 * s, deck - 1.5 * s); ctx.lineTo(x + 40 * s, deck - 1.5 * s); ctx.stroke(); ctx.setLineDash([]);
}

function drawIsland(ctx: CanvasRenderingContext2D, g: Geometry, x: number, golden: boolean, phase: number) {
  const s = g.scale, deck = g.altY(DECK_ALT) + 13 * s, halfW = g.v * 0.62;
  ctx.fillStyle = phase > 0.6 ? '#8a7a52' : '#f1d58f';
  ctx.beginPath(); ctx.ellipse(x, g.seaY + 6 * s, halfW + 40 * s, 22 * s, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = phase > 0.6 ? '#2f5a3a' : '#48a35a';
  ctx.beginPath(); ctx.ellipse(x + halfW * 0.4, g.seaY - 4 * s, halfW * 0.5, 16 * s, 0, Math.PI, 0); ctx.fill();
  // Runway on stilts.
  ctx.fillStyle = golden ? '#e7b53a' : phase > 0.6 ? '#6b4b2a' : '#a8743f';
  ctx.fillRect(x - halfW, deck - 3 * s, halfW * 2, 6 * s);
  ctx.fillStyle = phase > 0.6 ? '#4a321b' : '#7a5228';
  for (let px = x - halfW + 10 * s; px < x + halfW; px += 34 * s) ctx.fillRect(px, deck + 3 * s, 4 * s, g.seaY - deck);
  ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.setLineDash([12 * s, 10 * s]); ctx.lineWidth = 1.5 * s;
  ctx.beginPath(); ctx.moveTo(x - halfW + 8 * s, deck); ctx.lineTo(x + halfW - 8 * s, deck); ctx.stroke(); ctx.setLineDash([]);
  // Palm and windsock.
  const px = x + halfW * 0.55, py = g.seaY - 10 * s;
  ctx.strokeStyle = phase > 0.6 ? '#4a3a22' : '#7a5a2e'; ctx.lineWidth = 4 * s;
  ctx.beginPath(); ctx.moveTo(px, py); ctx.quadraticCurveTo(px + 6 * s, py - 30 * s, px - 2 * s, py - 56 * s); ctx.stroke();
  ctx.fillStyle = phase > 0.6 ? '#2c5a34' : '#3fa05a';
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i - 2) * 0.62;
    ctx.beginPath(); ctx.ellipse(px - 2 * s + Math.cos(a) * 16 * s, py - 56 * s + Math.sin(a) * 6 * s, 18 * s, 5 * s, a, 0, Math.PI * 2); ctx.fill();
  }
  const wx = x - halfW + 14 * s;
  ctx.strokeStyle = '#ddd'; ctx.lineWidth = 2 * s;
  ctx.beginPath(); ctx.moveTo(wx, deck - 3 * s); ctx.lineTo(wx, deck - 34 * s); ctx.stroke();
  ctx.fillStyle = '#ff7a2a';
  ctx.beginPath(); ctx.moveTo(wx, deck - 34 * s); ctx.lineTo(wx + 18 * s, deck - 30 * s); ctx.lineTo(wx, deck - 26 * s); ctx.fill();
  if (golden) {
    ctx.fillStyle = 'rgba(255,215,90,.25)';
    ctx.beginPath(); ctx.ellipse(x, deck, halfW + 30 * s, 40 * s, 0, 0, Math.PI * 2); ctx.fill();
  }
}

function drawObject(ctx: CanvasRenderingContext2D, g: Geometry, o: TimelineObject, screenX: (w: number) => number, t: number, planeY: number, clock: number) {
  const s = g.scale;
  // Consumed objects vanish; pulled near objects fly into the plane.
  const consumedAt = o.kind === 'rocket' ? (o.effect === 'shot' ? o.t - 0.42 : o.effect === 'shield' ? o.t - 0.05 : o.t) : o.t;
  if ((!o.near || o.pulled) && t >= consumedAt) return;
  let x = screenX(o.t), y = g.altY(o.alt);
  if (o.near && o.pulled && t > o.t - 0.5) {
    const k = Math.min(1, (t - (o.t - 0.5)) / 0.5);
    x = mix(x, g.planeX, k * k); y = mix(y, planeY, k * k);
  }
  if (x < -60 || x > g.w + 60) return;
  y += Math.sin(clock * 3 + o.t * 5) * 3 * s;
  const r = 17 * s;
  ctx.save();
  if (o.near && !o.pulled) ctx.globalAlpha = 0.72;
  if (o.kind === 'rocket') {
    const wobble = Math.sin(clock * 20 + o.t) * 2 * s;
    ctx.translate(x, y);
    ctx.fillStyle = `rgba(255,${150 + Math.round(Math.random() * 60)},60,.9)`;
    ctx.beginPath(); ctx.moveTo(18 * s, -5 * s); ctx.lineTo(34 * s + wobble, 0); ctx.lineTo(18 * s, 5 * s); ctx.fill();
    ctx.fillStyle = '#e8e8ee';
    roundRect(ctx, -16 * s, -6 * s, 34 * s, 12 * s, 6 * s); ctx.fill();
    ctx.fillStyle = '#e23b3b';
    ctx.beginPath(); ctx.moveTo(-16 * s, -6 * s); ctx.lineTo(-26 * s, 0); ctx.lineTo(-16 * s, 6 * s); ctx.fill();
    ctx.fillRect(10 * s, -10 * s, 6 * s, 20 * s);
  } else if (o.kind === 'add' || o.kind === 'mul') {
    const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.2, x, y, r);
    if (o.kind === 'add') { grad.addColorStop(0, '#d6ffe6'); grad.addColorStop(1, '#22a866'); }
    else { grad.addColorStop(0, '#fff3b8'); grad.addColorStop(1, '#e09a12'); }
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 2 * s; ctx.stroke();
    ctx.fillStyle = o.kind === 'add' ? '#053a20' : '#4a2a00';
    ctx.font = `900 ${Math.round(14 * s)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(o.kind === 'add' ? `+${o.value}` : `×${o.value}`, x, y + 1);
  } else {
    ctx.fillStyle = '#6a3fd0';
    ctx.shadowColor = '#c9a2ff'; ctx.shadowBlur = 14;
    ctx.beginPath(); ctx.arc(x, y, r * 1.05, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#efe2ff'; ctx.lineWidth = 2 * s; ctx.stroke();
    drawBoosterIcon(ctx, o.kind, x, y, s);
  }
  ctx.restore();
}

function drawBoosterIcon(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
  if (kind === 'magnet') {
    ctx.strokeStyle = '#ff5a6a';
    ctx.beginPath(); ctx.arc(0, -1 * s, 7 * s, Math.PI, 0); ctx.lineTo(7 * s, 7 * s); ctx.moveTo(-7 * s, -1 * s); ctx.lineTo(-7 * s, 7 * s); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(-9 * s, 5 * s, 5 * s, 4 * s); ctx.fillRect(4 * s, 5 * s, 5 * s, 4 * s);
  } else if (kind === 'laser') {
    ctx.fillRect(-9 * s, -3 * s, 14 * s, 6 * s); ctx.fillRect(-6 * s, 2 * s, 4 * s, 6 * s);
    ctx.strokeStyle = '#ff5a8a'; ctx.beginPath(); ctx.moveTo(6 * s, 0); ctx.lineTo(11 * s, 0); ctx.stroke();
  } else if (kind === 'nitro') {
    ctx.fillStyle = '#7fe7ff';
    ctx.beginPath(); ctx.moveTo(-2 * s, -10 * s); ctx.lineTo(-7 * s, 2 * s); ctx.lineTo(-1 * s, 2 * s); ctx.lineTo(-3 * s, 10 * s); ctx.lineTo(7 * s, -3 * s); ctx.lineTo(1 * s, -3 * s); ctx.closePath(); ctx.fill();
  } else {
    ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = 4 * s;
    ctx.beginPath(); ctx.arc(0, 0, 7 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4 * s;
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; ctx.beginPath(); ctx.arc(0, 0, 7 * s, a - 0.25, a + 0.25); ctx.stroke(); }
  }
  ctx.restore();
}

function drawPlane(ctx: CanvasRenderingContext2D, g: Geometry, y: number, angle: number, clock: number, state: { nitro: boolean; magnet: boolean; floats: boolean; held: Held; idle: boolean; sinking: boolean }) {
  const s = g.scale;
  ctx.save();
  ctx.translate(g.planeX, y);
  ctx.rotate(angle);
  if (state.nitro) {
    ctx.fillStyle = 'rgba(120,230,255,.18)';
    ctx.beginPath(); ctx.arc(2 * s, 0, 42 * s, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(160,240,255,.8)'; ctx.lineWidth = 2 * s; ctx.stroke();
    const flame = 22 * s + Math.random() * 14 * s;
    const grad = ctx.createLinearGradient(-30 * s - flame, 0, -26 * s, 0);
    grad.addColorStop(0, 'rgba(80,200,255,0)'); grad.addColorStop(1, 'rgba(160,240,255,.95)');
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.moveTo(-26 * s, -5 * s); ctx.lineTo(-26 * s - flame, 0); ctx.lineTo(-26 * s, 5 * s); ctx.fill();
  }
  if (state.magnet) {
    ctx.strokeStyle = 'rgba(190,160,255,.55)'; ctx.lineWidth = 2 * s;
    for (let i = 0; i < 3; i++) { const r = 30 * s + ((clock * 40 + i * 12) % 36) * s; ctx.beginPath(); ctx.arc(0, 0, r, -0.9, 0.9); ctx.stroke(); }
  }
  // Floats (Safe Landing) under the wheels.
  if (state.floats) {
    ctx.fillStyle = '#ffcc33';
    roundRect(ctx, -22 * s, 12 * s, 40 * s, 7 * s, 3.5 * s); ctx.fill();
    ctx.strokeStyle = '#5a4300'; ctx.lineWidth = 1.5 * s;
    ctx.beginPath(); ctx.moveTo(-10 * s, 6 * s); ctx.lineTo(-10 * s, 12 * s); ctx.moveTo(8 * s, 6 * s); ctx.lineTo(8 * s, 12 * s); ctx.stroke();
  } else {
    ctx.strokeStyle = '#333'; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(-2 * s, 6 * s); ctx.lineTo(-6 * s, 13 * s); ctx.moveTo(6 * s, 6 * s); ctx.lineTo(10 * s, 13 * s); ctx.stroke();
    ctx.fillStyle = '#222';
    ctx.beginPath(); ctx.arc(-6 * s, 14 * s, 3.2 * s, 0, Math.PI * 2); ctx.arc(10 * s, 14 * s, 3.2 * s, 0, Math.PI * 2); ctx.fill();
  }
  // Lower wing, fuselage, tail, upper wing.
  ctx.fillStyle = '#c2410c';
  roundRect(ctx, -12 * s, 3 * s, 30 * s, 5 * s, 2.5 * s); ctx.fill();
  const body = ctx.createLinearGradient(0, -8 * s, 0, 8 * s);
  body.addColorStop(0, '#ff9a3d'); body.addColorStop(1, '#d4460f');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-28 * s, -3 * s); ctx.quadraticCurveTo(-10 * s, -9 * s, 18 * s, -7 * s); ctx.quadraticCurveTo(28 * s, -5 * s, 28 * s, 0); ctx.quadraticCurveTo(28 * s, 6 * s, 16 * s, 7 * s); ctx.lineTo(-24 * s, 3 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#b8370b';
  ctx.beginPath(); ctx.moveTo(-28 * s, -3 * s); ctx.lineTo(-34 * s, -15 * s); ctx.lineTo(-24 * s, -14 * s); ctx.lineTo(-18 * s, -4 * s); ctx.fill();
  ctx.fillStyle = '#ffb35a';
  roundRect(ctx, -14 * s, -15 * s, 34 * s, 5 * s, 2.5 * s); ctx.fill();
  ctx.strokeStyle = '#7a2a06'; ctx.lineWidth = 1.5 * s;
  ctx.beginPath(); ctx.moveTo(-6 * s, -10 * s); ctx.lineTo(-6 * s, 3 * s); ctx.moveTo(12 * s, -10 * s); ctx.lineTo(12 * s, 3 * s); ctx.stroke();
  // Pilot.
  ctx.fillStyle = '#3a2516';
  ctx.beginPath(); ctx.arc(2 * s, -10 * s, 4.5 * s, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#9fe0ff'; ctx.fillRect(4 * s, -12 * s, 4 * s, 2.4 * s);
  // Ember flame mark.
  ctx.fillStyle = '#ffe27a';
  ctx.beginPath(); ctx.moveTo(-8 * s, 3 * s); ctx.quadraticCurveTo(-13 * s, -1 * s, -8 * s, -5 * s); ctx.quadraticCurveTo(-3 * s, -1 * s, -8 * s, 3 * s); ctx.fill();
  // Laser gun on top when held.
  if (state.held.laser > 0) { ctx.fillStyle = '#3a3f5a'; ctx.fillRect(14 * s, -20 * s, 12 * s, 4 * s); ctx.fillStyle = '#ff3b6b'; ctx.fillRect(25 * s, -19.5 * s, 3 * s, 3 * s); }
  // Life buoy ring around the body when held.
  if (state.held.buoys > 0) {
    ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = 4 * s;
    ctx.beginPath(); ctx.ellipse(-16 * s, 0, 7 * s, 9 * s, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4 * s;
    ctx.beginPath(); ctx.ellipse(-16 * s, 0, 7 * s, 9 * s, 0, -0.3, 0.3); ctx.stroke();
  }
  // Propeller.
  const spin = state.sinking ? 0.15 : Math.abs(Math.sin(clock * (state.idle ? 14 : 48)));
  ctx.fillStyle = 'rgba(40,40,40,.85)';
  ctx.beginPath(); ctx.ellipse(30 * s, 0, 2.2 * s, 14 * s * spin + 2 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffd36a';
  ctx.beginPath(); ctx.arc(29 * s, 0, 2.6 * s, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawCounter(ctx: CanvasRenderingContext2D, g: Geometry, planeY: number, m100: number, bet: number, flash: number) {
  const s = g.scale;
  const amount = Math.floor(m100 / 100) * bet + Math.floor(((m100 % 100) * bet) / 100);
  const top = Math.max(6 * s, planeY - 74 * s);
  const label = amount.toLocaleString('vi-VN');
  ctx.font = `900 ${Math.round(17 * s)}px system-ui, sans-serif`;
  const width = Math.max(ctx.measureText(label).width + 26 * s, 74 * s);
  const x = g.planeX - width / 2;
  ctx.fillStyle = flash > 0 ? 'rgba(20,120,70,.92)' : flash < 0 ? 'rgba(150,30,30,.92)' : 'rgba(12,22,44,.85)';
  roundRect(ctx, x, top, width, 38 * s, 10 * s); ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,120,.85)'; ctx.lineWidth = 1.5 * s; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(g.planeX - 6 * s, top + 38 * s); ctx.lineTo(g.planeX, top + 45 * s); ctx.lineTo(g.planeX + 6 * s, top + 38 * s); ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffe9a8';
  ctx.fillText(label, g.planeX, top + 20 * s);
  ctx.font = `700 ${Math.round(11 * s)}px system-ui, sans-serif`;
  ctx.fillStyle = '#cfe3ff';
  ctx.fillText(multiplierLabel(m100), g.planeX, top + 33 * s);
}
