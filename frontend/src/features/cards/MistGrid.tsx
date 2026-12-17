import { forwardRef, memo, useEffect, useImperativeHandle, useRef } from 'react';
import { MistSymbolSprite, mistSymbolKey, orbTier } from './mistSymbols';
import { mistSpriteUrl, onMistSpritesChange, prepareMistSprites } from './mistSprites';
import { MIST_SCATTER, ORB } from './mistEngine';

/**
 * The gate of Sương Đen: a 6×5 grid of falling tiles inside a mossy stone arch, Bà Chúa Sương floating beside it,
 * and one canvas for mist particles and her lightning. React renders the DOM once; every change during play is a
 * direct attribute write or a Web Animations API animation on transform and opacity (plan/EMBER_GATES.md §4.7):
 * tiles are bitmaps, nothing animated carries a filter, and the decorative loops pause while a spin plays.
 */

export interface GridOptions { fast: boolean; reducedMotion: boolean }
export type ParticleKind = 'mist' | 'silver' | 'gold' | 'crystal';
export interface Point { x: number; y: number }
export type QueenPose = 'idle' | 'cast' | 'glow' | 'free';

export interface MistGridHandle {
  /** Show a grid at rest. */
  setGrid(grid: number[]): void;
  /** Every tile falls out through the bottom, left columns first. */
  dropOut(options: GridOptions): Promise<void>;
  /** A column's five tiles fall in from above and bounce; resolves when the column has settled. */
  landColumn(column: number, cells: number[], options: GridOptions): Promise<void>;
  /** Mist swirls on a column that is about to land with three Mắt Sương already down. */
  setSuspense(column: number | null): void;
  /** Mắt Sương opened: a violet ring spreads from the cell. */
  scatterLand(cell: number, options: GridOptions): void;
  /** Lightning from Bà Chúa Sương to each orb, flash, value pops. */
  orbLand(cells: number[], options: GridOptions): Promise<void>;
  /** Light the winning cells, dim the rest, float each symbol's amount over its cells. */
  showWins(wins: { cells: number[]; amount: number }[], options: GridOptions): Promise<void>;
  clearHighlights(): void;
  /** Winning tiles shatter into mist shards. */
  burst(cells: number[], options: GridOptions): Promise<void>;
  /** Survivors fall into the gaps, new tiles drop from above. `next` is the grid after the fall. */
  collapse(next: number[], removed: number[], options: GridOptions): Promise<void>;
  /** Each orb lights in turn and sends a spark to `target`; `onEach` fires as a spark arrives. */
  collectOrbs(cells: number[], target: Point, options: GridOptions, onEach?: (index: number) => void): Promise<void>;
  /** Big ×N stamp over the gate. */
  stamp(text: string, options: GridOptions): Promise<void>;
  setFreeMode(on: boolean): void;
  setBusy(on: boolean): void;
  setQueen(pose: QueenPose): void;
  cellCenter(cell: number): Point;
  queenHand(): Point;
  emit(point: Point, kind: ParticleKind, count: number): void;
  sparks(from: Point, to: Point, count: number): void;
  rain(durationMs: number, kind?: ParticleKind): void;
  stopEffects(): void;
}

interface Props { columns: number; rows: number; reducedMotion: boolean }

const EASE_LAND = 'cubic-bezier(.3, 1.3, .5, 1)';
const EASE_FALL = 'cubic-bezier(.5, 0, .85, .45)';
const MAX_PARTICLES = 220;
const MAX_BOLTS = 8;

interface Particle { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; kind: ParticleKind; alive: boolean; tx?: number; ty?: number }
interface Bolt { points: Point[]; age: number; life: number }

function run(element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions): Promise<void> {
  return new Promise(resolve => {
    let animation: Animation;
    try {
      animation = element.animate(keyframes, { fill: 'both', ...options });
    } catch {
      resolve();
      return;
    }
    const done = () => {
      const last = keyframes[keyframes.length - 1];
      const style = (element as HTMLElement).style;
      if (style) {
        if (typeof last.transform === 'string') style.transform = last.transform;
        if (last.opacity !== undefined) style.opacity = String(last.opacity);
      }
      try { animation.cancel(); } catch { /* ignore */ }
      resolve();
    };
    animation.addEventListener('finish', done, { once: true });
    animation.addEventListener('cancel', () => resolve(), { once: true });
  });
}

const wait = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

function setTile(node: HTMLElement, value: number): void {
  const art = node.querySelector<HTMLImageElement>('img.mist-cell__art');
  const label = node.querySelector<HTMLElement>('.mist-cell__value');
  const orb = value >= ORB;
  const key = orb ? `orb-${orbTier(value - ORB)}` : mistSymbolKey(value);
  const url = mistSpriteUrl(key);
  if (art && url && art.getAttribute('src') !== url) art.src = url;
  node.dataset.v = String(value);
  node.dataset.sym = orb ? 'orb' : mistSymbolKey(value);
  node.classList.toggle('is-orb', orb);
  node.classList.toggle('is-eye', value === MIST_SCATTER);
  if (label) label.textContent = orb ? `×${value - ORB}` : '';
}

function refreshSprites(root: HTMLElement | null): void {
  if (!root) return;
  root.querySelectorAll<HTMLElement>('.mist-cell[data-v]').forEach(node => setTile(node, Number(node.dataset.v)));
  const queen = root.querySelector<HTMLImageElement>('img.mist-queen__img');
  const url = mistSpriteUrl('queen');
  if (queen && url && queen.getAttribute('src') !== url) queen.src = url;
}

export const MistGrid = memo(forwardRef<MistGridHandle, Props>(function MistGrid({ columns, rows, reducedMotion }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const queenRef = useRef<HTMLDivElement>(null);
  const stampRef = useRef<HTMLDivElement>(null);
  const columnFx = useRef<(HTMLDivElement | null)[]>([]);
  const cellRefs = useRef<(HTMLDivElement | null)[]>([]);
  /** Tile node currently sitting at each cell index; collapses reorder it. */
  const nodeAt = useRef<HTMLElement[]>([]);
  const cellPx = useRef(60);
  const particles = useRef<Particle[]>(Array.from({ length: MAX_PARTICLES }, () => ({ x: 0, y: 0, vx: 0, vy: 0, life: 0, age: 0, size: 0, kind: 'mist' as ParticleKind, alive: false })));
  const bolts = useRef<Bolt[]>([]);
  const raf = useRef(0);
  const rainUntil = useRef(0);
  const rainKind = useRef<ParticleKind>('mist');
  const lastFrame = useRef(0);
  const canvasSize = useRef({ width: 0, height: 0, dpr: 1 });
  const glows = useRef<Partial<Record<ParticleKind, HTMLCanvasElement>>>({});
  const queenLoop = useRef<Animation | null>(null);
  const busy = useRef(false);

  const total = columns * rows;
  const positionOf = (cell: number) => ({ x: Math.floor(cell / rows) * cellPx.current, y: (cell % rows) * cellPx.current });
  const place = (node: HTMLElement, cell: number, dy = 0) => { const p = positionOf(cell); node.style.transform = `translate(${p.x}px, ${p.y + dy}px)`; };

  function glow(kind: ParticleKind): HTMLCanvasElement {
    const existing = glows.current[kind];
    if (existing) return existing;
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 32;
    const context = canvas.getContext('2d');
    if (context) {
      const colors: Record<ParticleKind, [string, string]> = {
        mist: ['rgba(214,186,255,1)', 'rgba(123,77,255,0)'], silver: ['rgba(255,255,255,1)', 'rgba(180,176,220,0)'],
        gold: ['rgba(255,243,196,1)', 'rgba(255,200,87,0)'], crystal: ['rgba(190,240,255,1)', 'rgba(76,201,240,0)'],
      };
      const [inner, outer] = colors[kind];
      const gradient = context.createRadialGradient(16, 16, 1, 16, 16, 16);
      gradient.addColorStop(0, inner);
      gradient.addColorStop(0.35, inner.replace(',1)', ',.75)'));
      gradient.addColorStop(1, outer);
      context.fillStyle = gradient;
      context.fillRect(0, 0, 32, 32);
    }
    glows.current[kind] = canvas;
    return canvas;
  }

  function stageRect(): DOMRect | null { return root.current?.getBoundingClientRect() ?? null; }
  function toStage(point: Point): Point { const rect = stageRect(); return rect ? { x: point.x - rect.left, y: point.y - rect.top } : point; }

  function spawn(point: Point, kind: ParticleKind, count: number, spread = 1, target?: Point): void {
    if (reducedMotion) return;
    const local = toStage(point);
    const localTarget = target ? toStage(target) : undefined;
    let made = 0;
    for (const p of particles.current) {
      if (p.alive) continue;
      const angle = Math.random() * Math.PI * 2;
      const speed = (40 + Math.random() * 160) * spread;
      p.x = local.x + (Math.random() - 0.5) * 10; p.y = local.y + (Math.random() - 0.5) * 10;
      p.vx = Math.cos(angle) * speed; p.vy = Math.sin(angle) * speed - 60;
      p.life = 0.5 + Math.random() * 0.6; p.age = 0; p.size = 4 + Math.random() * 8; p.kind = kind; p.alive = true;
      p.tx = localTarget?.x; p.ty = localTarget?.y;
      if (++made >= count) break;
    }
    ensureLoop();
  }

  function ensureLoop(): void {
    if (raf.current) return;
    lastFrame.current = performance.now();
    raf.current = requestAnimationFrame(frame);
  }

  function frame(now: number): void {
    raf.current = 0;
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const dt = Math.min(0.05, (now - lastFrame.current) / 1000);
    lastFrame.current = now;
    const { width, height, dpr } = canvasSize.current;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    let active = false;
    if (now < rainUntil.current && !reducedMotion) {
      active = true;
      for (let i = 0; i < 3; i++) {
        const p = particles.current.find(item => !item.alive);
        if (!p) break;
        p.x = Math.random() * width; p.y = -10; p.vx = (Math.random() - 0.5) * 40; p.vy = 120 + Math.random() * 160;
        p.life = 1.6; p.age = 0; p.size = 5 + Math.random() * 7; p.kind = rainKind.current; p.alive = true; p.tx = undefined; p.ty = undefined;
      }
    }
    context.globalCompositeOperation = 'lighter';
    for (const p of particles.current) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) { p.alive = false; continue; }
      active = true;
      if (p.tx !== undefined && p.ty !== undefined) {
        // Homing spark: ease towards the target, arriving at end of life.
        const t = p.age / p.life;
        p.x += (p.tx - p.x) * Math.min(1, dt * (4 + t * 14));
        p.y += (p.ty - p.y) * Math.min(1, dt * (4 + t * 14));
      } else {
        p.vy += 160 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
      }
      const fade = 1 - p.age / p.life;
      const size = p.size * (0.6 + fade * 0.8);
      context.globalAlpha = Math.min(1, fade * 1.4);
      context.drawImage(glow(p.kind), p.x - size, p.y - size, size * 2, size * 2);
    }
    context.globalAlpha = 1;
    for (const bolt of bolts.current) {
      bolt.age += dt;
      if (bolt.age >= bolt.life) continue;
      active = true;
      const alpha = 1 - bolt.age / bolt.life;
      for (const [widthPx, color] of [[6, `rgba(123,77,255,${alpha * 0.35})`], [2.2, `rgba(234,217,255,${alpha})`]] as const) {
        context.strokeStyle = color; context.lineWidth = widthPx; context.lineJoin = 'round'; context.lineCap = 'round';
        context.beginPath();
        bolt.points.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
        context.stroke();
      }
    }
    bolts.current = bolts.current.filter(bolt => bolt.age < bolt.life);
    context.globalCompositeOperation = 'source-over';
    if (active) raf.current = requestAnimationFrame(frame);
  }

  function addBolt(from: Point, to: Point): void {
    if (reducedMotion) return;
    const a = toStage(from), b = toStage(to);
    const points: Point[] = [a];
    const segments = 7;
    for (let i = 1; i < segments; i++) {
      const t = i / segments;
      const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
      const jitter = 14 * (1 - Math.abs(t - 0.5) * 1.2);
      points.push({ x: x + (Math.random() - 0.5) * jitter * 2, y: y + (Math.random() - 0.5) * jitter });
    }
    points.push(b);
    if (bolts.current.length >= MAX_BOLTS) bolts.current.shift();
    bolts.current.push({ points, age: 0, life: 0.18 });
    ensureLoop();
  }

  function layout(): void {
    const grid = gridRef.current, canvas = canvasRef.current, stage = root.current;
    if (!grid || !canvas || !stage) return;
    const px = grid.clientWidth / columns;
    cellPx.current = px;
    grid.style.setProperty('--mist-cell', `${px}px`);
    grid.style.height = `${px * rows}px`;
    nodeAt.current.forEach((node, cell) => { if (node && node.dataset.away !== '1') place(node, cell); });
    const rect = stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvasSize.current = { width: rect.width, height: rect.height, dpr };
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
  }

  useEffect(() => {
    nodeAt.current = cellRefs.current.slice(0, total) as HTMLElement[];
    layout();
    const observer = new ResizeObserver(() => layout());
    if (root.current) observer.observe(root.current);
    if (gridRef.current) observer.observe(gridRef.current);
    prepareMistSprites(root.current?.querySelector('svg.mist-sprite') ?? null);
    refreshSprites(root.current);
    const off = onMistSpritesChange(() => refreshSprites(root.current));
    return () => { observer.disconnect(); off(); if (raf.current) cancelAnimationFrame(raf.current); queenLoop.current?.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [columns, rows]);

  function startQueenLoop(): void {
    const queen = queenRef.current;
    if (!queen || reducedMotion || queenLoop.current || busy.current) return;
    if (!root.current?.closest('.mist-page:not(.is-calm)')) return;
    try {
      queenLoop.current = queen.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-6px)' }, { transform: 'translateY(0)' }], { duration: 4000, iterations: Infinity, easing: 'ease-in-out' });
    } catch { /* ignore */ }
  }
  function stopQueenLoop(): void { queenLoop.current?.cancel(); queenLoop.current = null; }
  useEffect(() => { startQueenLoop(); return stopQueenLoop; // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  const centerOf = (cell: number): Point => {
    const grid = gridRef.current;
    if (!grid) return { x: 0, y: 0 };
    const rect = grid.getBoundingClientRect();
    const p = positionOf(cell);
    return { x: rect.left + p.x + cellPx.current / 2, y: rect.top + p.y + cellPx.current / 2 };
  };
  const handPoint = (): Point => {
    const queen = queenRef.current;
    if (!queen) return { x: 0, y: 0 };
    const rect = queen.getBoundingClientRect();
    return { x: rect.left + rect.width * 0.92, y: rect.top + rect.height * 0.26 };
  };

  useImperativeHandle(ref, (): MistGridHandle => ({
    setGrid(grid) {
      nodeAt.current.forEach((node, cell) => {
        node.getAnimations().forEach(animation => animation.cancel());
        node.dataset.away = '0';
        node.classList.remove('is-win', 'is-dim', 'is-flash');
        setTile(node, grid[cell]);
        node.style.opacity = '1';
        place(node, cell);
      });
      root.current?.querySelectorAll('.mist-winpop').forEach(node => node.remove());
    },

    async dropOut(options) {
      const duration = options.reducedMotion ? 1 : options.fast ? 160 : 300;
      const colGap = options.reducedMotion ? 0 : options.fast ? 20 : 40;
      const rowGap = options.reducedMotion ? 0 : options.fast ? 12 : 25;
      const fall = cellPx.current * (rows + 1);
      const jobs: Promise<void>[] = [];
      nodeAt.current.forEach((node, cell) => {
        const column = Math.floor(cell / rows), row = cell % rows;
        const p = positionOf(cell);
        const delay = column * colGap + (rows - 1 - row) * rowGap;
        node.dataset.away = '1';
        node.classList.remove('is-win', 'is-dim');
        jobs.push(run(node, [
          { transform: `translate(${p.x}px, ${p.y}px)`, opacity: 1 },
          { transform: `translate(${p.x}px, ${p.y + fall}px)`, opacity: 1 },
        ], { duration, delay, easing: EASE_FALL }));
      });
      root.current?.querySelectorAll('.mist-winpop').forEach(node => node.remove());
      await Promise.all(jobs);
      nodeAt.current.forEach(node => { node.style.opacity = '0'; });
    },

    async landColumn(column, cells, options) {
      const duration = options.reducedMotion ? 1 : options.fast ? 220 : 380;
      const rowGap = options.reducedMotion ? 0 : options.fast ? 15 : 30;
      const bounce = options.reducedMotion ? 0 : options.fast ? 60 : 90;
      const bouncePx = cellPx.current * 0.06;
      const jobs: Promise<void>[] = [];
      for (let row = 0; row < rows; row++) {
        const cell = column * rows + row;
        const node = nodeAt.current[cell];
        node.getAnimations().forEach(animation => animation.cancel());
        setTile(node, cells[row]);
        node.dataset.away = '0';
        node.style.opacity = '1';
        const p = positionOf(cell);
        const from = -cellPx.current * (rows - row + 1);
        const delay = (rows - 1 - row) * rowGap;
        jobs.push((async () => {
          await run(node, [{ transform: `translate(${p.x}px, ${from}px)` }, { transform: `translate(${p.x}px, ${p.y}px)` }], { duration, delay, easing: EASE_FALL });
          if (bounce) await run(node, [{ transform: `translate(${p.x}px, ${p.y}px)` }, { transform: `translate(${p.x}px, ${p.y - bouncePx}px)` }, { transform: `translate(${p.x}px, ${p.y}px)` }], { duration: bounce, easing: 'ease-out' });
        })());
      }
      await Promise.all(jobs);
    },

    setSuspense(column) {
      columnFx.current.forEach((node, index) => node?.classList.toggle('is-suspense', column === index));
      gridRef.current?.classList.toggle('has-suspense', column !== null);
    },

    scatterLand(cell, options) {
      const node = nodeAt.current[cell];
      if (!node || options.reducedMotion) return;
      const ring = document.createElement('span');
      ring.className = 'mist-ring';
      node.appendChild(ring);
      void run(ring, [{ transform: 'scale(.4)', opacity: 0.9 }, { transform: 'scale(2.4)', opacity: 0 }], { duration: options.fast ? 320 : 500, easing: 'ease-out' }).then(() => ring.remove());
      void run(node, [{ transform: `${node.style.transform} scale(1)` }, { transform: `${node.style.transform} scale(1.14)` }, { transform: `${node.style.transform} scale(1)` }], { duration: options.fast ? 260 : 420, easing: 'ease-out' });
      spawn(centerOf(cell), 'mist', 14, 0.8);
    },

    async orbLand(cells, options) {
      if (!cells.length) return;
      const boltMs = options.reducedMotion ? 0 : options.fast ? 100 : 180;
      const flashMs = options.reducedMotion ? 1 : options.fast ? 150 : 250;
      queenRef.current?.setAttribute('data-pose', 'cast');
      const hand = handPoint();
      for (const cell of cells) {
        if (!options.reducedMotion) addBolt(hand, centerOf(cell));
        spawn(centerOf(cell), 'mist', 10, 0.6);
      }
      await wait(boltMs);
      await Promise.all(cells.map(cell => {
        const node = nodeAt.current[cell];
        node.classList.add('is-flash');
        const label = node.querySelector<HTMLElement>('.mist-cell__value');
        const pop = label ? run(label, [{ transform: 'scale(1)' }, { transform: 'scale(1.7)' }, { transform: 'scale(1)' }], { duration: flashMs * 1.6, easing: 'ease-out' }) : Promise.resolve();
        return Promise.all([pop, wait(flashMs)]).then(() => node.classList.remove('is-flash'));
      }));
      queenRef.current?.setAttribute('data-pose', busy.current ? 'busy' : 'idle');
    },

    async showWins(wins, options) {
      const duration = options.reducedMotion ? 1 : options.fast ? 350 : 750;
      const winning = new Set<number>();
      for (const win of wins) for (const cell of win.cells) winning.add(cell);
      nodeAt.current.forEach((node, cell) => {
        node.classList.toggle('is-win', winning.has(cell));
        node.classList.toggle('is-dim', !winning.has(cell));
      });
      const grid = gridRef.current;
      if (grid) {
        for (const win of wins) {
          let sx = 0, sy = 0;
          for (const cell of win.cells) { const p = positionOf(cell); sx += p.x; sy += p.y; }
          const pop = document.createElement('span');
          pop.className = 'mist-winpop mist-tabular';
          pop.textContent = win.amount.toLocaleString('vi-VN');
          const x = sx / win.cells.length + cellPx.current / 2, y = sy / win.cells.length + cellPx.current / 2;
          pop.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
          grid.appendChild(pop);
          void run(pop, [
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(.6)`, opacity: 0 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(1.1)`, opacity: 1, offset: 0.3 },
            { transform: `translate(${x}px, ${y - 18}px) translate(-50%, -50%) scale(1)`, opacity: 1 },
          ], { duration: duration + 150, easing: 'ease-out' });
        }
      }
      if (!options.reducedMotion) {
        for (const cell of winning) {
          const node = nodeAt.current[cell];
          const base = node.style.transform;
          void run(node, [{ transform: `${base} scale(1)` }, { transform: `${base} scale(1.08)` }, { transform: `${base} scale(1)` }], { duration: Math.min(420, duration), easing: 'ease-in-out' });
        }
      }
      await wait(duration);
    },

    clearHighlights() {
      nodeAt.current.forEach(node => node.classList.remove('is-win', 'is-dim'));
      root.current?.querySelectorAll('.mist-winpop').forEach(node => node.remove());
    },

    async burst(cells, options) {
      const duration = options.reducedMotion ? 1 : options.fast ? 150 : 300;
      root.current?.querySelectorAll('.mist-winpop').forEach(node => node.remove());
      const jobs = cells.map(cell => {
        const node = nodeAt.current[cell];
        node.classList.remove('is-win', 'is-dim');
        const base = node.style.transform;
        if (!options.reducedMotion) spawn(centerOf(cell), node.dataset.sym && ['ruby', 'amethyst', 'topaz', 'emerald', 'sapphire'].includes(node.dataset.sym) ? 'crystal' : 'silver', 7, 0.9);
        return run(node, [{ transform: `${base} scale(1)`, opacity: 1 }, { transform: `${base} scale(1.25)`, opacity: 0.9, offset: 0.35 }, { transform: `${base} scale(.2)`, opacity: 0 }], { duration, easing: 'ease-in' });
      });
      nodeAt.current.forEach(node => node.classList.remove('is-dim'));
      await Promise.all(jobs);
    },

    async collapse(next, removed, options) {
      const duration = options.reducedMotion ? 1 : options.fast ? 180 : 320;
      const colGap = options.reducedMotion ? 0 : options.fast ? 0 : 25;
      const gone = new Set(removed);
      const jobs: Promise<void>[] = [];
      const mapping: HTMLElement[] = nodeAt.current.slice();
      for (let column = 0; column < columns; column++) {
        const offset = column * rows;
        const freed: HTMLElement[] = [];
        let write = rows - 1;
        // Survivors from the bottom up keep their node and slide down.
        for (let row = rows - 1; row >= 0; row--) {
          const cell = offset + row;
          const node = nodeAt.current[cell];
          if (gone.has(cell)) { freed.push(node); continue; }
          const target = offset + write;
          mapping[target] = node;
          if (target !== cell) {
            const from = positionOf(cell), to = positionOf(target);
            jobs.push(run(node, [{ transform: `translate(${from.x}px, ${from.y}px)` }, { transform: `translate(${to.x}px, ${to.y}px)` }], { duration, delay: column * colGap, easing: EASE_LAND }));
          }
          write--;
        }
        // Freed nodes become the new tiles entering from above, lowest row first.
        let entering = 0;
        for (let row = write; row >= 0; row--) {
          const target = offset + row;
          const node = freed[entering++];
          if (!node) continue;
          mapping[target] = node;
          node.getAnimations().forEach(animation => animation.cancel());
          setTile(node, next[target]);
          const to = positionOf(target);
          const from = -cellPx.current * (write - row + 2);
          node.style.opacity = '1';
          jobs.push(run(node, [{ transform: `translate(${to.x}px, ${from}px)`, opacity: 1 }, { transform: `translate(${to.x}px, ${to.y}px)`, opacity: 1 }], { duration: duration + 60, delay: column * colGap + (write - row) * 20, easing: EASE_FALL }));
        }
      }
      nodeAt.current = mapping;
      await Promise.all(jobs);
      // Settle: the engine's grid is the truth for every tile.
      nodeAt.current.forEach((node, cell) => { setTile(node, next[cell]); place(node, cell); node.style.opacity = '1'; });
    },

    async collectOrbs(cells, target, options, onEach) {
      const step = options.reducedMotion ? 0 : options.fast ? 60 : 120;
      for (let index = 0; index < cells.length; index++) {
        const node = nodeAt.current[cells[index]];
        node.classList.add('is-flash');
        const from = centerOf(cells[index]);
        if (!options.reducedMotion) {
          const local = toStage(from);
          const localTarget = toStage(target);
          let made = 0;
          for (const p of particles.current) {
            if (p.alive) continue;
            p.x = local.x; p.y = local.y; p.vx = 0; p.vy = 0; p.life = 0.45; p.age = 0; p.size = 7 + Math.random() * 5; p.kind = 'mist'; p.alive = true;
            p.tx = localTarget.x; p.ty = localTarget.y;
            if (++made >= 6) break;
          }
          ensureLoop();
        }
        await wait(step);
        node.classList.remove('is-flash');
        onEach?.(index);
      }
    },

    async stamp(text, options) {
      const node = stampRef.current;
      if (!node) return;
      node.textContent = text;
      node.classList.add('is-on');
      const duration = options.reducedMotion ? 1 : options.fast ? 260 : 500;
      await run(node, [
        { transform: 'translate(-50%, -50%) scale(2.2) rotate(-8deg)', opacity: 0 },
        { transform: 'translate(-50%, -50%) scale(1) rotate(-6deg)', opacity: 1, offset: 0.45 },
        { transform: 'translate(-50%, -50%) scale(1.04) rotate(-6deg)', opacity: 1 },
      ], { duration, easing: 'cubic-bezier(.2, 1.4, .4, 1)' });
      if (!options.reducedMotion) spawn(centerOf(Math.floor(total / 2)), 'silver', 22, 1.3);
      await wait(options.reducedMotion ? 1 : options.fast ? 350 : 700);
      await run(node, [{ transform: 'translate(-50%, -50%) scale(1.04) rotate(-6deg)', opacity: 1 }, { transform: 'translate(-50%, -50%) scale(.9) rotate(-6deg)', opacity: 0 }], { duration: options.reducedMotion ? 1 : 180, easing: 'ease-in' });
      node.classList.remove('is-on');
    },

    setFreeMode(on) {
      root.current?.classList.toggle('is-free', on);
      queenRef.current?.setAttribute('data-pose', on ? 'free' : busy.current ? 'busy' : 'idle');
    },

    setBusy(on) {
      busy.current = on;
      root.current?.classList.toggle('is-busy', on);
      if (on) stopQueenLoop(); else startQueenLoop();
    },

    setQueen(pose) { queenRef.current?.setAttribute('data-pose', pose); },
    cellCenter: centerOf,
    queenHand: handPoint,
    emit(point, kind, count) { spawn(point, kind, count); },
    sparks(from, to, count) { spawn(from, 'mist', count, 0.4, to); },
    rain(durationMs, kind = 'mist') { if (reducedMotion) return; rainUntil.current = performance.now() + durationMs; rainKind.current = kind; ensureLoop(); },
    stopEffects() { rainUntil.current = 0; for (const p of particles.current) p.alive = false; bolts.current = []; },
  }), [columns, rows, reducedMotion, total]);

  return <div ref={root} className="mist-stage" aria-hidden="true">
    <MistSymbolSprite />
    <div className="mist-scene">
      <span className="mist-scene__moon" />
      <span className="mist-scene__fog mist-scene__fog--a" />
      <span className="mist-scene__fog mist-scene__fog--b" />
      <span className="mist-scene__ruin mist-scene__ruin--l" />
      <span className="mist-scene__ruin mist-scene__ruin--r" />
    </div>
    <div ref={queenRef} className="mist-queen" data-pose="idle">
      <span className="mist-queen__aura" />
      <img className="mist-queen__img" alt="" draggable={false} />
    </div>
    <div className="mist-gate">
      <span className="mist-gate__pillar mist-gate__pillar--l"><i className="mist-gate__flame" /></span>
      <div ref={gridRef} className="mist-grid" style={{ '--mist-cols': columns, '--mist-rows': rows } as React.CSSProperties}>
        {Array.from({ length: columns }, (_, column) => <div key={`fx-${column}`} ref={node => { columnFx.current[column] = node; }} className="mist-col-fx" style={{ left: `calc(${column} * var(--mist-cell, 60px))` }} />)}
        {Array.from({ length: total }, (_, cell) => <div key={cell} ref={node => { cellRefs.current[cell] = node; }} className="mist-cell" data-cell={cell}>
          <img className="mist-cell__art" alt="" draggable={false} />
          <span className="mist-cell__value mist-tabular" />
        </div>)}
      </div>
      <span className="mist-gate__pillar mist-gate__pillar--r"><i className="mist-gate__flame" /></span>
    </div>
    <canvas ref={canvasRef} className="mist-fx" />
    <div ref={stampRef} className="mist-stamp" />
  </div>;
}));
