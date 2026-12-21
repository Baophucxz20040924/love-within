/**
 * Requests held open until a moment in a shared round (Aviator's crash, Derby Lửa's card reveal), so every screen
 * learns of it when it happens instead of at its next poll. Each group caps how many a player and the process may
 * hold at once (every one keeps a socket open). A held request never answers before its target time, so it reveals
 * nothing a round keeps secret until then.
 */
const groups = new Set<HeldRequests>();

export class HeldRequests {
  private readonly byUser = new Map<string, number>();
  private readonly stops = new Set<() => void>();
  private total = 0;
  private draining = false;

  constructor(private readonly perUser: number, private readonly max: number, private readonly limitError: () => Error) {
    groups.add(this);
  }

  /**
   * Resolves true once the clock reaches `target`, false if the request goes away or the server drains first.
   * Throws `limitError` when the player (or the process) already holds as many as allowed.
   */
  async waitUntil(userId: string, target: number, signal: AbortSignal): Promise<boolean> {
    const mine = this.byUser.get(userId) ?? 0;
    if (mine >= this.perUser || this.total >= this.max) throw this.limitError();
    this.byUser.set(userId, mine + 1);
    this.total += 1;
    try {
      return await this.sleep(target, signal);
    } finally {
      const left = (this.byUser.get(userId) ?? 1) - 1;
      if (left > 0) this.byUser.set(userId, left);
      else this.byUser.delete(userId);
      this.total -= 1;
    }
  }

  /** Ends every held request at once (each answers "not yet") so a shutdown does not wait for them. */
  drain(): void {
    this.draining = true;
    for (const stop of [...this.stops]) stop();
  }

  private sleep(target: number, signal: AbortSignal): Promise<boolean> {
    return new Promise(resolve => {
      if (signal.aborted || this.draining) { resolve(false); return; }
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (reached: boolean) => {
        if (timer) clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        this.stops.delete(stop);
        resolve(reached);
      };
      const stop = () => finish(false);
      // Timers may fire a millisecond early against the wall clock; never answer before the target.
      const tick = () => {
        const left = target - Date.now();
        if (left <= 0) finish(true);
        else timer = setTimeout(tick, left);
      };
      signal.addEventListener('abort', stop, { once: true });
      this.stops.add(stop);
      tick();
    });
  }
}

/** Shutdown: every group answers its held requests now. */
export function drainHeldRequests(): void {
  for (const group of groups) group.drain();
}

/** An AbortSignal that fires when the client goes away before the response is sent. */
export function abortOnClose(res: { once(event: 'close', listener: () => void): unknown }): AbortSignal {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  return controller.signal;
}
