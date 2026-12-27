import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ApiRequestError } from '../../lib/apiClient';
import { chipLabel } from './derbyLogic';

/**
 * The betting table's hands, shared by Derby Lửa, Crazy Ember, Sicbo Ember, Sàn Ember and Funky Ember:
 * - a chip dragged from the rail onto a spot bets it there (a tap on the spot still bets the chosen chip);
 * - a stack dragged from one spot to another moves that Ember there (the server moves it within the slips);
 * - "Hoàn tác" takes back the last thing done this round: a slip (its Ember comes back) or a move (undone exactly).
 * Spots mark themselves with `data-drop-spot`; the one under the finger gets `data-drop-over`.
 *
 * The chip being dragged is held above the finger with a caption of what the drop would do ("+500 → Tài"), so the
 * spot underneath stays in sight. The hook also marks the DOM itself (attributes React does not own, styled in
 * derby.css): the spot the stack comes from (`data-drag-source`, its stake dims), a spot whose move is on its way
 * (`data-moving`) and one that just took chips (`data-landed`, a short pop). A move shows at once (`view`), before
 * the server has answered.
 */
export type DragSource = { kind: 'chip'; value: number } | { kind: 'stack'; spot: string; amount: number };
export interface DragState { source: DragSource; x: number; y: number; over: string | null; pointer: string; caption: string }
export type MoveChange = { from: string; to: string; amount: number } | { revert: string };
type Step = { kind: 'bet'; betId: string } | { kind: 'move'; op: string };

export interface BetTableOptions {
  roundId: string | null;
  /** Betting is open: chips can be dropped, stacks moved, steps undone. */
  open: boolean;
  /** The player's open slips this round, oldest first (after a reload, "Hoàn tác" takes the newest back). */
  openBetIds: readonly string[];
  /** Chips still on their way to the server: undo waits for them. */
  sending: boolean;
  dropChip: (spot: string, value: number) => void;
  withdraw: (betId: string) => Promise<void>;
  move: (operationId: string, change: MoveChange) => Promise<void>;
  onError: (error: unknown) => void;
  onSound?: (kind: 'pick' | 'drop' | 'undo') => void;
}

/** How far a press must travel before it becomes a drag (a shorter one stays a tap). */
const DRAG_START_PX = 8;
/**
 * A stack dragged from a spot and let go over that same spot makes the browser click it; that click, arriving this
 * soon, belongs to the drag and must not bet. Taps on other spots right after a drop are real.
 */
const CLICK_AFTER_DROP_MS = 400;
const LANDED_MS = 450;

const shortEmber = (value: number) => (value >= 1_000_000 ? `${(value / 1_000_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}M`
  : value >= 1_000 ? `${(value / 1_000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}K` : String(value));

const spotElement = (spot: string | null) => (spot ? document.querySelector<HTMLElement>(`[data-drop-spot="${CSS.escape(spot)}"]`) : null);
/** Sets (or with `null` removes) one of the hook's own marks on a spot. */
function mark(spot: string | null, name: 'dragSource' | 'moving' | 'landed', value: string | null): void {
  const element = spotElement(spot);
  if (!element) return;
  if (value === null) delete element.dataset[name];
  else element.dataset[name] = value;
}
/** A spot's name as it reads it out ("Tổng 4, trả 50 ăn 1…" → "Tổng 4"). */
const spotName = (spot: string) => spotElement(spot)?.getAttribute('aria-label')?.split(/[,.:]/)[0]?.trim() || spot;
/** A short buzz on phones that have one. */
const buzz = (ms: number) => { try { navigator.vibrate?.(ms); } catch { /* not allowed */ } };

export function useBetTable(options: BetTableOptions) {
  const ref = useRef(options);
  ref.current = options;
  const [drag, setDrag] = useState<DragState | null>(null);
  const press = useRef<{ source: DragSource; id: number; x: number; y: number; active: boolean; pointer: string } | null>(null);
  const dropped = useRef<{ spots: string[]; at: number } | null>(null);
  const [steps, setSteps] = useState<{ roundId: string | null; list: Step[] }>({ roundId: null, list: [] });
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState<{ roundId: string | null; from: string; to: string; amount: number } | null>(null);

  const push = useCallback((step: Step) => {
    const roundId = ref.current.roundId;
    setSteps(previous => ({ roundId, list: [...(previous.roundId === roundId ? previous.list : []), step] }));
  }, []);
  const drop = useCallback((step: Step) => setSteps(previous => ({ ...previous, list: previous.list.filter(item => item !== step) })), []);

  const land = useCallback((spot: string) => {
    mark(spot, 'landed', '');
    window.setTimeout(() => mark(spot, 'landed', null), LANDED_MS);
  }, []);

  const moveStack = useCallback(async (from: string, to: string, amount: number) => {
    const current = ref.current;
    const op = crypto.randomUUID();
    const step: Step = { kind: 'move', op };
    setBusy(true);
    // Reserve the undo step before the request starts. The button stays disabled
    // while the move is in flight, then becomes ready without a render race.
    push(step);
    // Shown moved at once; if the server refuses, the stack goes back.
    setMoving({ roundId: current.roundId, from, to, amount });
    mark(to, 'moving', '');
    try {
      await current.move(op, { from, to, amount });
      current.onSound?.('drop');
      land(to);
    } catch (error) {
      drop(step);
      current.onError(error);
    } finally {
      mark(to, 'moving', null);
      setMoving(null);
      setBusy(false);
    }
  }, [push, drop, land]);

  /** Clears the mark a drag put on the table. */
  const clearMarks = useCallback((source: DragSource | null) => {
    if (source?.kind === 'stack') mark(source.spot, 'dragSource', null);
  }, []);

  useEffect(() => {
    const spotAt = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest('[data-drop-spot]') as HTMLElement | null)?.dataset.dropSpot ?? null;
    const onMove = (event: PointerEvent) => {
      const current = press.current;
      if (!current || current.id !== event.pointerId) return;
      if (!current.active) {
        if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_START_PX) return;
        current.active = true;
        ref.current.onSound?.('pick');
        if (current.pointer === 'touch') buzz(8);
        if (current.source.kind === 'stack') mark(current.source.spot, 'dragSource', '');
      }
      event.preventDefault();
      const over = spotAt(event.clientX, event.clientY);
      const amount = current.source.kind === 'chip' ? current.source.value : current.source.amount;
      // What letting go here would do.
      const caption = !over ? 'Kéo tới một ô'
        : current.source.kind === 'stack' && over === current.source.spot ? 'Giữ nguyên'
        : `+${shortEmber(amount)} → ${spotName(over)}`;
      setDrag({ source: current.source, x: event.clientX, y: event.clientY, over, pointer: current.pointer, caption });
    };
    const onUp = (event: PointerEvent) => {
      const current = press.current;
      if (!current || current.id !== event.pointerId) return;
      press.current = null;
      if (!current.active) return;
      clearMarks(current.source);
      setDrag(null);
      const spot = spotAt(event.clientX, event.clientY);
      if (current.source.kind === 'stack') {
        dropped.current = { spots: [current.source.spot, ...(spot ? [spot] : [])], at: Date.now() };
      }
      if (!spot || !ref.current.open) return;
      if (current.source.kind === 'chip') {
        ref.current.dropChip(spot, current.source.value);
        land(spot);
        if (current.pointer === 'touch') buzz(12);
      } else if (spot !== current.source.spot) {
        if (current.pointer === 'touch') buzz(12);
        void moveStack(current.source.spot, spot, current.source.amount);
      }
    };
    const onCancel = (event: PointerEvent) => {
      if (press.current?.id !== event.pointerId) return;
      clearMarks(press.current.source);
      press.current = null;
      setDrag(null);
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [moveStack, clearMarks, land]);

  // Betting closed or a new round: nothing is held any more.
  useEffect(() => {
    if (options.open) return;
    clearMarks(press.current?.source ?? null);
    press.current = null;
    setDrag(null);
  }, [options.open, options.roundId, clearMarks]);

  const begin = (source: DragSource) => (event: ReactPointerEvent<HTMLElement>) => {
    if (!ref.current.open || event.button > 0 || press.current) return;
    // One move at a time: a stack is not picked up while the last move is on its way.
    if (source.kind === 'stack' && busy) return;
    press.current = { source, id: event.pointerId, x: event.clientX, y: event.clientY, active: false, pointer: event.pointerType || 'mouse' };
  };

  const list = steps.roundId === options.roundId ? steps.list : [];
  // A slip taken back elsewhere (or refused) is no longer there to undo.
  const live = list.filter(step => step.kind === 'move' || options.openBetIds.includes(step.betId));
  const listed = new Set(list.flatMap(step => (step.kind === 'bet' ? [step.betId] : [])));
  const unlisted = options.openBetIds.filter(id => !listed.has(id));
  const next: Step | null = live[live.length - 1] ?? (unlisted.length ? { kind: 'bet', betId: unlisted[unlisted.length - 1]! } : null);

  async function undo(): Promise<void> {
    const current = ref.current;
    if (!next || busy || !current.open || current.sending) return;
    setBusy(true);
    try {
      if (next.kind === 'bet') await current.withdraw(next.betId);
      else await current.move(crypto.randomUUID(), { revert: next.op });
      drop(next);
      current.onSound?.('undo');
    } catch (error) {
      // A step the server can no longer undo is let go, so the one before it can be.
      if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500 && error.code !== 'CONFLICT' && !/LOCKED/.test(error.code)) drop(next);
      current.onError(error);
    } finally {
      setBusy(false);
    }
  }

  const pendingMove = moving && moving.roundId === options.roundId ? moving : null;
  return {
    drag,
    /** For a chip on the rail. */
    beginChip: (value: number) => begin({ kind: 'chip', value }),
    /** For the stack on a spot (only what the server has taken, not chips still on their way). */
    beginStack: (spot: string, amount: number) => begin({ kind: 'stack', spot, amount }),
    /** False for the click that ends a drag of this spot's stack. */
    clickAllowed: (spot: string) => !(dropped.current && dropped.current.spots.includes(spot) && Date.now() - dropped.current.at < CLICK_AFTER_DROP_MS),
    recordBet: useCallback((betId: string) => push({ kind: 'bet', betId }), [push]),
    /** The stakes as the table shows them: a move on its way to the server already applied. */
    view: <T extends Partial<Record<string, number>>>(stakes: T): T => {
      if (!pendingMove) return stakes;
      const { from, to, amount } = pendingMove;
      return { ...stakes, [from]: Math.max(0, (stakes[from] ?? 0) - amount), [to]: (stakes[to] ?? 0) + amount };
    },
    undo,
    canUndo: options.open && !busy && !options.sending && Boolean(next),
    busy,
  };
}

/** The chip (or stack) following the finger, held above it so the spot underneath stays in sight. */
export function DragGhost({ drag, chips }: { drag: DragState | null; chips: readonly number[] }) {
  if (!drag) return null;
  const value = drag.source.kind === 'chip' ? drag.source.value : drag.source.amount;
  const tier = Math.max(0, chips.reduce((best, chip, index) => (chip <= value ? index : best), 0));
  return <span className={`dby-chip dby-ghost${drag.over ? ' is-over' : ''}${drag.source.kind === 'stack' ? ' is-stack' : ''}`} data-tier={tier} data-pointer={drag.pointer}
    style={{ left: drag.x, top: drag.y }} aria-hidden="true">
    <span>{drag.source.kind === 'chip' ? chipLabel(value) : shortEmber(value)}</span>
    <b className="dby-ghost__caption" data-idle={!drag.over || undefined}>{drag.caption}</b>
  </span>;
}

export function UndoIcon({ size = 16 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </svg>;
}
