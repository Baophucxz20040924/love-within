import type { MistGridHandle, Point } from './MistGrid';
import type { MistAudio, MistCelebration } from './mistAudio';
import { MIST_SCATTER, ORB } from './mistEngine';
import type { MistMath, MistRound, MistSpinResult } from './mistTypes';

/**
 * Plays a Sương Đen server script on the gate: the grid drops in, Mắt Sương open, Bà Chúa Sương strikes the orbs,
 * wins light and shatter, survivors fall, orbs are gathered into a ×N stamp, free spins run with a running total,
 * and the round ends with a celebration when it earned one. Timings follow plan/EMBER_GATES.md §4.1–4.3
 * (normal / fast). Everything awaits Web Animations promises; the React tree is untouched while it runs.
 */

export type MistOverlayKind = 'freeIntro' | 'freeOutro' | 'retrigger' | 'celebration' | 'maxWin';
export interface MistOverlay {
  kind: MistOverlayKind;
  amount: number;
  bet: number;
  tier?: MistCelebration;
  spins?: number;
  /** Auto-dismiss after this many ms; a tap dismisses earlier. 0 waits for the player's button. */
  durationMs: number;
}

export interface MistPlaybackDeps {
  grid: MistGridHandle;
  audio: MistAudio;
  math: MistMath;
  fast: boolean;
  reducedMotion: boolean;
  haptics: boolean;
  signal: AbortSignal;
  /** Whether the previous grid is still on screen and must drop out first. */
  dropOutFirst: boolean;
  onStatus(text: string): void;
  /** Running total of this spin (Ember credited so far, plus the raw tumble sum of the current sequence). */
  onTotal(total: number): void;
  onFreeSpin(current: number, total: number, featureWin: number): void;
  /** Free spins: the running total multiplier, or null outside the feature. */
  onTotalMultiplier(value: number | null): void;
  overlay(overlay: MistOverlay): Promise<void>;
  /** Centre of the win plaque and of the total multiplier box, for sparks. */
  winTarget(): Point | null;
  totalTarget(): Point | null;
}

export class PlaybackCancelled extends Error { constructor() { super('playback cancelled'); this.name = 'PlaybackCancelled'; } }

/** Normal / fast, in ms (plan §4.1). */
const T = {
  columnGap: [90, 0], suspenseHold: [1000, 450], eyeBeat: [220, 110], orbBeat: [120, 60], afterWin: [120, 60],
  collectStep: [120, 60], stampCount: [700, 350], scatterPay: [700, 350], freeGap: [450, 220], retrigger: [1500, 900],
  beat: [200, 90],
} as const;

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) { reject(new PlaybackCancelled()); return; }
  if (ms <= 0) { resolve(); return; }
  const timer = window.setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
  const onAbort = () => { window.clearTimeout(timer); reject(new PlaybackCancelled()); };
  signal.addEventListener('abort', onAbort, { once: true });
});

export function mistCelebrationTier(totalWin: number, bet: number, capped: boolean): MistCelebration | null {
  if (capped) return 'max';
  const multiple = totalWin / bet;
  if (multiple >= 100) return 'epic';
  if (multiple >= 50) return 'super';
  if (multiple >= 25) return 'mega';
  if (multiple >= 10) return 'big';
  return null;
}

export const formatEmber = (value: number): string => value.toLocaleString('vi-VN');

function vibrate(pattern: number | number[], enabled: boolean): void {
  if (!enabled) return;
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

function columnCells(grid: number[], column: number, rows: number): number[] {
  return grid.slice(column * rows, column * rows + rows);
}

export async function playMist(result: MistSpinResult, deps: MistPlaybackDeps): Promise<void> {
  const { grid, audio, math, signal } = deps;
  const speed = deps.fast ? 1 : 0;
  const options = { fast: deps.fast, reducedMotion: deps.reducedMotion };
  const check = () => { if (signal.aborted) throw new PlaybackCancelled(); };
  const { columns, rows } = math;
  /** Ember credited by finished rounds. */
  let credited = 0;

  async function countUp(from: number, to: number, durationMs: number): Promise<void> {
    if (deps.reducedMotion || durationMs <= 0 || to === from) { deps.onTotal(to); return; }
    const start = performance.now();
    let lastTick = 0;
    await new Promise<void>((resolve, reject) => {
      const tick = (now: number) => {
        if (signal.aborted) { reject(new PlaybackCancelled()); return; }
        const t = Math.min(1, (now - start) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        deps.onTotal(Math.round(from + (to - from) * eased));
        if (now - lastTick > 70) { audio.tick(); lastTick = now; }
        if (t < 1) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  /** Land the first grid of a round, column by column, with suspense once three Mắt Sương are down. */
  async function land(first: number[], buy: boolean): Promise<void> {
    // The script is known, so the columns that will land after the third eye are known too: those land one at a
    // time, each after a held beat, once everything before them has settled.
    let eyesDown = 0;
    let shown = 0;
    const pending: Promise<void>[] = [];
    for (let column = 0; column < columns; column++) {
      check();
      const cells = columnCells(first, column, rows);
      const suspense = eyesDown >= 3 && !deps.reducedMotion;
      if (suspense) {
        await Promise.all(pending);
        grid.setSuspense(column);
        audio.howl();
        await wait(T.suspenseHold[speed], signal);
        grid.setSuspense(null);
      }
      const landing = grid.landColumn(column, cells, options).then(() => {
        audio.columnLand(column);
        cells.forEach((value, row) => {
          if (value !== MIST_SCATTER) return;
          shown += 1;
          grid.scatterLand(column * rows + row, options);
          audio.eye(shown);
          vibrate(20, deps.haptics);
        });
      });
      pending.push(landing);
      for (const value of cells) if (value === MIST_SCATTER) eyesDown += 1;
      if (suspense) await landing;
      else if (column < columns - 1) await wait(T.columnGap[speed], signal);
    }
    await Promise.all(pending);
    if (eyesDown >= math.scatterTrigger) { deps.onStatus(buy ? `Mua vòng · ${eyesDown} Mắt Sương` : `${eyesDown} Mắt Sương!`); await wait(T.eyeBeat[speed], signal); }
  }

  /** New orbs after a collapse: the top `removed-in-column` cells of each column. */
  function freshOrbs(next: number[], removed: number[]): number[] {
    const perColumn = new Array<number>(columns).fill(0);
    for (const cell of removed) perColumn[Math.floor(cell / rows)] += 1;
    const cells: number[] = [];
    for (let column = 0; column < columns; column++) for (let row = 0; row < perColumn[column]; row++) {
      const cell = column * rows + row;
      if (next[cell] >= ORB) cells.push(cell);
    }
    return cells;
  }

  async function strike(cells: number[]): Promise<void> {
    if (!cells.length) return;
    audio.thunder(cells.length);
    vibrate(cells.length > 1 ? [30, 40, 30] : 30, deps.haptics);
    await grid.orbLand(cells, options);
    await wait(T.orbBeat[speed], signal);
  }

  async function playRound(round: MistRound, free: boolean, buy: boolean, totalBefore: number): Promise<void> {
    const first = round.steps[0].grid;
    await land(first, buy);
    check();
    await strike(first.map((value, cell) => (value >= ORB ? cell : -1)).filter(cell => cell >= 0));

    let raw = 0;
    for (let index = 0; index < round.steps.length; index++) {
      check();
      const step = round.steps[index];
      if (step.wins.length === 0) break;
      audio.win(index);
      raw += step.amount;
      deps.onStatus(index === 0 ? 'Thắng!' : `Rơi tầng ×${index + 1}`);
      deps.onTotal(credited + raw);
      await grid.showWins(step.wins, options);
      check();
      const cells = step.wins.flatMap(win => win.cells);
      audio.shatter(cells.length);
      await grid.burst(cells, options);
      const next = round.steps[index + 1];
      if (!next) break;
      audio.fall();
      await grid.collapse(next.grid, cells, options);
      await strike(freshOrbs(next.grid, cells));
    }

    const sequence = round.win - round.scatterPay;
    if (round.rawWin > 0 && round.orbSum > 0 && round.orbs.length) {
      // Gather the orbs into the plaque (base) or the total box (free spins), then stamp the multiplier.
      const target = (free ? deps.totalTarget() : deps.winTarget()) ?? grid.cellCenter(Math.floor((columns * rows) / 2));
      const parts: string[] = [];
      await grid.collectOrbs(round.orbs.map(orb => orb.cell), target, options, index => {
        parts.push(`×${round.orbs[index].value}`);
        audio.ding(index);
        deps.onStatus(parts.join(' + '));
        if (free) deps.onTotalMultiplier(totalBefore + round.orbs.slice(0, index + 1).reduce((sum, orb) => sum + orb.value, 0));
      });
      check();
      audio.gong();
      vibrate([40, 30, 60], deps.haptics);
      const stamp = grid.stamp(`×${round.multiplier}`, options);
      deps.onStatus(free ? `Tổng hệ số ×${round.multiplier}` : `Nhân ×${round.multiplier}`);
      await Promise.all([stamp, countUp(credited + raw, credited + sequence, T.stampCount[speed])]);
    } else if (free && round.rawWin > 0) {
      deps.onStatus('Thắng không nhân (chưa có Cầu Sương mới)');
      deps.onTotal(credited + sequence);
    } else if (round.rawWin > 0) {
      deps.onTotal(credited + sequence);
    }
    credited += sequence;
    if (round.scatterPay > 0) {
      const index = Math.min(2, round.scatters - math.scatterTrigger);
      deps.onStatus(`${round.scatters} Mắt Sương · ${math.scatterPays[index] / 100}×`);
      await countUp(credited, credited + round.scatterPay, T.scatterPay[speed] * 0.7);
      credited += round.scatterPay;
      await wait(T.scatterPay[speed] * 0.3, signal);
    }
    if (round.win === 0 && !free) deps.onStatus('');
    grid.clearHighlights();
  }

  if (deps.dropOutFirst) {
    audio.whoosh();
    await grid.dropOut(options);
  }
  check();
  await playRound(result.base, false, result.mode === 'buy', 0);

  if (result.free.length) {
    audio.freeSpinsIntro();
    vibrate([60, 40, 60], deps.haptics);
    await deps.overlay({ kind: 'freeIntro', amount: 0, bet: result.bet, spins: result.base.awarded, durationMs: 0 });
    check();
    grid.setFreeMode(true);
    deps.onTotalMultiplier(0);
    audio.startMusic();
    let totalSpins = result.base.awarded;
    const featureStart = credited;
    for (let index = 0; index < result.free.length; index++) {
      check();
      const round = result.free[index];
      deps.onFreeSpin(index + 1, totalSpins, credited - featureStart);
      deps.onStatus('');
      audio.setMusicIntensity(Math.min(1, round.totalMultiplier / 60));
      audio.whoosh();
      await grid.dropOut(options);
      await playRound(round, true, false, index === 0 ? 0 : result.free[index - 1].totalMultiplier);
      deps.onTotalMultiplier(round.totalMultiplier);
      deps.onFreeSpin(index + 1, totalSpins, credited - featureStart);
      if (round.awarded > 0) {
        totalSpins += round.awarded;
        audio.retrigger();
        deps.onFreeSpin(index + 1, totalSpins, credited - featureStart);
        await deps.overlay({ kind: 'retrigger', amount: 0, bet: result.bet, spins: round.awarded, durationMs: T.retrigger[speed] });
      }
      if (index < result.free.length - 1) await wait(T.freeGap[speed], signal);
    }
    audio.stopMusic();
    await deps.overlay({ kind: 'freeOutro', amount: credited - featureStart, bet: result.bet, spins: result.free.length, durationMs: deps.fast ? 2000 : 3200 });
    grid.setFreeMode(false);
    deps.onTotalMultiplier(null);
  }

  deps.onTotal(result.totalWin);
  const tier = result.totalWin > result.stake ? mistCelebrationTier(result.totalWin, result.bet, result.capped) : null;
  if (tier) {
    check();
    audio.celebrate(tier);
    vibrate(tier === 'max' ? [80, 60, 80, 60, 160] : [50, 40, 80], deps.haptics);
    const duration = tier === 'big' ? 2000 : tier === 'mega' ? 3000 : tier === 'super' ? 4000 : 5000;
    grid.setQueen('glow');
    grid.rain(duration, tier === 'max' || tier === 'epic' ? 'gold' : 'crystal');
    await deps.overlay({ kind: tier === 'max' ? 'maxWin' : 'celebration', amount: result.totalWin, bet: result.bet, tier, durationMs: duration });
    grid.setQueen('idle');
  } else {
    await wait(T.beat[speed], signal);
  }
  grid.stopEffects();
  deps.onStatus(result.totalWin > 0 ? `Nhận ${formatEmber(result.totalWin)} Ember` : '');
}
