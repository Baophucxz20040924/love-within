import { MIST_SYMBOL_KEYS, ORB_TIERS } from './mistSymbols';

/**
 * Bitmaps for the Sương Đen grid, made the same way as slotSprites.ts: each symbol of the inline sprite is
 * serialised once and rasterised to a PNG at the device resolution, and cells show it as an <img>. 30 cells and
 * frequent tumbles make this matter even more than on Lò Rèn: a bitmap copy per cell instead of a gradient repaint.
 *
 * Keys: the eleven symbol keys, `orb-<tier>` for the five orb bodies and `queen` for Bà Chúa Sương.
 */

const urls = new Map<string, string>();
const listeners = new Set<() => void>();
let started = false;

export function mistSpriteUrl(key: string): string {
  return urls.get(key) ?? '';
}

export function onMistSpritesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}

function standaloneSvg(sprite: SVGSVGElement, symbolId: string, width: number, height: number): string | null {
  const symbol = sprite.querySelector(`symbol[id="${symbolId}"]`);
  if (!symbol) return null;
  const serializer = new XMLSerializer();
  const defs = sprite.querySelector(':scope > defs');
  const defsMarkup = defs ? serializer.serializeToString(defs) : '';
  let body = '';
  for (const child of Array.from(symbol.childNodes)) body += serializer.serializeToString(child);
  const viewBox = symbol.getAttribute('viewBox') ?? '0 0 100 100';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">${defsMarkup}${body}</svg>`;
}

async function rasterize(svg: string, width: number, height: number): Promise<string | null> {
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = svgUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

/** Serialise every drawing of the mounted sprite: SVG data URLs at once, PNGs a moment later. Safe to call twice. */
export function prepareMistSprites(sprite: SVGSVGElement | null): void {
  if (!sprite || started) return;
  started = true;
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  // Cells are at most ~80 CSS px; 112 px per dpr keeps symbols sharp (~5 MB of bitmaps at 3x).
  const size = Math.round(112 * dpr);
  const jobs: { key: string; id: string; width: number; height: number }[] = [
    ...MIST_SYMBOL_KEYS.filter(key => key !== 'orb').map(key => ({ key, id: `mist-sym-${key}`, width: size, height: size })),
    ...ORB_TIERS.map(tier => ({ key: `orb-${tier}`, id: `mist-orb-${tier}`, width: size, height: size })),
    { key: 'queen', id: 'mist-queen', width: Math.round(180 * dpr), height: Math.round(300 * dpr) },
  ];
  const sources = new Map<string, { svg: string; width: number; height: number }>();
  for (const job of jobs) {
    const svg = standaloneSvg(sprite, job.id, job.width, job.height);
    if (!svg) continue;
    sources.set(job.key, { svg, width: job.width, height: job.height });
    urls.set(job.key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }
  notify();
  void (async () => {
    let changed = false;
    for (const [key, source] of sources) {
      const png = await rasterize(source.svg, source.width, source.height);
      if (png) { urls.set(key, png); changed = true; }
    }
    if (changed) notify();
  })();
}
