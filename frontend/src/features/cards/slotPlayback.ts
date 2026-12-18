import type { MultiplierBarHandle } from './SlotMultiplierBar';
import type { Point, ReelsHandle } from './SlotReels';
import type { CelebrationTier, SlotAudio } from './slotAudio';
import { SCATTER, columnOffsets } from './slotEngine';
import type { SlotMath, SlotRound, SlotSpinResult } from './slotTypes';

/**
 * Plays a server script on the forge: columns land, wins light up, symbols burst or burn into Wilds, survivors
 * fall, the multiplier climbs, free spins open and close, and the round ends with a celebration when it earned
 * one. Timings follow plan/EMBER_SLOT.md §4.2 (normal / fast). Everything awaits Web Animations promises, so the
 * React tree is untouched while it runs.
 */

export type OverlayKind = 'freeIntro' | 'freeOutro' | 'celebration' | 'maxWin';
export interface Overlay {
  kind: OverlayKind;
  amount: number;
  bet: number;
  tier?: CelebrationTier;
  spins?: number;
  /** Auto-dismiss after this many ms; a tap dismisses earlier. 0 means it waits for the player's button. */
  durationMs: number;
}

export interface PlaybackDeps {
  reels: ReelsHandle;
  bar: MultiplierBarHandle;
  audio: SlotAudio;
  math: SlotMath;
  fast: boolean;
  reducedMotion: boolean;
  haptics: boolean;
  signal: AbortSignal;
  /** When the reels started turning, so the first spin always shows at least the minimum spin time. */
  spinStartedAt: number;
  onStatus(text: string): void;
  /** Running total of this spin after each winning step. */
  onTotal(total: number): void;
  onFreeSpin(current: number, total: number, featureWin: number): void;
  /** Show an overlay; resolves when it is dismissed. */
  overlay(overlay: Overlay): Promise<void>;
  /** Centre of the lit multiplier step, for sparks. */
  barTarget(): Point | null;
}

export class PlaybackCancelled extends Error { constructor() { super('playback cancelled'); this.name = 'PlaybackCancelled'; } }

/** Normal / fast, in ms. Column stops are deliberately unhurried in normal mode; the blaze hold is the suspense beat per column once two Moons are down. */
const T = {
  minSpin: [900, 220], stagger: [240, 55], blazeHold: [1100, 480], freeMinSpin: [650, 180], freeStagger: [180, 45],
  showWin: [600, 300], multiplier: [300, 150], beat: [250, 100], freeGap: [500, 200],
} as const;

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) { reject(new PlaybackCancelled()); return; }
  const timer = window.setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { window.clearTimeout(timer); reject(new PlaybackCancelled()); };
  signal.addEventListener('abort', onAbort, { once: true });
});

export function celebrationTier(totalWin: number, bet: number, capped: boolean): CelebrationTier | null {
  if (capped) return 'max';
  const multiple = totalWin / bet;
  if (multiple >= 50) return 'super';
  if (multiple >= 25) return 'mega';
  if (multiple >= 10) return 'big';
  return null;
}

export const formatEmber = (value: number): string => value.toLocaleString('vi-VN');

function columnsOf(math: SlotMath, grid: number[]): number[][] {
  const offsets = columnOffsets(math.columnHeights);
  return math.columnHeights.map((height, column) => grid.slice(offsets[column], offsets[column] + height));
}

function vibrate(pattern: number | number[], enabled: boolean): void {
  if (!enabled) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

export async function playSpin(result: SlotSpinResult, deps: PlaybackDeps): Promise<void> {
  const { reels, bar, audio, math, signal } = deps;
  const speed = deps.fast ? 1 : 0;
  const options = { fast: deps.fast, reducedMotion: deps.reducedMotion };
  const check = () => { if (signal.aborted) throw new PlaybackCancelled(); };
  const freeStart = math.multiplierSteps.indexOf(math.freeStartMultiplier);
  let total = 0;

  /** Embers rise along a blazing column while it holds. */
  async function blazeEmbers(column: number, holdMs: number): Promise<void> {
    if (deps.reducedMotion) { await wait(holdMs, signal); return; }
    const box = reels.columnBox(column);
    const steps = Math.max(1, Math.floor(holdMs / 110));
    for (let i = 0; i < steps; i++) {
      reels.emit({ x: box.x + (Math.random() - 0.5) * 24, y: box.bottom - 6 }, 'ember', 3);
      if (i % 3 === 0) reels.emit({ x: box.x + (Math.random() - 0.5) * 30, y: box.top + (box.bottom - box.top) * Math.random() }, 'spark', 2);
      await wait(holdMs / steps, signal);
    }
  }

  async function land(grid: number[], minSpin: number, stagger: number, startedAt: number): Promise<void> {
    const columns = columnsOf(math, grid);
    const offsets = columnOffsets(math.columnHeights);
    const elapsed = performance.now() - startedAt;
    if (elapsed < minSpin) await wait(minSpin - elapsed, signal);
    const landings: Promise<void>[] = [];
    let scattersSeen = 0;
    let sequential = false;
    const settle = (column: number, cells: number[]) => reels.landColumn(column, cells, options).then(() => {
      audio.reelStop(column);
      const scatterCells = cells.map((value, row) => (value === SCATTER ? offsets[column] + row : -1)).filter(index => index >= 0);
      if (scatterCells.length) { reels.pulseScatters(scatterCells); audio.scatter(); }
    });
    for (let column = 0; column < columns.length; column++) {
      check();
      const cells = columns[column];
      // Two Moons already down: from here every column lands on its own, blazing while it holds, the ones after
      // it still turning. Only when the grid really shows two Moons, in both speed modes.
      if (!sequential && scattersSeen >= math.scatter.trigger - 1) {
        sequential = true;
        await Promise.all(landings);
        audio.anticipation();
      }
      if (sequential) {
        reels.setBlazing(column);
        audio.blaze(column);
        await blazeEmbers(column, T.blazeHold[speed]);
        check();
        await settle(column, cells);
        reels.setBlazing(null);
      } else {
        landings.push(settle(column, cells));
        if (column < columns.length - 1) await wait(stagger, signal);
      }
      scattersSeen += cells.filter(value => value === SCATTER).length;
    }
    await Promise.all(landings);
    audio.stopReel();
  }

  async function playRound(round: SlotRound, startStep: number, free: boolean): Promise<void> {
    for (let index = 0; index < round.steps.length; index++) {
      check();
      const step = round.steps[index];
      const stepIndex = Math.min(startStep + index, math.multiplierSteps.length - 1);
      if (index === 0) bar.setStep(stepIndex);
      if (step.wins.length === 0) break;
      if (free) audio.setMusicIntensity(index + 1);
      const cells = [...new Set(step.wins.flatMap(win => win.cells))];
      const ways = step.wins.reduce((sum, win) => sum + win.ways, 0);
      audio.win(stepIndex);
      deps.onStatus(`${ways.toLocaleString('vi-VN')} cách${step.multiplier > 1 ? ` · ×${step.multiplier}` : ''}`);
      total += step.win;
      deps.onTotal(total);
      await reels.showWins(cells, options);
      check();
      const wilds = new Set(step.wilds);
      const removed = cells.filter(cell => !wilds.has(cell));
      if (step.wilds.length) {
        audio.burn();
        vibrate(20, deps.haptics);
        await reels.burn(step.wilds, options);
      }
      audio.explode(removed.length);
      await reels.explode(removed, options);
      reels.clearHighlights();
      const next = round.steps[index + 1];
      if (!next) break;
      const nextIndex = Math.min(stepIndex + 1, math.multiplierSteps.length - 1);
      bar.setStep(nextIndex, { pulse: true });
      audio.multiplier(nextIndex);
      const target = deps.barTarget();
      if (target && !deps.reducedMotion) for (const cell of removed.slice(0, 6)) reels.sparks(reels.cellCenter(cell), target, 4);
      audio.drop();
      await reels.cascade(next.grid, removed, options);
    }
  }

  // ---- base spin ---------------------------------------------------------------------------------------------
  bar.setMode('base');
  bar.setStep(0);
  deps.onStatus('');
  await land(result.base.steps[0].grid, T.minSpin[speed], T.stagger[speed], deps.spinStartedAt);
  await playRound(result.base, 0, false);

  // ---- free spins ----------------------------------------------------------------------------------------------
  if (result.free.length) {
    audio.freeSpinsIntro();
    vibrate([30, 40, 30], deps.haptics);
    await wait(T.beat[speed], signal);
    // The feature waits for the player: the banner stays until they press Quay ngay.
    await deps.overlay({ kind: 'freeIntro', amount: 0, bet: result.bet, spins: result.base.awarded, durationMs: 0 });
    check();
    reels.setFreeMode(true);
    bar.setMode('free');
    audio.startMusic();
    let scheduled = result.base.awarded;
    let featureWin = 0;
    try {
      for (let index = 0; index < result.free.length; index++) {
        check();
        const round = result.free[index];
        deps.onFreeSpin(index + 1, scheduled, featureWin);
        bar.setStep(freeStart);
        audio.setMusicIntensity(0);
        reels.beginSpin(options);
        audio.startReel();
        const startedAt = performance.now();
        await land(round.steps[0].grid, T.freeMinSpin[speed], T.freeStagger[speed], startedAt);
        await playRound(round, freeStart, true);
        featureWin += round.win;
        if (round.awarded > 0) {
          scheduled += round.awarded;
          deps.onStatus(`+${round.awarded} lượt miễn phí`);
          audio.scatter();
          vibrate(25, deps.haptics);
          await wait(T.freeGap[speed] * 2, signal);
        }
        deps.onFreeSpin(index + 1, scheduled, featureWin);
        // Older tables capped a spin at maxWinMultiplier x bet; the current one (0) never does.
        if (result.capped && math.maxWinMultiplier > 0 && total >= result.bet * math.maxWinMultiplier) break;
        await wait(T.freeGap[speed], signal);
      }
    } finally {
      audio.stopMusic();
    }
    check();
    await deps.overlay({ kind: 'freeOutro', amount: featureWin, bet: result.bet, spins: result.free.length, durationMs: deps.fast ? 2000 : 3200 });
    reels.setFreeMode(false);
    bar.setMode('base');
  }

  // ---- ending --------------------------------------------------------------------------------------------------
  check();
  const tier = celebrationTier(result.totalWin, result.bet, result.capped);
  if (tier) {
    audio.celebrate(tier);
    vibrate(tier === 'big' ? [40, 60, 40] : [60, 60, 60, 60, 120], deps.haptics);
    const duration = tier === 'max' ? 5000 : tier === 'super' ? 4000 : tier === 'mega' ? 3000 : 2000;
    reels.rain(duration, tier === 'big' ? 'ember' : 'gold');
    await deps.overlay({ kind: tier === 'max' ? 'maxWin' : 'celebration', amount: result.totalWin, bet: result.bet, tier, durationMs: duration });
    reels.stopEffects();
  } else if (result.totalWin > 0 && result.totalWin < result.bet) {
    deps.onStatus('Nhận lại một phần tiền cược');
  } else {
    deps.onStatus('');
  }
}
