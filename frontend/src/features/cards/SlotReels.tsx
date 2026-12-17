import { forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { SlotSymbolSprite, symbolKey } from './slotSymbols';
import { onSpritesChange, prepareSprites, spriteUrl, symbolSpriteUrl } from './slotSprites';
import { FRAME, SCATTER, WILD, columnOffsets } from './slotEngine';

/**
 * The forge: six columns of 3-4-5-5-4-3 cells, a spinning strip per column, and one canvas for embers.
 * React renders the DOM once; every change during play is a direct attribute write or a Web Animations API
 * animation on transform and opacity, so the page never re-renders per frame.
 */

export interface ReelOptions { fast: boolean; reducedMotion: boolean }
export type ParticleKind = 'ember' | 'spark' | 'gold' | 'moon';
export interface Point { x: number; y: number }

export interface ReelsHandle {
  /** Show a grid at rest. */
  setGrid(grid: number[]): void;
  /** Hide the cells and start every column turning. */
  beginSpin(options: ReelOptions): void;
  /** Two Moons are down: the column about to land blazes while the ones after it keep turning. */
  setBlazing(column: number | null): void;
  /** Viewport box of a column window, for effects along it. */
  columnBox(column: number): { x: number; top: number; bottom: number };
  /** Land a column on its final cells; resolves when it has come to rest. */
  landColumn(column: number, cells: number[], options: ReelOptions): Promise<void>;
  /** Light the winning cells and dim the rest. */
  showWins(cells: number[], options: ReelOptions): Promise<void>;
  clearHighlights(): void;
  /** Winning cells burst into embers. */
  explode(cells: number[], options: ReelOptions): Promise<void>;
  /** Framed winning cells burn into Wilds. */
  burn(cells: number[], options: ReelOptions): Promise<void>;
  /** Survivors fall, new cells drop in from above. `next` is the grid after the fall. */
  cascade(next: number[], removed: number[], options: ReelOptions): Promise<void>;
  pulseScatters(cells: number[]): void;
  setFreeMode(on: boolean): void;
  /** Pauses the decorative loops while a spin plays, so the frame budget goes to the reels. */
  setBusy(on: boolean): void;
  /** Centre of a cell, in viewport coordinates. */
  cellCenter(cell: number): Point;
  /** Particle effects. Points are viewport coordinates. */
  emit(point: Point, kind: ParticleKind, count: number): void;
  sparks(from: Point, to: Point, count: number): void;
  rain(durationMs: number, kind?: ParticleKind): void;
  stopEffects(): void;
}

interface Props {
  columnHeights: number[];
  reducedMotion: boolean;
}

const SPIN_NODES = 8;
/** Filler symbols shown while a column turns: one of each paying symbol, in a mixed order. */
const FILLER = [4, 1, 6, 3, 5, 0, 7, 2];
const EASE_LAND = 'cubic-bezier(.22, 1.25, .36, 1)';
const EASE_FALL = 'cubic-bezier(.45, .05, .55, 1.12)';
const MAX_PARTICLES = 260;

interface Particle { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; kind: ParticleKind; spin: number; hue: number; alive: boolean }

function makeParticle(): Particle {
  return { x: 0, y: 0, vx: 0, vy: 0, life: 0, age: 0, size: 0, kind: 'ember', spin: 0, hue: 0, alive: false };
}

/**
 * Promise around element.animate. On finish the last keyframe's transform and opacity are written inline and the
 * animation is cancelled, which is what commitStyles would do without forcing a style recalculation per node.
 */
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

function setSymbol(node: HTMLElement, value: number): void {
  const symbol = value % FRAME;
  const art = node.querySelector<HTMLImageElement>('img.slot-cell__art');
  const url = symbolSpriteUrl(symbol);
  if (art && url && art.getAttribute('src') !== url) art.src = url;
  node.dataset.sym = symbolKey(symbol);
  node.dataset.v = String(symbol);
  node.classList.toggle('has-frame', value >= FRAME);
}

/** Re-point every symbol image after the bitmaps are ready (SVG data URLs first, then PNGs). */
function refreshSprites(root: HTMLElement | null): void {
  if (!root) return;
  root.querySelectorAll<HTMLElement>('[data-v]').forEach(node => setSymbol(node, Number(node.dataset.v) + (node.classList.contains('has-frame') ? FRAME : 0)));
  const frame = spriteUrl('frame');
  if (frame) root.querySelectorAll<HTMLImageElement>('img.slot-cell__frame').forEach(image => { if (image.getAttribute('src') !== frame) image.src = frame; });
}

/** Memoised: the page re-renders on every spin state change, the forge must not. */
export const SlotReels = memo(forwardRef<ReelsHandle, Props>(function SlotReels({ columnHeights, reducedMotion }, ref) {
  const root = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const columnRefs = useRef<(HTMLDivElement | null)[]>([]);
  const stripRefs = useRef<(HTMLDivElement | null)[]>([]);
  const cellRefs = useRef<(HTMLDivElement | null)[]>([]);
  /** Node currently sitting at each cell index; cascades reorder it. */
  const nodeAt = useRef<HTMLElement[]>([]);
  const loops = useRef<(Animation | null)[]>([]);
  const cellPx = useRef(56);
  const particles = useRef<Particle[]>(Array.from({ length: MAX_PARTICLES }, makeParticle));
  const raf = useRef(0);
  const rainUntil = useRef(0);
  const rainKind = useRef<ParticleKind>('ember');
  const lastFrame = useRef(0);
  /** Canvas CSS size and scale, cached on resize so the frame loop never reads layout. */
  const canvasSize = useRef({ width: 0, height: 0, dpr: 1 });
  /** Pre-rendered glow sprites per particle kind; drawImage is far cheaper than a radial gradient per particle. */
  const sprites = useRef<Partial<Record<ParticleKind, HTMLCanvasElement>>>({});
  const offsets = useMemo(() => columnOffsets(columnHeights), [columnHeights]);
  const rows = Math.max(...columnHeights);

  function sprite(kind: ParticleKind): HTMLCanvasElement {
    const existing = sprites.current[kind];
    if (existing) return existing;
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d')!;
    const half = size / 2;
    if (kind === 'gold') {
      context.fillStyle = '#ffd27a';
      context.fillRect(half - 12, half - 6, 24, 12);
      context.fillStyle = 'rgba(255, 154, 42, .9)';
      context.fillRect(half - 12, half - 6, 24, 4);
    } else {
      const gradient = context.createRadialGradient(half, half, 0, half, half, half);
      const core = kind === 'moon' ? '#dfe4ff' : kind === 'spark' ? '#fff4c2' : '#ffd27a';
      gradient.addColorStop(0, core);
      gradient.addColorStop(0.35, kind === 'moon' ? '#9b8cff' : '#ff7a1a');
      gradient.addColorStop(1, kind === 'moon' ? 'rgba(124, 92, 255, 0)' : 'rgba(255, 122, 26, 0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, size, size);
    }
    sprites.current[kind] = canvas;
    return canvas;
  }

  useEffect(() => {
    nodeAt.current = cellRefs.current.filter((node): node is HTMLDivElement => Boolean(node));
  }, []);

  // Symbols are drawn once into bitmaps from the inline sprite; cells show them as <img>.
  useEffect(() => {
    const update = () => refreshSprites(root.current);
    const stop = onSpritesChange(update);
    prepareSprites(root.current?.querySelector<SVGSVGElement>('svg.slot-sprite') ?? null);
    update();
    return () => { stop(); };
  }, []);

  // Cell size follows the space inside the housing; everything else derives from the --cell custom property.
  useEffect(() => {
    const grid = gridRef.current;
    const forge = root.current;
    if (!grid || !forge) return;
    const apply = () => {
      const forgeStyle = getComputedStyle(forge);
      const housing = grid.parentElement;
      const housingStyle = housing ? getComputedStyle(housing) : null;
      const chrome = parseFloat(forgeStyle.paddingLeft) + parseFloat(forgeStyle.paddingRight)
        + (housingStyle ? parseFloat(housingStyle.paddingLeft) + parseFloat(housingStyle.paddingRight) + parseFloat(housingStyle.borderLeftWidth) + parseFloat(housingStyle.borderRightWidth) : 0);
      const gaps = (parseFloat(getComputedStyle(grid).columnGap) || 0) * (columnHeights.length - 1);
      const width = forge.clientWidth - chrome - gaps;
      // Width bound on phones; on laptops the height bound keeps the forge, plaque and controls on one screen.
      const byHeight = Math.floor((window.innerHeight - 500) / rows);
      const size = Math.max(36, Math.min(Math.floor(width / columnHeights.length), Math.max(44, Math.min(92, byHeight))));
      cellPx.current = size;
      grid.style.setProperty('--cell', `${size}px`);
      const canvas = canvasRef.current;
      if (canvas) {
        const rect = forge.getBoundingClientRect();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(rect.width * dpr);
        canvas.height = Math.round(rect.height * dpr);
        canvasSize.current = { width: rect.width, height: rect.height, dpr };
      }
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(forge);
    window.addEventListener('resize', apply);
    return () => { observer.disconnect(); window.removeEventListener('resize', apply); };
  }, [columnHeights.length, rows]);

  function positionOf(cell: number): { column: number; row: number } {
    let column = 0;
    while (column + 1 < offsets.length && cell >= offsets[column + 1]) column++;
    return { column, row: cell - offsets[column] };
  }

  function placeNode(node: HTMLElement, row: number): void {
    node.style.transform = `translateY(${row * cellPx.current}px)`;
    node.dataset.row = String(row);
  }

  // ---- particles ----------------------------------------------------------------------------------------------
  function spawn(x: number, y: number, kind: ParticleKind, vx: number, vy: number, life: number, size: number): void {
    const pool = particles.current;
    const particle = pool.find(p => !p.alive);
    if (!particle) return;
    Object.assign(particle, { x, y, vx, vy, life, age: 0, size, kind, spin: Math.random() * Math.PI * 2, hue: Math.random(), alive: true });
    if (!raf.current) {
      lastFrame.current = performance.now();
      raf.current = requestAnimationFrame(frame);
    }
  }

  function toCanvas(point: Point): Point {
    const forge = root.current;
    if (!forge) return point;
    const rect = forge.getBoundingClientRect();
    return { x: point.x - rect.left, y: point.y - rect.top };
  }

  function frame(now: number): void {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) { raf.current = 0; return; }
    const dt = Math.min(0.05, (now - lastFrame.current) / 1000);
    lastFrame.current = now;
    const { width, height, dpr } = canvasSize.current;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    if (now < rainUntil.current) {
      for (let i = 0; i < 2; i++) {
        const kind = rainKind.current;
        spawn(Math.random() * width, -10, kind, (Math.random() - 0.5) * 40, 60 + Math.random() * 90, 2.2 + Math.random() * 1.2, kind === 'gold' ? 7 + Math.random() * 5 : 3 + Math.random() * 3);
      }
    }
    let alive = 0;
    context.globalCompositeOperation = 'lighter';
    for (const p of particles.current) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) { p.alive = false; continue; }
      alive++;
      const gravity = p.kind === 'spark' ? 420 : p.kind === 'gold' ? 260 : p.kind === 'moon' ? 20 : 180;
      p.vy += gravity * dt;
      p.vx *= 1 - 0.8 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.spin += dt * 4;
      const t = p.age / p.life;
      const alpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      const image = sprite(p.kind);
      context.globalAlpha = Math.max(0, Math.min(1, alpha)) * 0.95;
      if (p.kind === 'gold') {
        context.save();
        context.translate(p.x, p.y);
        context.rotate(p.spin);
        context.drawImage(image, -p.size, -p.size, p.size * 2, p.size * 2);
        context.restore();
        continue;
      }
      const radius = p.size * (p.kind === 'spark' ? 1 - t * 0.6 : 1 - t * 0.4) * 1.9;
      context.drawImage(image, p.x - radius, p.y - radius, radius * 2, radius * 2);
    }
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    if (alive > 0 || now < rainUntil.current) raf.current = requestAnimationFrame(frame);
    else { raf.current = 0; context.clearRect(0, 0, width, height); }
  }

  useEffect(() => () => { if (raf.current) cancelAnimationFrame(raf.current); }, []);

  // ---- handle --------------------------------------------------------------------------------------------------
  useImperativeHandle(ref, () => ({
    setGrid(grid) {
      for (let cell = 0; cell < grid.length; cell++) {
        const node = nodeAt.current[cell];
        if (!node) continue;
        setSymbol(node, grid[cell]);
        placeNode(node, positionOf(cell).row);
        node.style.opacity = '1';
        node.className = `slot-cell${node.classList.contains('has-frame') ? ' has-frame' : ''}`;
        node.getAnimations().forEach(animation => animation.cancel());
      }
      stripRefs.current.forEach(strip => { if (strip) strip.style.display = 'none'; });
      loops.current.forEach(loop => loop?.cancel());
      loops.current = [];
      columnRefs.current.forEach(column => column?.classList.remove('is-spinning', 'is-blazing', 'is-landed'));
    },

    beginSpin(options) {
      const size = cellPx.current;
      columnHeights.forEach((height, column) => {
        const strip = stripRefs.current[column];
        const columnNode = columnRefs.current[column];
        if (!strip || !columnNode) return;
        for (let row = 0; row < height; row++) {
          const node = nodeAt.current[offsets[column] + row];
          if (node) { node.style.opacity = '0'; node.classList.remove('is-win', 'is-dim', 'is-scatter-land'); }
        }
        // The filler symbols were written once at mount (see the strip markup); the loop wraps on a repeated tail,
        // and only the top `height` nodes change when the column lands. Fewer <use> swaps keep style work small.
        strip.style.display = 'block';
        columnNode.classList.add('is-spinning');
        columnNode.classList.remove('is-landed', 'is-blazing');
        columnNode.classList.toggle('is-blur', !options.reducedMotion);
        loops.current[column]?.cancel();
        const from = -(SPIN_NODES + height) * size;
        const to = -height * size;
        if (options.reducedMotion) {
          strip.style.transform = `translateY(${to}px)`;
          loops.current[column] = null;
          return;
        }
        loops.current[column] = strip.animate([{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], { duration: options.fast ? 260 : 400, iterations: Infinity, easing: 'linear' });
      });
    },

    setBlazing(column) {
      columnRefs.current.forEach((node, index) => {
        if (!node) return;
        const on = index === column;
        node.classList.toggle('is-blazing', on);
        const loop = loops.current[index];
        if (loop && node.classList.contains('is-spinning')) loop.playbackRate = on ? 0.6 : 1;
      });
    },

    columnBox(column) {
      const window = columnRefs.current[column]?.querySelector('.slot-col__window');
      if (!window) return { x: 0, top: 0, bottom: 0 };
      const rect = window.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, top: rect.top, bottom: rect.bottom };
    },

    async landColumn(column, cells, options) {
      const strip = stripRefs.current[column];
      const columnNode = columnRefs.current[column];
      const height = columnHeights[column];
      const size = cellPx.current;
      if (!strip || !columnNode) return;
      const nodes = strip.children;
      for (let row = 0; row < height; row++) setSymbol(nodes[row] as HTMLElement, cells[row]);
      loops.current[column]?.cancel();
      loops.current[column] = null;
      columnNode.classList.remove('is-blur', 'is-blazing');
      if (options.reducedMotion) {
        strip.style.transform = 'translateY(0px)';
        await run(strip, [{ opacity: 0.4 }, { opacity: 1 }], { duration: 120 });
      } else {
        strip.style.transform = `translateY(${-SPIN_NODES * size}px)`;
        await run(strip, [{ transform: `translateY(${-SPIN_NODES * size}px)` }, { transform: 'translateY(0px)' }], { duration: options.fast ? 170 : 460, easing: EASE_LAND });
      }
      for (let row = 0; row < height; row++) {
        const node = nodeAt.current[offsets[column] + row];
        if (!node) continue;
        setSymbol(node, cells[row]);
        placeNode(node, row);
        node.style.opacity = '1';
      }
      // display:none keeps the idle strips (and their <use> shadow trees) out of every style recalculation.
      strip.style.display = 'none';
      columnNode.classList.remove('is-spinning');
      columnNode.classList.add('is-landed');
      window.setTimeout(() => columnNode.classList.remove('is-landed'), 400);
    },

    async showWins(cells, options) {
      const winning = new Set(cells);
      nodeAt.current.forEach((node, index) => {
        node.classList.toggle('is-win', winning.has(index));
        node.classList.toggle('is-dim', !winning.has(index));
      });
      root.current?.classList.add('is-winning');
      await wait(options.reducedMotion ? 250 : options.fast ? 300 : 600);
    },

    clearHighlights() {
      nodeAt.current.forEach(node => node.classList.remove('is-win', 'is-dim'));
      root.current?.classList.remove('is-winning');
    },

    async explode(cells, options) {
      const duration = options.reducedMotion ? 150 : options.fast ? 150 : 300;
      const centers = options.reducedMotion ? [] : cells.map(cell => this.cellCenter(cell));
      const jobs = cells.map((cell, position) => {
        const node = nodeAt.current[cell];
        if (!node) return Promise.resolve();
        if (!options.reducedMotion) {
          const point = centers[position];
          const count = options.fast ? 5 : 8;
          for (let i = 0; i < count; i++) {
            const angle = Math.random() * Math.PI * 2;
            const speed = 60 + Math.random() * 160;
            const local = toCanvas(point);
            spawn(local.x, local.y, 'ember', Math.cos(angle) * speed, Math.sin(angle) * speed - 60, 0.45 + Math.random() * 0.45, 1.6 + Math.random() * 2.2);
          }
        }
        node.classList.remove('is-win', 'is-dim');
        return run(node, options.reducedMotion
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [{ opacity: 1, transform: `${node.style.transform} scale(1)` }, { opacity: 1, transform: `${node.style.transform} scale(1.18)`, offset: 0.35 }, { opacity: 0, transform: `${node.style.transform} scale(0.4)` }],
        { duration, easing: 'ease-out' });
      });
      await Promise.all(jobs);
      for (const cell of cells) {
        const node = nodeAt.current[cell];
        if (node) { node.style.opacity = '0'; node.style.transform = `translateY(${Number(node.dataset.row) * cellPx.current}px)`; }
      }
    },

    async burn(cells, options) {
      const duration = options.reducedMotion ? 200 : options.fast ? 250 : 500;
      const jobs = cells.map(async cell => {
        const node = nodeAt.current[cell];
        if (!node) return;
        node.classList.remove('is-win', 'is-dim');
        node.classList.add('is-burning');
        if (!options.reducedMotion) {
          const local = toCanvas(this.cellCenter(cell));
          for (let i = 0; i < 10; i++) spawn(local.x + (Math.random() - 0.5) * 20, local.y + 10, 'spark', (Math.random() - 0.5) * 120, -120 - Math.random() * 160, 0.5 + Math.random() * 0.4, 1.5 + Math.random() * 2);
        }
        await wait(duration * 0.55);
        setSymbol(node, WILD);
        await wait(duration * 0.45);
        node.classList.remove('is-burning');
      });
      await Promise.all(jobs);
    },

    async cascade(next, removed, options) {
      const size = cellPx.current;
      const duration = options.reducedMotion ? 160 : options.fast ? 200 : 350;
      const removedSet = new Set(removed);
      const jobs: Promise<void>[] = [];
      const reordered: HTMLElement[] = nodeAt.current.slice();
      columnHeights.forEach((height, column) => {
        const offset = offsets[column];
        const survivors: HTMLElement[] = [];
        const freed: HTMLElement[] = [];
        for (let row = 0; row < height; row++) {
          const node = nodeAt.current[offset + row];
          (removedSet.has(offset + row) ? freed : survivors).push(node);
        }
        const newCount = freed.length;
        survivors.forEach((node, index) => {
          const row = newCount + index;
          const fromRow = Number(node.dataset.row);
          reordered[offset + row] = node;
          if (fromRow === row) return;
          node.dataset.row = String(row);
          jobs.push(run(node, [{ transform: `translateY(${fromRow * size}px)` }, { transform: `translateY(${row * size}px)` }], { duration: options.reducedMotion ? 120 : duration, easing: options.reducedMotion ? 'ease' : EASE_FALL }));
        });
        freed.forEach((node, index) => {
          // The bottom-most new cell is the first freed node; it starts just above the window.
          const row = newCount - 1 - index;
          reordered[offset + row] = node;
          setSymbol(node, next[offset + row]);
          node.classList.remove('is-win', 'is-dim', 'is-burning');
          node.dataset.row = String(row);
          node.style.opacity = '1';
          if (options.reducedMotion) {
            node.style.transform = `translateY(${row * size}px)`;
            jobs.push(run(node, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 }));
            return;
          }
          const start = -(newCount - row + 0.5) * size;
          node.style.transform = `translateY(${start}px)`;
          jobs.push(run(node, [{ transform: `translateY(${start}px)` }, { transform: `translateY(${row * size}px)` }], { duration: duration + index * 25, easing: EASE_FALL, delay: options.fast ? 0 : 20 * (newCount - 1 - index) }));
        });
      });
      await Promise.all(jobs);
      nodeAt.current = reordered;
      reordered.forEach((node, cell) => { node.dataset.i = String(cell); });
    },

    pulseScatters(cells) {
      for (const cell of cells) {
        const node = nodeAt.current[cell];
        if (!node) continue;
        node.classList.remove('is-scatter-land');
        void node.offsetWidth;
        node.classList.add('is-scatter-land');
        if (!reducedMotion) {
          const local = toCanvas(this.cellCenter(cell));
          for (let i = 0; i < 10; i++) spawn(local.x, local.y, 'moon', (Math.random() - 0.5) * 90, -40 - Math.random() * 60, 0.8 + Math.random() * 0.5, 2 + Math.random() * 2);
        }
      }
    },

    setFreeMode(on) { root.current?.classList.toggle('is-free', on); },

    setBusy(on) { root.current?.classList.toggle('is-busy', on); },

    cellCenter(cell) {
      const node = nodeAt.current[cell];
      if (!node) return { x: 0, y: 0 };
      const rect = node.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    },

    emit(point, kind, count) {
      if (reducedMotion) return;
      const local = toCanvas(point);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 40 + Math.random() * 140;
        spawn(local.x, local.y, kind, Math.cos(angle) * speed, Math.sin(angle) * speed - 40, 0.5 + Math.random() * 0.6, kind === 'gold' ? 6 + Math.random() * 4 : 2 + Math.random() * 3);
      }
    },

    sparks(from, to, count) {
      if (reducedMotion) return;
      const a = toCanvas(from);
      const b = toCanvas(to);
      for (let i = 0; i < count; i++) {
        const t = 0.35 + Math.random() * 0.4;
        const dx = b.x - a.x, dy = b.y - a.y;
        spawn(a.x + (Math.random() - 0.5) * 24, a.y + (Math.random() - 0.5) * 24, 'spark', dx / t + (Math.random() - 0.5) * 60, dy / t - 120 * t, t, 1.8 + Math.random() * 1.6);
      }
    },

    rain(durationMs, kind = 'ember') {
      if (reducedMotion) return;
      rainKind.current = kind;
      rainUntil.current = performance.now() + durationMs;
      if (!raf.current) { lastFrame.current = performance.now(); raf.current = requestAnimationFrame(frame); }
    },

    stopEffects() {
      rainUntil.current = 0;
      for (const particle of particles.current) particle.alive = false;
      loops.current.forEach(loop => loop?.cancel());
    },
  }), [columnHeights, offsets, reducedMotion]);

  let cellIndex = 0;
  return <div ref={root} className="slot-forge">
    <SlotSymbolSprite />
    <div className="slot-scene" aria-hidden="true">
      <span className="slot-scene__moon" />
      <svg className="slot-scene__skyline" viewBox="0 0 600 180" preserveAspectRatio="xMidYMax slice">
        <defs><linearGradient id="g-sky-town" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1a1330" /><stop offset="1" stopColor="#07060f" /></linearGradient></defs>
        <path d="M0 180 V120 L30 112 V90 L52 82 L74 90 V120 L96 116 V70 L110 56 L124 70 V110 L150 104 V84 L176 72 L202 84 V104 L226 100 V62 L240 44 L254 62 V98 L282 94 V74 L300 60 L318 74 V96 L346 100 V78 L372 64 L398 78 V104 L424 108 V66 L440 50 L456 66 V112 L480 118 V88 L504 76 L528 88 V118 L552 124 V100 L576 92 L600 104 V180 Z" fill="url(#g-sky-town)" />
        <g fill="#ffb347" opacity=".85">
          <rect x="58" y="96" width="6" height="8" /><rect x="104" y="82" width="5" height="7" /><rect x="114" y="92" width="5" height="7" /><rect x="160" y="88" width="6" height="8" /><rect x="186" y="92" width="6" height="8" />
          <rect x="236" y="70" width="5" height="7" /><rect x="246" y="82" width="5" height="7" /><rect x="292" y="80" width="6" height="8" /><rect x="306" y="86" width="5" height="7" /><rect x="358" y="84" width="6" height="8" /><rect x="384" y="90" width="6" height="8" />
          <rect x="436" y="74" width="5" height="7" /><rect x="446" y="86" width="5" height="7" /><rect x="492" y="92" width="6" height="8" /><rect x="516" y="96" width="6" height="8" /><rect x="562" y="104" width="6" height="8" />
        </g>
        <g fill="#ff7a1a" opacity=".55"><circle cx="117" cy="48" r="4" /><circle cx="121" cy="38" r="3" /><circle cx="247" cy="36" r="4" /><circle cx="252" cy="26" r="2.6" /><circle cx="448" cy="42" r="4" /><circle cx="453" cy="32" r="2.8" /></g>
        <path d="M0 180 V150 Q300 128 600 150 V180 Z" fill="#05060c" />
      </svg>
      <span className="slot-scene__ground" />
    </div>
    <div className="slot-forge__ash" aria-hidden="true"><span /><span /><span /></div>
    <div className="slot-housing">
      <svg className="slot-housing__corner is-tl" aria-hidden="true"><use href="#slot-ornament" /></svg>
      <svg className="slot-housing__corner is-tr" aria-hidden="true"><use href="#slot-ornament" /></svg>
      <svg className="slot-housing__corner is-bl" aria-hidden="true"><use href="#slot-ornament" /></svg>
      <svg className="slot-housing__corner is-br" aria-hidden="true"><use href="#slot-ornament" /></svg>
    <div ref={gridRef} className="slot-grid" style={{ '--rows': rows } as React.CSSProperties} role="img" aria-label="Lò rèn hình thoi, 6 cột">
      {columnHeights.map((height, column) => <div key={column} ref={node => { columnRefs.current[column] = node; }} className="slot-col" data-col={column} style={{ '--h': height, '--pad': (rows - height) / 2 } as React.CSSProperties}>
        {rows - height >= 2 && <svg className="slot-col__lamp" aria-hidden="true"><use href="#slot-lamp" /></svg>}
        <div className="slot-col__window">
          <span className="slot-col__blaze" aria-hidden="true" />
          <div ref={node => { stripRefs.current[column] = node; }} className="slot-strip" style={{ display: 'none' }} aria-hidden="true">
            {Array.from({ length: height + SPIN_NODES + height }, (_, i) => <div key={i} className="slot-strip__item" data-v={FILLER[((i < height ? i : i < height + SPIN_NODES ? i - height : i - height - SPIN_NODES) + column * 3) % SPIN_NODES]}><img className="slot-cell__art" alt="" draggable={false} decoding="async" /></div>)}
          </div>
          {Array.from({ length: height }, (_, row) => {
            const index = cellIndex++;
            return <div key={row} ref={node => { cellRefs.current[index] = node; }} className="slot-cell" data-i={index} data-row={row} data-sym="scatter" data-v={SCATTER} style={{ transform: `translateY(calc(${row} * var(--cell)))` }}>
              <span className="slot-cell__plate" aria-hidden="true" />
              <span className="slot-cell__glow" aria-hidden="true" />
              <img className="slot-cell__art" alt="" draggable={false} decoding="async" />
              <img className="slot-cell__frame" alt="" draggable={false} decoding="async" />
              <span className="slot-cell__flare" aria-hidden="true" />
            </div>;
          })}
        </div>
        {rows - height >= 2 && <span className="slot-col__pit" aria-hidden="true" />}
      </div>)}
    </div>
    </div>
    <canvas ref={canvasRef} className="slot-fx" aria-hidden="true" />
  </div>;
}));
