import { SYMBOL_KEYS } from './slotSymbols';

/**
 * Symbol bitmaps for the reels. Inline SVG with many gradients is repainted from scratch whenever anything near it
 * animates, which on WebKit at 3x pixel density drops the slot to one or two frames a second (iPhone: a tap on Quay
 * seems to do nothing until the app is backgrounded). Each symbol is therefore drawn once into a PNG at the device
 * resolution, and cells show it as an <img>: switching a symbol is one `src` write and painting is a bitmap copy.
 *
 * The source artwork stays the inline sprite in slotSymbols.tsx; this module serialises it, so there is one drawing.
 */

const urls = new Map<string, string>();
const listeners = new Set<() => void>();
let started = false;

/** Image URL for a symbol id (0..9) or 'frame'. Empty until the sprite has been prepared. */
export function spriteUrl(key: string): string {
  return urls.get(key) ?? '';
}

export function symbolSpriteUrl(id: number): string {
  return spriteUrl(SYMBOL_KEYS[id] ?? 'gemBlue');
}

/** Called whenever better images become available (SVG first, then PNG). Returns an unsubscribe function. */
export function onSpritesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}

function standaloneSvg(sprite: SVGSVGElement, symbolId: string, size: number): string | null {
  const symbol = sprite.querySelector(`symbol[id="${symbolId}"]`);
  if (!symbol) return null;
  const serializer = new XMLSerializer();
  const defs = sprite.querySelector(':scope > defs');
  const defsMarkup = defs ? serializer.serializeToString(defs) : '';
  let body = '';
  for (const child of Array.from(symbol.childNodes)) body += serializer.serializeToString(child);
  const viewBox = symbol.getAttribute('viewBox') ?? '0 0 100 100';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}">${defsMarkup}${body}</svg>`;
}

async function rasterize(svg: string, size: number): Promise<string | null> {
  const svgUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.decoding = 'async';
    image.src = svgUrl;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, size, size);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    return blob ? URL.createObjectURL(blob) : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

/**
 * Serialise every symbol of the mounted sprite. SVG data URLs are ready at once so the reels never show blanks;
 * PNGs at the device resolution replace them a moment later. Safe to call more than once.
 */
export function prepareSprites(sprite: SVGSVGElement | null): void {
  if (!sprite || started) return;
  started = true;
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  // Cells are at most ~92 CSS px; 128 px per dpr keeps symbols sharp without wasting memory (~6 MB at 3x).
  const size = Math.round(128 * dpr);
  const keys = [...SYMBOL_KEYS, 'frame'] as const;
  const sources = new Map<string, string>();
  for (const key of keys) {
    const svg = standaloneSvg(sprite, key === 'frame' ? 'slot-frame' : `slot-sym-${key}`, size);
    if (!svg) continue;
    sources.set(key, svg);
    urls.set(key, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  }
  notify();
  void (async () => {
    let changed = false;
    for (const [key, svg] of sources) {
      const png = await rasterize(svg, size);
      if (png) { urls.set(key, png); changed = true; }
    }
    if (changed) notify();
  })();
}
