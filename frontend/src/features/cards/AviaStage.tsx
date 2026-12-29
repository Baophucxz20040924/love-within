import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { multiplierLabel } from './aviaEngine';
import { DECK_ALT, altitudeAt, buildTimeline, climbAt, counterAt, inWindow, scrollAt, type Held, type Timeline, type TimelineCue, type TimelineObject } from './aviaTimeline';
import type { AviaFlight, AviaMath } from './aviaTypes';

/**
 * Aviator Ember 2 stage: a side-scrolling canvas over the Harbor sea. The plane stays at a third of the width, the
 * world (clouds, sea, objects, islands) scrolls past. Everything drawn comes from the server flight through
 * aviaTimeline.ts (the glider path); the stage only decides how it looks. Speed is read every frame, so it can change
 * mid-flight. The flight band starts below the HUD bar, so the counter above the plane never hides under it.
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

type MathPart = Pick<AviaMath, 'laserShots' | 'nitroEvents' | 'magnetEvents'>;

export interface AviaStageHandle {
  play(flight: AviaFlight, math: MathPart, options: AviaPlayOptions): Promise<void>;
  /** Plane parked on the carrier, waiting for take-off. */
  idle(): void;
  /** The last frame of a flight, without playing it (first paint after a reload). */
  showFinal(flight: AviaFlight, math: MathPart, bet: number): void;
}

type ParticleKind = 'dot' | 'ring' | 'smoke' | 'fire' | 'spark' | 'drop' | 'puff';
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; kind: ParticleKind }
interface Popup { text: string; color: string; born: number; x: number; y: number; big: boolean }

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
  flashWhite: number;
  puffClock: number;
}

const EMPTY_HELD: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };
/** Rockets cover their last stretch faster than the world scrolls, homing in on the plane. */
const ROCKET_RUN = 1.7;
const ROCKET_HOME = 1.5;

const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
function rgb(hex: string): number[] { return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)); }
function mixColor(a: string, b: string, k: number, alpha = 1): string {
  const pa = rgb(a), pb = rgb(b);
  return `rgba(${pa.map((v, i) => Math.round(mix(v, pb[i], clamp01(k)))).join(',')},${alpha})`;
}
/** Day (0), golden hour (0.35), dusk (0.6), night (1): sky top, middle, horizon. */
function skyAt(phase: number): [string, string, string] {
  const stops: [number, [string, string, string]][] = [
    [0, ['#2f8fe6', '#7cc4f5', '#d9f1ff']],
    [0.35, ['#3a6fc4', '#f2a96b', '#ffd9a1']],
    [0.6, ['#2a2f78', '#9d4f8a', '#ff9b6a']],
    [1, ['#050c26', '#0f1d48', '#243a70']],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [p1, c1] = stops[i];
    const [p0, c0] = stops[i - 1];
    if (phase <= p1) { const k = (phase - p0) / (p1 - p0); return [mixColor(c0[0], c1[0], k), mixColor(c0[1], c1[1], k), mixColor(c0[2], c1[2], k)]; }
  }
  return stops[stops.length - 1][1];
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

const FAR_CLOUDS = [[0.05, 0.12, 0.7], [0.3, 0.2, 0.55], [0.58, 0.08, 0.8], [0.82, 0.18, 0.6], [1.08, 0.1, 0.7]];
const NEAR_CLOUDS = [[0.15, 0.3, 1.1], [0.55, 0.42, 0.9], [0.95, 0.26, 1.25], [1.35, 0.38, 1]];
const STARS = Array.from({ length: 60 }, (_, i) => [((i * 97 + 13) % 100) / 100, ((i * 53 + 7) % 61) / 100, (i % 3) + 1]);
const FAR_ISLES = [[0.12, 0.9, 0], [0.55, 1.4, 1], [0.95, 0.7, 0], [1.4, 1.1, 1]];
const BIRDS = [[0.2, 0.22], [0.27, 0.25], [0.6, 0.15]];

type Geometry = { w: number; h: number; scale: number; seaY: number; bandTop: number; planeX: number; v: number; altY: (alt: number) => number };

export const AviaStage = forwardRef<AviaStageHandle, { reducedMotion: boolean; calm: boolean }>(function AviaStage({ reducedMotion, calm }, ref) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene>({ timeline: null, flight: null, bet: 0, t: 0, phase0: 0.08, cueIndex: 0, held: EMPTY_HELD, particles: [], popups: [], flash: { dir: 0, at: -10 }, shake: 0, flashWhite: 0, puffClock: 0 });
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
      size.current = { w: Math.max(240, rect.width), h: Math.max(200, rect.height), dpr };
      canvas.width = Math.round(size.current.w * dpr);
      canvas.height = Math.round(size.current.h * dpr);
      drawRef.current();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);
    return () => observer.disconnect();
  }, []);

  // Ambient loop while idle or frozen: waves, clouds and birds drift. Throttled, and nearly off on calm devices.
  useEffect(() => {
    let raf = 0, last = performance.now(), frame = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (playing.current) { last = now; return; }
      frame++;
      if (motion.current.calm || motion.current.reducedMotion) { if (frame % 30 !== 0) return; }
      else if (frame % 2 !== 0) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      ambient.current += dt;
      last = now;
      const s = scene.current;
      if (s.particles.length) stepParticles(s, dt);
      drawRef.current();
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  function stepParticles(s: Scene, dt: number) {
    for (const p of s.particles) {
      p.x += p.vx * dt; p.y += p.vy * dt;
      const gravity = p.kind === 'smoke' || p.kind === 'puff' ? -14 : p.kind === 'fire' ? -40 : p.kind === 'ring' ? 0 : 420;
      p.vy += gravity * dt;
      if (p.kind === 'smoke' || p.kind === 'puff') { p.vx *= 0.96; p.vy *= 0.96; }
      p.life -= dt;
    }
    s.particles = s.particles.filter(p => p.life > 0);
    if (s.particles.length > 420) s.particles.splice(0, s.particles.length - 420);
  }

  function burst(s: Scene, x: number, y: number, color: string, count: number, speed = 160, kind: ParticleKind = 'dot', life = 0.7) {
    const n = motion.current.reducedMotion ? Math.ceil(count / 3) : count;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.6;
      const v = speed * (0.35 + Math.random() * 0.85);
      const size = kind === 'smoke' ? 9 + Math.random() * 12 : kind === 'fire' ? 6 + Math.random() * 9 : kind === 'ring' ? 6 : kind === 'drop' ? 1.6 + Math.random() * 2.6 : 1.6 + Math.random() * 2.6;
      const up = kind === 'drop' ? -Math.abs(Math.sin(a)) * v - 120 : Math.sin(a) * v - (kind === 'smoke' ? 25 : 50);
      s.particles.push({ x, y, vx: Math.cos(a) * v, vy: up, life: life * (0.6 + Math.random() * 0.6), max: life, size, color, kind });
    }
  }

  const geometry = (): Geometry => {
    const { w, h } = size.current;
    const scale = Math.max(0.7, Math.min(1.35, Math.min(w / 640, h / 420) * 1.12 + 0.12));
    const seaY = h * 0.8;
    // The HUD bar (boosters, speeds) takes the top ~52 px; the counter sits up to ~62 px above the plane.
    const bandTop = 54 + 64 * scale;
    const planeX = w * 0.3;
    const v = Math.max(150, w * 0.32);
    const ground = seaY - 12 * scale;
    const altY = (alt: number) => ground - alt * (ground - bandTop);
    return { w, h, scale, seaY, bandTop, planeX, v, altY };
  };

  /** Where a rocket is at time t: it homes in on the plane's altitude and reaches it at its own time. */
  function rocketAt(g: Geometry, tl: Timeline, o: TimelineObject, t: number): { x: number; y: number; angle: number } {
    const ahead = o.t - t;
    const x = g.planeX + ahead * g.v * ROCKET_RUN;
    const target = altitudeAt(tl, o.t);
    const k = clamp01(ahead / ROCKET_HOME);
    const alt = mix(target, target + o.approach, k * k);
    const y = g.altY(alt);
    const next = g.altY(mix(target, target + o.approach, clamp01((ahead - 0.05) / ROCKET_HOME) ** 2));
    return { x, y, angle: Math.atan2(next - y, -g.v * ROCKET_RUN * 0.05) };
  }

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
    const phase = Math.min(1, s.phase0 + (tl ? t / 50 : 0));
    const clock = ambient.current + t;
    const night = clamp01((phase - 0.55) / 0.3);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.save();
    if (s.shake > 0 && !motion.current.reducedMotion) ctx.translate((Math.random() - 0.5) * s.shake, (Math.random() - 0.5) * s.shake);

    // ---- sky
    const [top, middle, horizon] = skyAt(phase);
    const sky = ctx.createLinearGradient(0, 0, 0, g.seaY);
    sky.addColorStop(0, top); sky.addColorStop(0.6, middle); sky.addColorStop(1, horizon);
    ctx.fillStyle = sky;
    ctx.fillRect(-20, -20, g.w + 40, g.seaY + 22);
    if (night > 0) {
      for (const [x, y, r] of STARS) {
        ctx.globalAlpha = night * (0.45 + 0.55 * Math.abs(Math.sin(clock * 1.7 + x * 50)));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x * g.w, y * g.seaY * 0.8, r * 0.9, r * 0.9);
      }
      ctx.globalAlpha = 1;
    }
    // Sun sinking through the day, moon at night.
    const sunX = g.w * 0.8, sunY = mix(g.h * 0.16, g.seaY - 6, clamp01(phase / 0.62));
    if (phase < 0.7) {
      const glow = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, 150 * g.scale);
      glow.addColorStop(0, phase < 0.3 ? 'rgba(255,250,215,.85)' : 'rgba(255,190,120,.8)');
      glow.addColorStop(0.25, phase < 0.3 ? 'rgba(255,240,190,.35)' : 'rgba(255,150,90,.32)');
      glow.addColorStop(1, 'rgba(255,200,150,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(sunX - 160 * g.scale, sunY - 160 * g.scale, 320 * g.scale, 320 * g.scale);
      ctx.fillStyle = phase < 0.3 ? '#fff7d6' : '#ffc27a';
      ctx.beginPath(); ctx.arc(sunX, sunY, 22 * g.scale, 0, Math.PI * 2); ctx.fill();
    }
    if (night > 0) {
      const mx = g.w * 0.18, my = g.h * 0.2;
      const halo = ctx.createRadialGradient(mx, my, 0, mx, my, 70 * g.scale);
      halo.addColorStop(0, `rgba(220,230,255,${0.35 * night})`); halo.addColorStop(1, 'rgba(220,230,255,0)');
      ctx.fillStyle = halo; ctx.fillRect(mx - 80 * g.scale, my - 80 * g.scale, 160 * g.scale, 160 * g.scale);
      ctx.fillStyle = `rgba(240,244,255,${night})`;
      ctx.beginPath(); ctx.arc(mx, my, 15 * g.scale, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = mixColor('#0f1d48', '#050c26', 0.5, night);
      ctx.beginPath(); ctx.arc(mx + 6 * g.scale, my - 4 * g.scale, 13 * g.scale, 0, Math.PI * 2); ctx.fill();
    }

    // ---- clouds (two parallax layers), far isles, birds
    const span = g.w + 320 * g.scale;
    const wrapX = (base: number, factor: number, drift: number) => ((((base * span - scroll * g.v * factor - ambient.current * drift) % span) + span) % span) - 160 * g.scale;
    for (const [bx, by, k] of FAR_CLOUDS) drawCloud(ctx, wrapX(bx, 0.12, 3), g.h * 0.06 + by * (g.seaY * 0.5), 34 * g.scale * k, phase, 0.55);
    // Horizon haze and far islands.
    const haze = ctx.createLinearGradient(0, g.seaY - 60 * g.scale, 0, g.seaY);
    haze.addColorStop(0, 'rgba(255,255,255,0)'); haze.addColorStop(1, night > 0.5 ? 'rgba(80,100,160,.25)' : 'rgba(255,245,230,.35)');
    ctx.fillStyle = haze; ctx.fillRect(0, g.seaY - 60 * g.scale, g.w, 60 * g.scale);
    const isleSpan = g.w * 2;
    for (const [bx, k, lighthouse] of FAR_ISLES) {
      const x = ((((bx * isleSpan - scroll * g.v * 0.4) % isleSpan) + isleSpan) % isleSpan) - 140 * g.scale;
      drawFarIsle(ctx, g, x, k, Boolean(lighthouse), night, clock);
    }
    if (night < 0.5) for (const [bx, by] of BIRDS) {
      const x = wrapX(bx, 0.55, 18), y = by * g.seaY + Math.sin(clock * 0.8 + bx * 9) * 6;
      drawBird(ctx, x, y, g.scale, clock + bx * 3, night);
    }
    for (const [bx, by, k] of NEAR_CLOUDS) drawCloud(ctx, wrapX(bx, 0.3, 6), g.bandTop * 0.6 + by * (g.seaY - g.bandTop), 48 * g.scale * k, phase, 0.92);

    // ---- sea
    drawSea(ctx, g, scroll, clock, phase, night, sunX, phase < 0.7 ? sunY : null);

    // ---- carrier and islands
    drawCarrier(ctx, g, screenX(0.1), night, clock);
    if (tl) for (const ending of tl.endings) {
      if (ending.islandAt === null) continue;
      let at = ending.islandAt;
      if (ending.islandFrom !== undefined && ending.pullFrom !== undefined && ending.pullTo !== undefined) {
        const k = clamp01((t - ending.pullFrom) / (ending.pullTo - ending.pullFrom));
        at = mix(ending.islandFrom, ending.islandAt, k * k * (3 - 2 * k));
      }
      const x = screenX(at);
      if (x > -500 * g.scale && x < g.w + 500 * g.scale) drawIsland(ctx, g, x, ending.end === 'max', night, clock);
    }

    const planeAlt = tl ? altitudeAt(tl, t) : DECK_ALT;
    const planeY = g.altY(planeAlt);

    // ---- contrail of the last second and a half: shows the glide and the dives.
    if (tl && t > 0.6) drawTrail(ctx, g, tl, t, scroll, night);

    // ---- objects
    if (tl) for (const object of tl.objects) {
      if (object.kind === 'rocket' && !object.near) drawRocket(ctx, g, tl, object, t, clock);
      else drawPickup(ctx, g, object, screenX, t, planeY, clock);
    }

    // ---- laser beams and magnet beam
    if (tl) for (const cue of tl.cues) {
      if (cue.kind !== 'shot' || !cue.object || t < cue.t - 0.14 || t > cue.t + 0.06) continue;
      const target = rocketAt(g, tl, cue.object, cue.t);
      ctx.save();
      ctx.strokeStyle = 'rgba(255,70,110,.95)'; ctx.lineWidth = 3.2 * g.scale; ctx.shadowColor = '#ff2b6b'; ctx.shadowBlur = 16;
      ctx.beginPath(); ctx.moveTo(g.planeX + 26 * g.scale, planeY - 16 * g.scale); ctx.lineTo(target.x, target.y); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,220,230,.9)'; ctx.lineWidth = 1.2 * g.scale; ctx.stroke();
      ctx.restore();
    }
    if (tl) for (const ending of tl.endings) {
      if (ending.end !== 'magnet' || ending.pullFrom === undefined || t < ending.pullFrom || t > ending.touch) continue;
      ctx.save();
      ctx.strokeStyle = 'rgba(170,140,255,.75)'; ctx.lineWidth = 2.4 * g.scale; ctx.setLineDash([7 * g.scale, 6 * g.scale]); ctx.lineDashOffset = -clock * 40;
      for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(g.planeX + (i - 1) * 10 * g.scale, planeY + 12 * g.scale); ctx.quadraticCurveTo(g.planeX + 60 * g.scale, g.seaY - 30 * g.scale, g.planeX + (90 + i * 30) * g.scale, g.seaY); ctx.stroke(); }
      ctx.restore();
    }

    // ---- plane
    const climb = tl ? climbAt(tl, t) : 0;
    const sinking = Boolean(tl && tl.final.end === 'sea' && t > tl.stopAt);
    const onGround = Boolean(tl && tl.final.end !== 'sea' && t > tl.stopAt);
    let angle = Math.max(-0.62, Math.min(0.42, -climb * 1.15));
    if (onGround) angle = 0;
    if (sinking) angle = 0.75;
    if (!tl || t < 0.5) angle = 0;
    const hitAge = tl ? Math.min(...tl.hits.map(hit => (t >= hit ? t - hit : Infinity))) : Infinity;
    const wobble = hitAge < 0.6 && !motion.current.reducedMotion ? Math.sin(hitAge * 40) * 0.12 * (1 - hitAge / 0.6) : 0;
    const nitroOn = tl ? inWindow(tl.nitro, t) : false;
    const magnetOn = tl ? inWindow(tl.magnet, t) : false;
    const floatsOn = tl ? inWindow(tl.floats, t) : false;
    drawPlane(ctx, g, planeY, angle + wobble, clock, { nitro: nitroOn, magnet: magnetOn, floats: floatsOn, held: s.held, idle: !tl || t < 0.5, sinking, night, damaged: hitAge < 1.6 });

    // Water over a sinking plane.
    if (sinking) {
      const water = ctx.createLinearGradient(0, g.seaY, 0, g.h);
      water.addColorStop(0, night > 0.5 ? 'rgba(14,34,74,.92)' : 'rgba(26,104,170,.9)'); water.addColorStop(1, night > 0.5 ? 'rgba(4,12,30,.96)' : 'rgba(10,50,110,.96)');
      ctx.fillStyle = water;
      ctx.fillRect(0, g.seaY + 3, g.w, g.h - g.seaY);
    }

    // ---- particles, then the counter and popups on top (smoke never hides the number)
    for (const p of s.particles) {
      const a = clamp01(p.life / p.max);
      if (p.kind === 'smoke' || p.kind === 'puff') {
        ctx.fillStyle = p.kind === 'puff' ? `rgba(255,255,255,${a * 0.45})` : `rgba(${p.color},${a * 0.55})`;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.7 - a * 0.7), 0, Math.PI * 2); ctx.fill();
      } else if (p.kind === 'fire') {
        const fire = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.size * (1.4 - a * 0.4));
        fire.addColorStop(0, `rgba(255,240,180,${a})`); fire.addColorStop(0.5, `rgba(255,140,40,${a * 0.85})`); fire.addColorStop(1, 'rgba(200,40,10,0)');
        ctx.fillStyle = fire; ctx.beginPath(); ctx.arc(p.x, p.y, p.size * (1.4 - a * 0.4), 0, Math.PI * 2); ctx.fill();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = p.color; ctx.globalAlpha = a; ctx.lineWidth = 2.4 * g.scale;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size + (1 - a) * 46 * g.scale, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
      } else {
        ctx.globalAlpha = a; ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size * g.scale, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      }
    }
    // ---- counter above the plane
    if (tl && s.flight && !(sinking && t > tl.stopAt + 0.7)) {
      const pop = 1 + 0.14 * clamp01(1 - (t - s.flash.at) / 0.28);
      drawCounter(ctx, g, planeY, counterAt(tl, t), s.bet, t - s.flash.at < 0.55 ? s.flash.dir : 0, pop);
    }

    for (const popup of s.popups) {
      const age = t - popup.born;
      if (age < 0 || age > 1.2) continue;
      const k = age / 1.2;
      ctx.globalAlpha = 1 - k * k;
      const size = Math.round((popup.big ? 24 : 19) * g.scale * (age < 0.12 ? 0.6 + age / 0.3 : 1));
      ctx.font = `900 ${size}px system-ui, sans-serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const y = popup.y - (1 - (1 - k) * (1 - k)) * 46 * g.scale;
      ctx.lineWidth = 5 * g.scale; ctx.strokeStyle = 'rgba(8,16,34,.75)'; ctx.lineJoin = 'round';
      ctx.strokeText(popup.text, popup.x, y);
      ctx.fillStyle = popup.color; ctx.fillText(popup.text, popup.x, y);
      ctx.globalAlpha = 1;
    }
    if (s.flashWhite > 0) { ctx.fillStyle = `rgba(255,240,220,${s.flashWhite * 0.35})`; ctx.fillRect(0, 0, g.w, g.h); }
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
    const popY = Math.max(planeY - 78 * g.scale, 78 + 10 * g.scale);
    s.held = cue.held;
    if (cue.kind === 'event' && cue.object) {
      const o = cue.object;
      if (o.kind === 'add') { s.popups.push({ text: `+${o.value}`, color: '#7dffb2', born: cue.t, x: g.planeX + 44 * g.scale, y: popY + 10 * g.scale, big: o.value >= 5 }); burst(s, g.planeX + 18 * g.scale, planeY, '#a8ffd0', 14, 170, 'spark', 0.55); burst(s, g.planeX + 18 * g.scale, planeY, 'rgba(160,255,200,.9)', 1, 0, 'ring', 0.45); }
      else if (o.kind === 'mul') { s.popups.push({ text: `×${o.value}`, color: '#ffd35a', born: cue.t, x: g.planeX + 44 * g.scale, y: popY + 10 * g.scale, big: true }); burst(s, g.planeX + 18 * g.scale, planeY, '#ffe27a', 22, 220, 'spark', 0.7); burst(s, g.planeX + 18 * g.scale, planeY, 'rgba(255,220,120,.95)', 1, 0, 'ring', 0.5); }
      else if (o.kind === 'rocket') {
        if (o.effect === 'hit') {
          s.popups.push({ text: '÷2', color: '#ff6a6a', born: cue.t, x: g.planeX + 44 * g.scale, y: popY + 10 * g.scale, big: true });
          burst(s, g.planeX + 16 * g.scale, planeY, '', 16, 120, 'fire', 0.6);
          burst(s, g.planeX + 16 * g.scale, planeY, '#ffcf7a', 18, 260, 'spark', 0.6);
          burst(s, g.planeX + 16 * g.scale, planeY, '40,40,48', 8, 60, 'smoke', 1.3);
          s.shake = 11; s.flashWhite = 1;
        } else if (o.effect === 'shield') {
          burst(s, g.planeX + 40 * g.scale, planeY, '#9ff0ff', 18, 200, 'spark', 0.5);
          burst(s, g.planeX + 40 * g.scale, planeY, 'rgba(160,240,255,.9)', 1, 0, 'ring', 0.4);
          s.popups.push({ text: 'CHẶN!', color: '#9ff0ff', born: cue.t, x: g.planeX + 44 * g.scale, y: popY + 10 * g.scale, big: false });
        }
      } else {
        const label = o.kind === 'laser' ? 'SÚNG LASER' : o.kind === 'nitro' ? 'NITRO!' : o.kind === 'magnet' ? 'NAM CHÂM' : 'PHAO CỨU SINH';
        s.popups.push({ text: label, color: '#e2c8ff', born: cue.t, x: g.planeX + 30 * g.scale, y: popY, big: true });
        burst(s, g.planeX, planeY, 'rgba(201,162,255,.95)', 1, 0, 'ring', 0.6);
        burst(s, g.planeX, planeY, '#d9b8ff', 16, 180, 'spark', 0.6);
      }
      s.flash = { dir: cue.m100 > previous ? 1 : cue.m100 < previous ? -1 : 0, at: cue.t };
    } else if (cue.kind === 'near') {
      s.popups.push({ text: 'HÚT!', color: '#c7b4ff', born: cue.t, x: g.planeX - 30 * g.scale, y: popY - 4 * g.scale, big: false });
      burst(s, g.planeX, planeY, '#b9a4ff', 12, 150, 'spark', 0.5);
      s.flash = { dir: 1, at: cue.t };
    } else if (cue.kind === 'shot' && cue.object) {
      const at = rocketAt(g, tl, cue.object, cue.t);
      burst(s, at.x, at.y, '', 12, 110, 'fire', 0.5); burst(s, at.x, at.y, '#ffb36a', 14, 220, 'spark', 0.5); burst(s, at.x, at.y, '60,60,70', 5, 50, 'smoke', 1);
    } else if (cue.kind === 'bounce') {
      burst(s, g.planeX, g.seaY, '#e6f6ff', 30, 260, 'drop', 0.9); burst(s, g.planeX, g.seaY, 'rgba(255,255,255,.9)', 1, 0, 'ring', 0.7);
      s.popups.push({ text: 'PHAO CỨU SINH!', color: '#ffb25a', born: cue.t, x: g.planeX + 30 * g.scale, y: g.seaY - 90 * g.scale, big: true });
    } else if (cue.kind === 'touch') {
      if (cue.end === 'sea') { burst(s, g.planeX + 12 * g.scale, g.seaY, '#e6f6ff', 44, 300, 'drop', 1.1); burst(s, g.planeX, g.seaY, 'rgba(255,255,255,.9)', 1, 0, 'ring', 0.9); s.shake = 7; }
      else if (cue.end === 'water') { burst(s, g.planeX - 10 * g.scale, g.seaY, '#eaf8ff', 26, 170, 'drop', 0.8); }
      else { burst(s, g.planeX - 6 * g.scale, planeY + 14 * g.scale, '210,190,150', 8, 60, 'smoke', 0.9); s.shake = 3; }
    } else if (cue.kind === 'magnetPull') {
      s.popups.push({ text: 'NAM CHÂM KÉO ĐẢO!', color: '#d4c2ff', born: cue.t, x: g.planeX + 60 * g.scale, y: popY - 4 * g.scale, big: true });
    }
  }

  function prepare(flight: AviaFlight, math: MathPart, bet: number) {
    const timeline = buildTimeline(flight, math);
    const s = scene.current;
    s.timeline = timeline; s.flight = flight; s.bet = bet; s.t = 0; s.cueIndex = 0; s.held = EMPTY_HELD; s.particles = []; s.popups = []; s.shake = 0; s.flashWhite = 0; s.flash = { dir: 0, at: -10 };
    const objects = flight.legs.reduce((sum, leg) => sum + leg.events.length, 0);
    s.phase0 = ((objects * 7 + flight.bet) % 5) / 12;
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
          // Exhaust puffs while flying, black smoke for a moment after a hit.
          const g = geometry();
          const flying = s.t > 0.4 && s.t < timeline.stopAt;
          s.puffClock += dt * speed;
          if (flying && s.puffClock > 0.07 && !motion.current.reducedMotion) {
            s.puffClock = 0;
            const y = g.altY(altitudeAt(timeline, s.t));
            const damaged = timeline.hits.some(hit => s.t >= hit && s.t - hit < 1.6);
            s.particles.push({ x: g.planeX - 30 * g.scale, y: y + 2 * g.scale, vx: -g.v * 0.9, vy: -8 + Math.random() * 16, life: damaged ? 1.1 : 0.55, max: damaged ? 1.1 : 0.55, size: (damaged ? 7 : 3.2) * g.scale, color: damaged ? '30,30,36' : '', kind: damaged ? 'smoke' : 'puff' });
          }
          stepParticles(s, dt * speed);
          s.shake = Math.max(0, s.shake - dt * 30);
          s.flashWhite = Math.max(0, s.flashWhite - dt * 5);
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

// ---- scenery ------------------------------------------------------------------------------------------------------

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, phase: number, alpha: number) {
  const night = clamp01((phase - 0.55) / 0.3);
  const light = phase < 0.3 ? '#ffffff' : phase < 0.62 ? '#ffe1c8' : '#8d97c4';
  const shade = phase < 0.3 ? '#d6e6f5' : phase < 0.62 ? '#e9a98f' : '#4b5788';
  const body = ctx.createLinearGradient(0, y - r, 0, y + r * 0.6);
  body.addColorStop(0, mixColor(light, '#8d97c4', night, alpha)); body.addColorStop(1, mixColor(shade, '#2c3566', night, alpha));
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.15, r * 1.25, r * 0.42, 0, 0, Math.PI * 2);
  ctx.arc(x - r * 0.55, y, r * 0.48, 0, Math.PI * 2);
  ctx.arc(x + r * 0.05, y - r * 0.25, r * 0.62, 0, Math.PI * 2);
  ctx.arc(x + r * 0.68, y - r * 0.02, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
}

function drawBird(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, night: number) {
  const flap = Math.sin(t * 7) * 4 * s;
  ctx.strokeStyle = `rgba(40,50,70,${0.7 * (1 - night)})`; ctx.lineWidth = 1.6 * s; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(x - 7 * s, y - flap); ctx.quadraticCurveTo(x - 3 * s, y - 2 * s, x, y); ctx.quadraticCurveTo(x + 3 * s, y - 2 * s, x + 7 * s, y - flap); ctx.stroke();
}

function drawFarIsle(ctx: CanvasRenderingContext2D, g: Geometry, x: number, k: number, lighthouse: boolean, night: number, clock: number) {
  const s = g.scale;
  ctx.fillStyle = mixColor('#6f9cc0', '#1a2650', night, 0.9);
  ctx.beginPath(); ctx.moveTo(x - 80 * k * s, g.seaY); ctx.bezierCurveTo(x - 40 * k * s, g.seaY - 30 * k * s, x + 30 * k * s, g.seaY - 38 * k * s, x + 90 * k * s, g.seaY); ctx.fill();
  if (!lighthouse) return;
  // The curve peaks about 25k above the sea, a little left of centre: the lighthouse stands there.
  const lx = x - 5 * k * s, ly = g.seaY - 23 * k * s;
  ctx.fillStyle = mixColor('#f2f2f2', '#9aa3c4', night);
  ctx.fillRect(lx - 3 * s, ly - 22 * s, 6 * s, 22 * s);
  ctx.fillStyle = '#d9483b'; ctx.fillRect(lx - 3 * s, ly - 15 * s, 6 * s, 4 * s);
  ctx.fillStyle = night > 0.3 ? '#ffe9a0' : '#fff6cf';
  ctx.fillRect(lx - 4 * s, ly - 27 * s, 8 * s, 5 * s);
  if (night > 0.3) {
    const sweep = Math.sin(clock * 1.2);
    ctx.fillStyle = `rgba(255,240,170,${0.22 * night})`;
    ctx.beginPath(); ctx.moveTo(lx, ly - 25 * s); ctx.lineTo(lx + sweep * 160 * s, ly - 45 * s); ctx.lineTo(lx + sweep * 160 * s, ly - 5 * s); ctx.closePath(); ctx.fill();
  }
}

function drawSea(ctx: CanvasRenderingContext2D, g: Geometry, scroll: number, clock: number, phase: number, night: number, sunX: number, sunY: number | null) {
  const sea = ctx.createLinearGradient(0, g.seaY, 0, g.h);
  sea.addColorStop(0, mixColor(phase < 0.35 ? '#3d9ad6' : '#5a74b8', '#17305f', night));
  sea.addColorStop(0.4, mixColor('#1f6fb3', '#0c214a', night));
  sea.addColorStop(1, mixColor('#0b3a73', '#040d24', night));
  ctx.fillStyle = sea;
  ctx.fillRect(-20, g.seaY, g.w + 40, g.h - g.seaY + 20);
  // Sun or moon glitter.
  const gx = sunY !== null ? sunX : g.w * 0.18;
  if (sunY !== null || night > 0.3) {
    for (let i = 0; i < 9; i++) {
      const y = g.seaY + 4 + i * (g.h - g.seaY) / 9;
      const width = (14 + i * 9) * g.scale * (0.6 + 0.4 * Math.abs(Math.sin(clock * 2 + i)));
      ctx.fillStyle = sunY !== null ? `rgba(255,${phase < 0.3 ? 250 : 200},${phase < 0.3 ? 220 : 140},${0.45 - i * 0.04})` : `rgba(220,230,255,${(0.35 - i * 0.03) * night})`;
      ctx.fillRect(gx - width / 2 + Math.sin(clock * 3 + i * 2) * 6, y, width, 2);
    }
  }
  // Wave crests, larger and faster towards the viewer.
  for (let row = 0; row < 6; row++) {
    const depth = row / 5;
    const y = g.seaY + 5 + depth * depth * (g.h - g.seaY - 8);
    const step = (28 + depth * 50) * g.scale;
    const offset = ((scroll * g.v * (0.75 + depth * 0.5) + clock * (10 + depth * 14)) % step + step) % step;
    ctx.strokeStyle = night > 0.5 ? `rgba(150,180,255,${0.12 + depth * 0.16})` : `rgba(255,255,255,${0.22 + depth * 0.22})`;
    ctx.lineWidth = (1 + depth * 1.6) * g.scale;
    ctx.beginPath();
    for (let x = -step - offset; x < g.w + step; x += step) {
      const lift = Math.sin(x * 0.05 + row) * 2;
      ctx.moveTo(x, y + lift);
      ctx.quadraticCurveTo(x + step * 0.25, y + lift - (2 + depth * 4) * g.scale, x + step * 0.5, y + lift);
    }
    ctx.stroke();
  }
}

function drawCarrier(ctx: CanvasRenderingContext2D, g: Geometry, x: number, night: number, clock: number) {
  const s = g.scale;
  if (x < -360 * s || x > g.w + 360 * s) return;
  const deck = g.altY(DECK_ALT) + 13 * s;
  const hull = ctx.createLinearGradient(0, deck, 0, g.seaY + 12 * s);
  hull.addColorStop(0, mixColor('#7c8aa0', '#3a4560', night)); hull.addColorStop(1, mixColor('#3c4758', '#1c2234', night));
  ctx.fillStyle = hull;
  ctx.beginPath(); ctx.moveTo(x - 170 * s, deck); ctx.lineTo(x + 150 * s, deck); ctx.lineTo(x + 124 * s, g.seaY + 12 * s); ctx.lineTo(x - 146 * s, g.seaY + 12 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = mixColor('#5a6678', '#2a3247', night);
  ctx.fillRect(x - 172 * s, deck - 5 * s, 324 * s, 6 * s);
  ctx.fillStyle = mixColor('#e8eef6', '#8b95ad', night);
  for (let i = 0; i < 9; i++) ctx.fillRect(x - 160 * s + i * 24 * s, deck - 3 * s, 12 * s, 1.6 * s);
  // Island tower with a spinning radar.
  ctx.fillStyle = mixColor('#56637a', '#273048', night);
  ctx.fillRect(x + 64 * s, deck - 44 * s, 38 * s, 40 * s);
  ctx.fillRect(x + 74 * s, deck - 60 * s, 8 * s, 16 * s);
  ctx.fillStyle = night > 0.4 ? '#ffd36a' : '#a9d6f2';
  for (let i = 0; i < 3; i++) ctx.fillRect(x + 69 * s + i * 11 * s, deck - 36 * s, 7 * s, 5 * s);
  ctx.strokeStyle = mixColor('#c9d2df', '#6a7590', night); ctx.lineWidth = 2 * s;
  const radar = Math.sin(clock * 2.4) * 9 * s;
  ctx.beginPath(); ctx.moveTo(x + 78 * s - radar, deck - 64 * s); ctx.lineTo(x + 78 * s + radar, deck - 60 * s); ctx.stroke();
  // Foam along the hull.
  ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2 * s;
  ctx.beginPath(); ctx.moveTo(x - 150 * s, g.seaY + 8 * s); ctx.quadraticCurveTo(x, g.seaY + 14 * s, x + 128 * s, g.seaY + 8 * s); ctx.stroke();
}

function drawIsland(ctx: CanvasRenderingContext2D, g: Geometry, x: number, golden: boolean, night: number, clock: number) {
  const s = g.scale, deck = g.altY(DECK_ALT) + 13 * s, halfW = g.v * 0.62;
  // Foam ring, sand, grass.
  ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 2.4 * s;
  ctx.beginPath(); ctx.ellipse(x, g.seaY + 6 * s, halfW + 52 * s, 13 * s, 0, 0, Math.PI); ctx.stroke();
  const sand = ctx.createLinearGradient(0, g.seaY - 18 * s, 0, g.seaY + 10 * s);
  sand.addColorStop(0, mixColor('#ffe7a8', '#8d7d58', night)); sand.addColorStop(1, mixColor('#e0b768', '#5c4f36', night));
  ctx.fillStyle = sand;
  ctx.beginPath(); ctx.ellipse(x, g.seaY + 6 * s, halfW + 44 * s, 24 * s, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = mixColor('#4caf5e', '#244a33', night);
  ctx.beginPath(); ctx.ellipse(x + halfW * 0.42, g.seaY - 5 * s, halfW * 0.55, 15 * s, 0, Math.PI, 0); ctx.fill();
  // Runway on stilts, edge lights.
  ctx.fillStyle = mixColor('#6f4a26', '#3e2914', night);
  for (let px = x - halfW + 10 * s; px < x + halfW; px += 30 * s) ctx.fillRect(px, deck + 3 * s, 4 * s, Math.max(0, g.seaY - deck));
  const plank = ctx.createLinearGradient(0, deck - 4 * s, 0, deck + 4 * s);
  plank.addColorStop(0, golden ? '#ffe08a' : mixColor('#c48a4c', '#6b4b2a', night)); plank.addColorStop(1, golden ? '#c98d17' : mixColor('#8a5a2c', '#4a321b', night));
  ctx.fillStyle = plank;
  roundRect(ctx, x - halfW, deck - 4 * s, halfW * 2, 7 * s, 2 * s); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.setLineDash([12 * s, 10 * s]); ctx.lineWidth = 1.6 * s;
  ctx.beginPath(); ctx.moveTo(x - halfW + 10 * s, deck - 0.5 * s); ctx.lineTo(x + halfW - 10 * s, deck - 0.5 * s); ctx.stroke(); ctx.setLineDash([]);
  for (let px = x - halfW + 6 * s, i = 0; px < x + halfW; px += 26 * s, i++) {
    const on = night > 0.3 ? 0.6 + 0.4 * Math.sin(clock * 6 - i * 0.6) : 0.5;
    ctx.fillStyle = `rgba(255,${night > 0.3 ? 220 : 120},${night > 0.3 ? 120 : 90},${on})`;
    ctx.beginPath(); ctx.arc(px, deck - 5 * s, 1.8 * s, 0, Math.PI * 2); ctx.fill();
  }
  // Two palms, a hut and a windsock.
  for (const [ox, height] of [[0.5, 60], [0.72, 46]] as const) {
    const px = x + halfW * ox, py = g.seaY - 12 * s, sway = Math.sin(clock * 1.4 + ox * 9) * 3 * s;
    ctx.strokeStyle = mixColor('#8a6234', '#4a3a22', night); ctx.lineWidth = 4.2 * s; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(px, py); ctx.quadraticCurveTo(px + 8 * s, py - height * 0.5 * s, px - 2 * s + sway, py - height * s); ctx.stroke();
    ctx.fillStyle = mixColor('#3fa05a', '#22492f', night);
    for (let i = 0; i < 6; i++) {
      const a = -Math.PI / 2 + (i - 2.5) * 0.55;
      ctx.beginPath(); ctx.ellipse(px - 2 * s + sway + Math.cos(a) * 15 * s, py - height * s + Math.sin(a) * 5 * s + 5 * s, 17 * s, 4.6 * s, a, 0, Math.PI * 2); ctx.fill();
    }
  }
  const hx = x + halfW * 0.18;
  ctx.fillStyle = mixColor('#d9a066', '#6b4f33', night); ctx.fillRect(hx, g.seaY - 22 * s, 20 * s, 12 * s);
  ctx.fillStyle = mixColor('#b5482f', '#5a2418', night);
  ctx.beginPath(); ctx.moveTo(hx - 4 * s, g.seaY - 22 * s); ctx.lineTo(hx + 10 * s, g.seaY - 32 * s); ctx.lineTo(hx + 24 * s, g.seaY - 22 * s); ctx.fill();
  const wx = x - halfW + 16 * s;
  ctx.strokeStyle = '#e8e8e8'; ctx.lineWidth = 2 * s;
  ctx.beginPath(); ctx.moveTo(wx, deck - 4 * s); ctx.lineTo(wx, deck - 36 * s); ctx.stroke();
  const flutter = Math.sin(clock * 8) * 2 * s;
  ctx.fillStyle = '#ff7a2a';
  ctx.beginPath(); ctx.moveTo(wx, deck - 36 * s); ctx.lineTo(wx + 20 * s, deck - 32 * s + flutter); ctx.lineTo(wx, deck - 27 * s); ctx.fill();
  if (golden) {
    const glow = ctx.createRadialGradient(x, deck, 0, x, deck, halfW + 60 * s);
    glow.addColorStop(0, 'rgba(255,215,90,.35)'); glow.addColorStop(1, 'rgba(255,215,90,0)');
    ctx.fillStyle = glow; ctx.fillRect(x - halfW - 60 * s, deck - 80 * s, halfW * 2 + 120 * s, 140 * s);
  }
}

function drawTrail(ctx: CanvasRenderingContext2D, g: Geometry, tl: Timeline, t: number, scroll: number, night: number) {
  const from = Math.max(0.5, t - 1.5);
  const end = Math.min(t, tl.stopAt + 0.05);
  if (end <= from) return;
  ctx.save();
  ctx.lineCap = 'round';
  const steps = 26;
  for (let i = 0; i < steps; i++) {
    const a = from + ((end - from) * i) / steps, b = from + ((end - from) * (i + 1)) / steps;
    const k = (i + 1) / steps;
    ctx.strokeStyle = night > 0.5 ? `rgba(200,215,255,${0.32 * k})` : `rgba(255,255,255,${0.55 * k})`;
    ctx.lineWidth = (1 + 3 * k) * g.scale;
    ctx.beginPath();
    ctx.moveTo(g.planeX + (a - scroll) * g.v - 30 * g.scale, g.altY(altitudeAt(tl, a)) + 2 * g.scale);
    ctx.lineTo(g.planeX + (b - scroll) * g.v - 30 * g.scale, g.altY(altitudeAt(tl, b)) + 2 * g.scale);
    ctx.stroke();
  }
  ctx.restore();
}

// ---- objects -------------------------------------------------------------------------------------------------------

function drawRocket(ctx: CanvasRenderingContext2D, g: Geometry, tl: Timeline, o: TimelineObject, t: number, clock: number) {
  const gone = o.effect === 'shot' ? o.t - 0.42 : o.effect === 'shield' ? o.t - 0.06 : o.t;
  if (t >= gone) return;
  const ahead = o.t - t;
  const x = g.planeX + ahead * g.v * ROCKET_RUN;
  if (x > g.w + 80 || x < -80) return;
  const target = altitudeAt(tl, o.t);
  const k = clamp01(ahead / ROCKET_HOME);
  const y = g.altY(mix(target, target + o.approach, k * k));
  const yNext = g.altY(mix(target, target + o.approach, clamp01((ahead - 0.05) / ROCKET_HOME) ** 2));
  const angle = Math.atan2(yNext - y, -g.v * ROCKET_RUN * 0.05) + Math.PI;
  const s = g.scale;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  // Exhaust trail behind (to the right of a rocket flying left).
  const trail = ctx.createLinearGradient(14 * s, 0, 90 * s, 0);
  trail.addColorStop(0, 'rgba(255,230,200,.55)'); trail.addColorStop(1, 'rgba(255,230,200,0)');
  ctx.fillStyle = trail;
  ctx.beginPath(); ctx.moveTo(14 * s, -3 * s); ctx.lineTo(90 * s, -7 * s); ctx.lineTo(90 * s, 7 * s); ctx.lineTo(14 * s, 3 * s); ctx.fill();
  const flame = 12 * s + Math.sin(clock * 50 + o.t) * 4 * s;
  const fire = ctx.createLinearGradient(14 * s, 0, 14 * s + flame, 0);
  fire.addColorStop(0, '#fff3c4'); fire.addColorStop(0.4, '#ffb02a'); fire.addColorStop(1, 'rgba(255,80,20,0)');
  ctx.fillStyle = fire;
  ctx.beginPath(); ctx.moveTo(14 * s, -4.5 * s); ctx.lineTo(14 * s + flame, 0); ctx.lineTo(14 * s, 4.5 * s); ctx.fill();
  const body = ctx.createLinearGradient(0, -6 * s, 0, 6 * s);
  body.addColorStop(0, '#ffffff'); body.addColorStop(0.5, '#d9dde6'); body.addColorStop(1, '#8b93a6');
  ctx.fillStyle = body;
  roundRect(ctx, -16 * s, -5.5 * s, 31 * s, 11 * s, 5 * s); ctx.fill();
  ctx.fillStyle = '#e0363c';
  ctx.beginPath(); ctx.moveTo(-16 * s, -5.5 * s); ctx.quadraticCurveTo(-30 * s, 0, -16 * s, 5.5 * s); ctx.fill();
  ctx.beginPath(); ctx.moveTo(8 * s, -5.5 * s); ctx.lineTo(16 * s, -12 * s); ctx.lineTo(16 * s, -5 * s); ctx.fill();
  ctx.beginPath(); ctx.moveTo(8 * s, 5.5 * s); ctx.lineTo(16 * s, 12 * s); ctx.lineTo(16 * s, 5 * s); ctx.fill();
  ctx.fillStyle = '#2a2f3d'; ctx.fillRect(-4 * s, -5.5 * s, 3 * s, 11 * s);
  ctx.restore();
  // A warning ring when it is about to hit.
  if (o.effect === 'hit' && ahead < 0.5) {
    ctx.strokeStyle = `rgba(255,80,80,${0.6 * (1 - ahead / 0.5)})`; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.arc(g.planeX, g.altY(target), (40 - ahead * 30) * s, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawPickup(ctx: CanvasRenderingContext2D, g: Geometry, o: TimelineObject, screenX: (w: number) => number, t: number, planeY: number, clock: number) {
  const s = g.scale;
  if ((!o.near || o.pulled) && t >= o.t) return;
  let x = screenX(o.t), y = g.altY(o.alt);
  if (o.near && o.pulled && t > o.t - 0.5) {
    const k = clamp01((t - (o.t - 0.5)) / 0.5);
    x = mix(x, g.planeX + 12 * s, k * k); y = mix(y, planeY, k * k);
  }
  if (x < -60 || x > g.w + 60) return;
  y += Math.sin(clock * 3 + o.t * 5) * 3 * s;
  const r = 17 * s;
  ctx.save();
  if (o.near && !o.pulled) ctx.globalAlpha = 0.62;
  if (o.kind === 'add' || o.kind === 'mul') {
    const glow = ctx.createRadialGradient(x, y, r * 0.6, x, y, r * 1.9);
    glow.addColorStop(0, o.kind === 'add' ? 'rgba(80,255,160,.45)' : 'rgba(255,210,80,.5)'); glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, r * 1.9, 0, Math.PI * 2); ctx.fill();
    const ball = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.15, x, y, r);
    if (o.kind === 'add') { ball.addColorStop(0, '#e9fff1'); ball.addColorStop(0.45, '#45d98a'); ball.addColorStop(1, '#127a47'); }
    else { ball.addColorStop(0, '#fff8d6'); ball.addColorStop(0.45, '#ffc53d'); ball.addColorStop(1, '#b56b00'); }
    ctx.fillStyle = ball;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2 * s; ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    ctx.beginPath(); ctx.ellipse(x - r * 0.3, y - r * 0.5, r * 0.4, r * 0.18, -0.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = o.kind === 'add' ? '#03341c' : '#3e2400';
    ctx.font = `900 ${Math.round(14.5 * s)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(o.kind === 'add' ? `+${o.value}` : `×${o.value}`, x, y + 1);
  } else {
    const pulse = 1 + Math.sin(clock * 5 + o.t) * 0.06;
    const glow = ctx.createRadialGradient(x, y, r * 0.5, x, y, r * 2.1);
    glow.addColorStop(0, 'rgba(190,140,255,.55)'); glow.addColorStop(1, 'rgba(190,140,255,0)');
    ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, r * 2.1, 0, Math.PI * 2); ctx.fill();
    const orb = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.1, x, y, r * 1.1 * pulse);
    orb.addColorStop(0, '#e9dcff'); orb.addColorStop(0.5, '#8a5cf0'); orb.addColorStop(1, '#3d1f8f');
    ctx.fillStyle = orb;
    ctx.beginPath(); ctx.arc(x, y, r * 1.1 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f3ebff'; ctx.lineWidth = 2 * s; ctx.stroke();
    drawBoosterIcon(ctx, o.kind, x, y, s);
  }
  ctx.restore();
}

function drawBoosterIcon(ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, s: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#fff'; ctx.fillStyle = '#fff'; ctx.lineWidth = 3 * s; ctx.lineCap = 'round';
  if (kind === 'magnet') {
    ctx.strokeStyle = '#ff5a6a'; ctx.lineWidth = 4 * s;
    ctx.beginPath(); ctx.arc(0, -1 * s, 7 * s, Math.PI, 0); ctx.lineTo(7 * s, 7 * s); ctx.moveTo(-7 * s, -1 * s); ctx.lineTo(-7 * s, 7 * s); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(-9 * s, 5 * s, 5 * s, 4 * s); ctx.fillRect(4 * s, 5 * s, 5 * s, 4 * s);
  } else if (kind === 'laser') {
    ctx.fillRect(-9 * s, -3.5 * s, 14 * s, 7 * s); ctx.fillRect(-6 * s, 2 * s, 4 * s, 7 * s);
    ctx.strokeStyle = '#ff5a8a'; ctx.beginPath(); ctx.moveTo(6 * s, 0); ctx.lineTo(12 * s, 0); ctx.stroke();
  } else if (kind === 'nitro') {
    ctx.fillStyle = '#9ff0ff';
    ctx.beginPath(); ctx.moveTo(-2 * s, -11 * s); ctx.lineTo(-8 * s, 2 * s); ctx.lineTo(-1 * s, 2 * s); ctx.lineTo(-3 * s, 11 * s); ctx.lineTo(8 * s, -3 * s); ctx.lineTo(1 * s, -3 * s); ctx.closePath(); ctx.fill();
  } else {
    ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = 5 * s;
    ctx.beginPath(); ctx.arc(0, 0, 7 * s, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 5 * s;
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; ctx.beginPath(); ctx.arc(0, 0, 7 * s, a - 0.28, a + 0.28); ctx.stroke(); }
  }
  ctx.restore();
}

// ---- plane and counter -----------------------------------------------------------------------------------------------

function drawPlane(ctx: CanvasRenderingContext2D, g: Geometry, y: number, angle: number, clock: number, state: { nitro: boolean; magnet: boolean; floats: boolean; held: Held; idle: boolean; sinking: boolean; night: number; damaged: boolean }) {
  const s = g.scale * 1.08;
  // Shadow on the water, smaller and fainter the higher the plane flies.
  const height = Math.max(0, g.seaY - y);
  if (!state.sinking && height < g.seaY * 0.9) {
    const k = clamp01(1 - height / (g.seaY * 0.8));
    ctx.fillStyle = `rgba(5,20,40,${0.28 * k})`;
    ctx.beginPath(); ctx.ellipse(g.planeX, g.seaY + 8 * s, (16 + 22 * k) * s, (2 + 3 * k) * s, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.save();
  ctx.translate(g.planeX, y);
  ctx.rotate(angle);
  if (state.nitro) {
    const flame = 26 * s + Math.random() * 16 * s;
    const fire = ctx.createLinearGradient(-30 * s - flame, 0, -26 * s, 0);
    fire.addColorStop(0, 'rgba(80,200,255,0)'); fire.addColorStop(1, 'rgba(190,250,255,.95)');
    ctx.fillStyle = fire;
    ctx.beginPath(); ctx.moveTo(-26 * s, -6 * s); ctx.lineTo(-26 * s - flame, 0); ctx.lineTo(-26 * s, 6 * s); ctx.fill();
    ctx.strokeStyle = 'rgba(200,245,255,.5)'; ctx.lineWidth = 1.5 * s;
    for (let i = 0; i < 4; i++) { const ly = (i - 1.5) * 9 * s; const lx = -60 * s - ((clock * 300 + i * 40) % 80) * s; ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx - 30 * s, ly); ctx.stroke(); }
    const shield = ctx.createRadialGradient(2 * s, 0, 30 * s, 2 * s, 0, 46 * s);
    shield.addColorStop(0, 'rgba(120,230,255,0)'); shield.addColorStop(0.8, 'rgba(120,230,255,.16)'); shield.addColorStop(1, 'rgba(180,245,255,.55)');
    ctx.fillStyle = shield; ctx.beginPath(); ctx.arc(2 * s, 0, 46 * s, 0, Math.PI * 2); ctx.fill();
  }
  if (state.magnet) {
    ctx.strokeStyle = 'rgba(190,160,255,.6)'; ctx.lineWidth = 2 * s;
    for (let i = 0; i < 3; i++) { const r = 34 * s + ((clock * 46 + i * 14) % 42) * s; ctx.globalAlpha = 1 - ((clock * 46 + i * 14) % 42) / 42; ctx.beginPath(); ctx.arc(10 * s, 0, r, -0.95, 0.95); ctx.stroke(); }
    ctx.globalAlpha = 1;
  }
  // Landing gear or floats.
  if (state.floats) {
    const pontoon = ctx.createLinearGradient(0, 12 * s, 0, 20 * s);
    pontoon.addColorStop(0, '#ffe27a'); pontoon.addColorStop(1, '#d99a00');
    ctx.fillStyle = pontoon;
    roundRect(ctx, -24 * s, 13 * s, 46 * s, 7 * s, 3.5 * s); ctx.fill();
    ctx.strokeStyle = '#5a4300'; ctx.lineWidth = 1.5 * s;
    ctx.beginPath(); ctx.moveTo(-10 * s, 6 * s); ctx.lineTo(-12 * s, 13 * s); ctx.moveTo(8 * s, 6 * s); ctx.lineTo(10 * s, 13 * s); ctx.stroke();
  } else {
    ctx.strokeStyle = '#2b2b33'; ctx.lineWidth = 2 * s;
    ctx.beginPath(); ctx.moveTo(-1 * s, 6 * s); ctx.lineTo(-5 * s, 13 * s); ctx.moveTo(8 * s, 6 * s); ctx.lineTo(12 * s, 13 * s); ctx.stroke();
    ctx.fillStyle = '#1c1c22';
    ctx.beginPath(); ctx.arc(-5 * s, 14 * s, 3.6 * s, 0, Math.PI * 2); ctx.arc(12 * s, 14 * s, 3.6 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#8b8b96';
    ctx.beginPath(); ctx.arc(-5 * s, 14 * s, 1.3 * s, 0, Math.PI * 2); ctx.arc(12 * s, 14 * s, 1.3 * s, 0, Math.PI * 2); ctx.fill();
  }
  // Lower wing.
  const lower = ctx.createLinearGradient(0, 3 * s, 0, 9 * s);
  lower.addColorStop(0, '#e0561a'); lower.addColorStop(1, '#9c3108');
  ctx.fillStyle = lower;
  roundRect(ctx, -13 * s, 3 * s, 33 * s, 6 * s, 3 * s); ctx.fill();
  // Fuselage.
  const body = ctx.createLinearGradient(0, -9 * s, 0, 9 * s);
  body.addColorStop(0, state.damaged ? '#ff9a5a' : '#ffb15a'); body.addColorStop(0.45, '#ff7a1f'); body.addColorStop(1, '#b8400c');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-30 * s, -3 * s); ctx.quadraticCurveTo(-12 * s, -10 * s, 18 * s, -8 * s); ctx.quadraticCurveTo(30 * s, -6 * s, 30 * s, 0); ctx.quadraticCurveTo(30 * s, 7 * s, 17 * s, 8 * s); ctx.lineTo(-25 * s, 3.5 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,.35)';
  ctx.beginPath(); ctx.moveTo(-20 * s, -4 * s); ctx.quadraticCurveTo(0, -9 * s, 20 * s, -6.5 * s); ctx.lineTo(20 * s, -4.5 * s); ctx.quadraticCurveTo(0, -6.5 * s, -20 * s, -2.4 * s); ctx.fill();
  // Cowling ring.
  ctx.fillStyle = '#3a3a44';
  roundRect(ctx, 25 * s, -7 * s, 6 * s, 14 * s, 2.5 * s); ctx.fill();
  // Tail.
  ctx.fillStyle = '#c2410c';
  ctx.beginPath(); ctx.moveTo(-28 * s, -3 * s); ctx.lineTo(-36 * s, -17 * s); ctx.lineTo(-25 * s, -16 * s); ctx.lineTo(-18 * s, -4 * s); ctx.fill();
  ctx.fillStyle = '#ffe27a';
  ctx.beginPath(); ctx.moveTo(-28 * s, -8 * s); ctx.quadraticCurveTo(-32 * s, -12 * s, -28 * s, -15 * s); ctx.quadraticCurveTo(-24 * s, -11 * s, -28 * s, -8 * s); ctx.fill();
  ctx.fillStyle = '#9c3108';
  roundRect(ctx, -36 * s, -1.5 * s, 14 * s, 3.4 * s, 1.7 * s); ctx.fill();
  // Upper wing with struts.
  ctx.strokeStyle = '#5a2206'; ctx.lineWidth = 1.6 * s;
  ctx.beginPath(); ctx.moveTo(-7 * s, -11 * s); ctx.lineTo(-5 * s, 4 * s); ctx.moveTo(13 * s, -11 * s); ctx.lineTo(15 * s, 4 * s); ctx.stroke();
  const upper = ctx.createLinearGradient(0, -17 * s, 0, -11 * s);
  upper.addColorStop(0, '#ffd08a'); upper.addColorStop(1, '#f08a2a');
  ctx.fillStyle = upper;
  roundRect(ctx, -16 * s, -17 * s, 38 * s, 6 * s, 3 * s); ctx.fill();
  // Pilot: leather cap, goggles, scarf in the wind.
  ctx.fillStyle = '#4a2e1a';
  ctx.beginPath(); ctx.arc(1 * s, -10 * s, 5 * s, Math.PI, 0); ctx.fill();
  ctx.fillStyle = '#9fe0ff'; ctx.fillRect(3 * s, -12.5 * s, 4.4 * s, 2.6 * s);
  const scarf = Math.sin(clock * 16) * 2 * s;
  ctx.strokeStyle = '#e8384f'; ctx.lineWidth = 2.2 * s; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(-3 * s, -8 * s); ctx.quadraticCurveTo(-10 * s, -9 * s + scarf, -16 * s, -7 * s - scarf); ctx.stroke();
  ctx.fillStyle = 'rgba(200,235,255,.7)';
  ctx.beginPath(); ctx.moveTo(6 * s, -9 * s); ctx.lineTo(10 * s, -14 * s); ctx.lineTo(11 * s, -9 * s); ctx.fill();
  // Laser turret and life buoy when held.
  if (state.held.laser > 0) { ctx.fillStyle = '#353b52'; roundRect(ctx, 12 * s, -22 * s, 13 * s, 4.5 * s, 2 * s); ctx.fill(); ctx.fillStyle = '#ff3b6b'; ctx.fillRect(24 * s, -21.2 * s, 3 * s, 3 * s); }
  if (state.held.buoys > 0) {
    ctx.strokeStyle = '#ff8a2a'; ctx.lineWidth = 4.2 * s;
    ctx.beginPath(); ctx.ellipse(-17 * s, 0, 6.5 * s, 8.5 * s, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#fff';
    for (const a of [0, Math.PI]) { ctx.beginPath(); ctx.ellipse(-17 * s, 0, 6.5 * s, 8.5 * s, 0, a - 0.3, a + 0.3); ctx.stroke(); }
  }
  // Navigation lights at night.
  if (state.night > 0.3) {
    const blink = Math.sin(clock * 6) > 0 ? 1 : 0.3;
    ctx.fillStyle = `rgba(255,60,60,${blink})`; ctx.beginPath(); ctx.arc(-15 * s, -14 * s, 1.8 * s, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = `rgba(80,255,120,${blink})`; ctx.beginPath(); ctx.arc(21 * s, -14 * s, 1.8 * s, 0, Math.PI * 2); ctx.fill();
  }
  // Propeller: translucent disc plus a blurred blade.
  const spinning = !state.sinking;
  const rate = state.idle ? 18 : 60;
  ctx.fillStyle = 'rgba(220,220,230,.22)';
  ctx.beginPath(); ctx.ellipse(32 * s, 0, 2.6 * s, 16 * s, 0, 0, Math.PI * 2); ctx.fill();
  const blade = spinning ? Math.sin(clock * rate) : 0.35;
  ctx.fillStyle = 'rgba(40,40,48,.85)';
  ctx.beginPath(); ctx.ellipse(32 * s, 0, 2 * s, Math.abs(blade) * 15 * s + 1.5 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffd36a';
  ctx.beginPath(); ctx.arc(32.5 * s, 0, 3 * s, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function drawCounter(ctx: CanvasRenderingContext2D, g: Geometry, planeY: number, m100: number, bet: number, flash: number, pop: number) {
  const s = g.scale;
  const amount = Math.floor(m100 / 100) * bet + Math.floor(((m100 % 100) * bet) / 100);
  const label = amount.toLocaleString('vi-VN');
  const height = 40 * s;
  const top = Math.max(52, planeY - 66 * s);
  ctx.save();
  ctx.translate(g.planeX, top + height / 2);
  ctx.scale(pop, pop);
  ctx.font = `900 ${Math.round(18 * s)}px system-ui, sans-serif`;
  const width = Math.max(ctx.measureText(label).width + 30 * s, 80 * s);
  const fill = ctx.createLinearGradient(0, -height / 2, 0, height / 2);
  if (flash > 0) { fill.addColorStop(0, 'rgba(34,170,100,.96)'); fill.addColorStop(1, 'rgba(10,90,50,.96)'); }
  else if (flash < 0) { fill.addColorStop(0, 'rgba(210,50,50,.96)'); fill.addColorStop(1, 'rgba(110,16,16,.96)'); }
  else { fill.addColorStop(0, 'rgba(26,44,80,.92)'); fill.addColorStop(1, 'rgba(8,16,34,.92)'); }
  ctx.shadowColor = flash > 0 ? 'rgba(80,255,160,.6)' : flash < 0 ? 'rgba(255,80,80,.6)' : 'rgba(0,0,0,.35)';
  ctx.shadowBlur = 14;
  ctx.fillStyle = fill;
  roundRect(ctx, -width / 2, -height / 2, width, height, 12 * s); ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,214,120,.9)'; ctx.lineWidth = 1.6 * s; ctx.stroke();
  ctx.fillStyle = fill;
  ctx.beginPath(); ctx.moveTo(-7 * s, height / 2 - 1); ctx.lineTo(0, height / 2 + 8 * s); ctx.lineTo(7 * s, height / 2 - 1); ctx.fill();
  ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffeab0';
  ctx.fillText(label, 0, 2 * s);
  ctx.font = `800 ${Math.round(11 * s)}px system-ui, sans-serif`;
  ctx.fillStyle = '#d4e6ff';
  ctx.fillText(multiplierLabel(m100), 0, 15 * s);
  ctx.restore();
}
