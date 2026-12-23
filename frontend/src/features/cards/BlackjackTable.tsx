import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { Icon } from '../../components/Icon';
import { Page, Skeleton } from '../../components/StatusViews';
import { useToast } from '../../components/Toast';
import { ApiRequestError } from '../../lib/apiClient';
import { cardsApi } from './api';
import { BlackjackAudio } from './blackjackAudio';
import {
  ACTION_KEYS, PLAY_ACTIONS, addStake, betsNet, formatEmber, handsOf, isNewer, potTotal, shortEmber, signedEmber, stakesTotal, tableFrame, turnHand,
  type BlackjackSnapshot, type TableFrame,
} from './blackjackLogic';
import { ActionBar, Avatar, BetSpots, BlackjackFairness, DealerHand, HandView, HistoryList, InsurancePanel, SideResults, TimerRing, handBadge } from './blackjackParts';
import { ChipRail, Dialog, SoundIcon, Winners } from './DerbyParts';
import type { BlackjackAction, BlackjackHand, BlackjackProfile, BlackjackRound, BlackjackState, SeatStakes, SideKind } from './blackjackTypes';
import './cards.css';
import './derby.css';
import './blackjack.css';

const CHIP_KEY = 'lw.blackjack.chip';
const HISTORY_KEY = ['friends', 'cards', 'blackjack', 'history'] as const;
/** Chips stop a little before the server's last call, so none arrives after it. */
const LAST_CALL_MS = 600;
const KINDS: readonly SideKind[] = ['main', 'pairs', 'plus3'];
const EMPTY = { main: 0, pairs: 0, plus3: 0 };

function operation(expectedRevision: number) {
  return { operationId: crypto.randomUUID(), expectedRevision };
}

/** The clock offset from a quick answer (a held watch answer keeps the last one: its round trip says nothing). */
async function timed(request: () => Promise<BlackjackState>, held = false): Promise<BlackjackSnapshot & { held: boolean }> {
  const sentAt = Date.now();
  const state = await request();
  const receivedAt = Date.now();
  return { ...state, held, clockOffset: Date.parse(state.serverNow) - (held ? receivedAt : (sentAt + receivedAt) / 2) };
}

function readChip(): number {
  try { return Number(localStorage.getItem(CHIP_KEY)) || 0; } catch { return 0; }
}

const errorText = (error: unknown, fallback: string) => (error instanceof ApiRequestError ? error.message : fallback);
const isConflict = (error: unknown) => error instanceof ApiRequestError && error.code === 'CONFLICT';
const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));

/** What a hand gets back by its result (main bet and double; side bets and insurance are separate). */
function handReturn(hand: BlackjackHand): number {
  if (hand.result === 'blackjack') return hand.stake + Math.floor((hand.stake * 3) / 2);
  if (hand.result === 'win') return hand.stake * 2;
  if (hand.result === 'push') return hand.stake;
  return 0;
}

/** Boxes sit on an arc under the dealer: the outer ones higher, like a real half-moon table. */
const ARC_ROOM = 48;
function arcStyle(index: number, count: number): CSSProperties {
  const middle = (count - 1) / 2;
  const reach = middle ? Math.abs(index - middle) / middle : 0;
  return { '--arc': `${Math.round(reach * reach * ARC_ROOM)}px` } as CSSProperties;
}

/**
 * Ember Blackjack: the player is sat at a shared table on arrival (their own if they already sit at one, else the
 * first with a free box) and stays there; the table plays on the server's clock and every move shows on every
 * screen at once through the held watch.
 */
export function BlackjackTablePage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const [tableId, setTableId] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<unknown>(null);
  const [joining, setJoining] = useState(false);
  const joinTable = useCallback(async () => {
    setJoining(true);
    setJoinError(null);
    try {
      const { tableId: id } = await cardsApi.blackjackJoin();
      setTableId(id);
      return id;
    } catch (error) {
      setJoinError(error);
      return null;
    } finally {
      setJoining(false);
    }
  }, []);
  useEffect(() => { void joinTable(); }, [joinTable]);

  const key = useMemo<QueryKey>(() => ['friends', 'cards', 'blackjack', 'table', tableId ?? 'none'], [tableId]);
  const accept = useCallback((next: BlackjackSnapshot & { held?: boolean }) => {
    queryClient.setQueryData<BlackjackSnapshot>(key, current => {
      if (!isNewer(next, current)) return current;
      return next.held && current ? { ...next, clockOffset: current.clockOffset } : next;
    });
  }, [queryClient, key]);
  const query = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      const next = await timed(() => cardsApi.blackjackTable(tableId!, signal));
      const current = queryClient.getQueryData<BlackjackSnapshot>(key);
      return isNewer(next, current) || !current ? next : current;
    },
    enabled: Boolean(tableId),
    staleTime: 0,
    refetchInterval: 20_000,
    retry: (count, error) => !(error instanceof ApiRequestError && error.status === 404) && count < 2,
  });
  const refetch = query.refetch;
  const data = query.data;
  const history = useQuery({ queryKey: HISTORY_KEY, queryFn: ({ signal }) => cardsApi.blackjackHistory(signal), staleTime: 5_000 });

  const [clientNow, setClientNow] = useState(() => Date.now());
  const [chipChoice, setChipChoice] = useState(readChip);
  const [local, setLocal] = useState<{ roundId: string; stakes: SeatStakes } | null>(null);
  const [busy, setBusy] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [fairId, setFairId] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [soundReady, setSoundReady] = useState(false);
  const [live, setLive] = useState(false);
  const audioRef = useRef<BlackjackAudio | null>(null);
  const offsetRef = useRef<number | null>(null);
  const queueRef = useRef<{ roundId: string; seat: number; kind: SideKind; amount: number }[]>([]);
  const sendingRef = useRef(false);
  const cues = useRef<{ roundId: string | null; cards: number; hole: boolean; result: boolean; busts: number; tick: number }>({ roundId: null, cards: 0, hole: false, result: false, busts: 0, tick: 0 });
  const feltRef = useRef<HTMLElement | null>(null);

  const sample = data?.clockOffset;
  const clockOffset = useMemo(() => {
    if (sample === undefined) return offsetRef.current ?? 0;
    const previous = offsetRef.current;
    const next = previous === null || Math.abs(sample - previous) > 750 ? sample : previous + (sample - previous) * 0.25;
    offsetRef.current = next;
    return next;
  }, [sample]);

  useEffect(() => {
    const timer = window.setInterval(() => setClientNow(Date.now()), 100);
    // Cards already on the table when the page opens appear in place; later ones fly in from the shoe.
    const ready = window.setTimeout(() => setLive(true), 700);
    return () => { window.clearInterval(timer); window.clearTimeout(ready); };
  }, []);

  // ---- sound ----------------------------------------------------------------------------------------------------
  useEffect(() => {
    const audio = new BlackjackAudio();
    audioRef.current = audio;
    setMuted(audio.muted);
    const unlock = () => { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); };
    const onVisibility = () => { if (document.hidden) audio.pause(); else audio.recover(); };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('pointerdown', unlock);
      document.removeEventListener('keydown', unlock);
      document.removeEventListener('visibilitychange', onVisibility);
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  function toggleMute() {
    const audio = audioRef.current;
    if (!audio) return;
    const next = !muted;
    audio.setMuted(next);
    if (!next) { audio.unlock(); window.setTimeout(() => setSoundReady(audio.unlocked), 60); }
    setMuted(next);
  }

  // ---- the held watch: every move at the table and every mark reach this screen at once ---------------------------
  useEffect(() => {
    if (!tableId) return;
    const controller = new AbortController();
    let retry: number | undefined;
    const loop = async (): Promise<void> => {
      const sentAt = Date.now();
      try {
        const version = queryClient.getQueryData<BlackjackSnapshot>(key)?.version;
        const next = await timed(() => cardsApi.blackjackWatch(tableId, version, controller.signal), true);
        if (controller.signal.aborted) return;
        accept(next);
        retry = window.setTimeout(() => void loop(), Date.now() - sentAt < 300 ? 350 : 0);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiRequestError && error.status === 404) { void refetch(); return; }
        retry = window.setTimeout(() => void loop(), 1_500);
      }
    };
    void loop();
    return () => {
      controller.abort();
      if (retry !== undefined) window.clearTimeout(retry);
    };
  }, [tableId, key, accept, queryClient, refetch]);

  const round = data?.round ?? null;
  const roundId = round?.id ?? null;
  useEffect(() => { setLocal(previous => (previous && previous.roundId !== roundId ? null : previous)); }, [roundId]);

  const now = clientNow + clockOffset;
  const timing = data?.config.timing;
  const me = data?.me ?? null;
  const localStakes = local && local.roundId === roundId ? local.stakes : {};
  const roundStaked = round ? Object.values(round.pot).reduce((sum, pot) => sum + potTotal(pot), 0) : 0;
  // Until someone bets on the new round, the last one stays on the felt with its result (through the first betting window).
  const showLast = Boolean(round && data?.last && round.phase === 'betting' && roundStaked === 0 && stakesTotal(localStakes) === 0
    && clientNow + clockOffset < Date.parse(round.openAt) + (data?.config.bettingMs ?? 0));
  const shownRound: BlackjackRound | null = showLast ? data!.last : round;
  const frame: TableFrame | null = shownRound && timing ? tableFrame(shownRound, timing, now) : null;
  const liveFrame: TableFrame | null = round && timing ? tableFrame(round, timing, now) : null;
  const resultBets = showLast ? data?.lastBets ?? [] : data?.bets ?? [];
  const mine = betsNet(resultBets);

  // The result reaches the balance when it shows, not when the server settled it.
  const unseenPayout = frame && !frame.resultShown ? resultBets.filter(bet => bet.status === 'settled').reduce((sum, bet) => sum + bet.payout, 0) : 0;
  const shownEmber = data ? data.ember - stakesTotal(localStakes) - unseenPayout : 0;

  const historyRounds = history.data?.rounds;
  const currentRoundId = round?.id ?? null;
  const currentShown = Boolean(frame?.resultShown);
  const shownHistory = useMemo(() => (historyRounds ?? []).filter(row => row.id !== currentRoundId || currentShown), [historyRounds, currentRoundId, currentShown]);
  const closeFair = useCallback(() => setFairId(null), []);

  const resultAt = round?.resultAt;
  useEffect(() => {
    if (!resultAt) return;
    const delay = Date.parse(resultAt) - clockOffset - Date.now() + 120;
    if (delay < 0 || delay > 120_000) return;
    const timer = window.setTimeout(() => void refetch(), delay);
    return () => window.clearTimeout(timer);
  }, [resultAt, clockOffset, refetch]);
  // Each result on screen brings the history up to date.
  const shownId = shownRound?.id ?? null;
  const shownResult = Boolean(frame?.resultShown);
  useEffect(() => {
    if (shownId && shownResult) void queryClient.invalidateQueries({ queryKey: HISTORY_KEY });
  }, [shownId, shownResult, queryClient]);

  // Every new card flies in from the shoe: each box (and the dealer) learns how far the shoe is from it, measured on screen.
  const hasFelt = Boolean(data && timing);
  useEffect(() => {
    const felt = feltRef.current;
    if (!felt) return;
    const place = () => {
      const shoe = felt.querySelector('.bj-shoe')?.getBoundingClientRect();
      if (!shoe) return;
      for (const target of felt.querySelectorAll<HTMLElement>('.bj-seat__hands, .bj-felt__dealer')) {
        const box = target.getBoundingClientRect();
        const x = `${Math.round(shoe.left + shoe.width / 2 - (box.left + box.width / 2))}px`;
        const y = `${Math.round(shoe.top + shoe.height / 2 - (box.top + box.height / 2))}px`;
        // Only when it moved: a custom property set again restyles every card in the box.
        if (target.style.getPropertyValue('--bj-fly-x') !== x) target.style.setProperty('--bj-fly-x', x);
        if (target.style.getPropertyValue('--bj-fly-y') !== y) target.style.setProperty('--bj-fly-y', y);
      }
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(felt);
    return () => observer.disconnect();
  }, [hasFelt, tableId]);

  // ---- sound cues, each once ------------------------------------------------------------------------------------
  const cardsOut = frame && shownRound ? Object.values(frame.shown).reduce((sum, n) => sum + n, 0) + frame.dealerShown : 0;
  const myHandsShown = shownRound ? handsOf(shownRound, me) : [];
  const busts = frame ? myHandsShown.filter(hand => handBadge(hand, frame.shown[hand.id] ?? 0, false)?.tone === 'bust').length : 0;
  const turn = round && liveFrame?.open ? turnHand(round) : null;
  const myTurnHand = turn && turn.player === me ? turn : null;
  const turnLeft = round?.turn ? Date.parse(round.turn.endsAt) - now : 0;
  const bettingLeft = round?.bettingEndsAt ? Date.parse(round.bettingEndsAt) - now : null;
  // The last seconds tick on the player's turn, and while betting once someone has bet (an idle table stays quiet).
  const tickSecond = myTurnHand && turnLeft > 0 ? Math.ceil(turnLeft / 1000) : round?.phase === 'betting' && roundStaked > 0 && bettingLeft !== null && bettingLeft > 0 ? Math.ceil(bettingLeft / 1000) : 0;
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !shownRound || !frame) return;
    const cue = cues.current;
    if (cue.roundId !== shownRound.id) Object.assign(cue, { roundId: shownRound.id, cards: cardsOut, hole: frame.holeUp, result: frame.resultShown, busts, tick: tickSecond });
    if (soundReady) {
      if (cardsOut > cue.cards) audio.deal();
      if (frame.holeUp && !cue.hole) audio.turn();
      if (busts > cue.busts) audio.bust();
      if (tickSecond >= 1 && tickSecond <= 3 && cue.tick !== tickSecond) audio.tick(tickSecond === 1);
      if (frame.resultShown && !cue.result && mine.staked > 0) {
        const blackjack = myHandsShown.some(hand => hand.result === 'blackjack');
        window.setTimeout(() => (blackjack ? audio.blackjack() : mine.net > 0 ? audio.win() : mine.net < 0 ? audio.lose() : undefined), 200);
      }
    }
    Object.assign(cue, { cards: cardsOut, hole: frame.holeUp, result: frame.resultShown, busts, tick: tickSecond });
  }, [shownRound, frame, cardsOut, busts, tickSecond, soundReady, mine.staked, mine.net, myHandsShown]);

  // ---- bets -----------------------------------------------------------------------------------------------------
  const flush = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    try {
      while (queueRef.current.length) {
        const first = queueRef.current[0]!;
        const batch = queueRef.current.filter(item => item.roundId === first.roundId && item.seat === first.seat && item.kind === first.kind);
        queueRef.current = queueRef.current.filter(item => !batch.includes(item));
        const amount = batch.reduce((sum, item) => sum + item.amount, 0);
        let retried = false;
        for (;;) {
          const current = queryClient.getQueryData<BlackjackSnapshot>(key);
          if (!current || current.round.id !== first.roundId) { toast.error('Ván đã đổi, cược chưa được gửi.'); break; }
          try {
            accept(await timed(() => cardsApi.blackjackBet(operation(current.revision), current.table.id, first.roundId, first.seat, first.kind, amount)));
            audioRef.current?.placed();
            break;
          } catch (error) {
            if (!retried && isConflict(error)) { retried = true; await refetch(); continue; }
            toast.error(errorText(error, 'Không đặt được cược.'));
            void refetch();
            break;
          }
        }
        setLocal(previous => {
          if (!previous || previous.roundId !== first.roundId) return previous;
          const next = addStake(previous.stakes, first.seat, first.kind, -amount);
          return stakesTotal(next) > 0 ? { roundId: previous.roundId, stakes: next } : null;
        });
      }
    } finally {
      sendingRef.current = false;
    }
  }, [queryClient, key, accept, refetch, toast]);

  /** "Chia luôn": once the chips on their way have landed, tell the server this player is ready. */
  async function ready() {
    if (busy || !tableId || !roundId) return;
    setBusy(true);
    audioRef.current?.unlock();
    try {
      for (let guard = 0; guard < 200 && (sendingRef.current || queueRef.current.length); guard++) await sleep(50);
      accept(await timed(() => cardsApi.blackjackReady(tableId, roundId)));
    } catch (error) {
      toast.error(errorText(error, 'Không chia được.'));
      void refetch();
    } finally {
      setBusy(false);
    }
  }

  async function move(action: BlackjackAction, handId: number) {
    const current = queryClient.getQueryData<BlackjackSnapshot>(key);
    if (!current || busy) return;
    setBusy(true);
    audioRef.current?.unlock();
    try {
      accept(await timed(() => cardsApi.blackjackMove(operation(current.revision), current.table.id, current.round.id, current.round.revision, handId, action)));
      if (action === 'double' || action === 'split') audioRef.current?.chip();
    } catch (error) {
      toast.error(errorText(error, 'Không thực hiện được.'));
      void refetch();
    } finally {
      setBusy(false);
    }
  }

  /** Insurance for every hand of the player that can take it (up to one per box). */
  async function insure(take: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      for (;;) {
        const current = queryClient.getQueryData<BlackjackSnapshot>(key);
        const hand = current?.round.phase === 'insurance' ? handsOf(current.round, current.me).find(item => item.actions.includes('insurance')) : undefined;
        if (!current || !hand) break;
        accept(await timed(() => cardsApi.blackjackMove(operation(current.revision), current.table.id, current.round.id, current.round.revision, hand.id, take ? 'insurance' : 'no-insurance')));
      }
    } catch (error) {
      toast.error(errorText(error, 'Không gửi được lựa chọn bảo hiểm.'));
      void refetch();
    } finally {
      setBusy(false);
    }
  }

  // Keyboard: H, S, D, P on the player's turn.
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function sit(index: number) {
    if (!tableId) return;
    try { accept(await timed(() => cardsApi.blackjackTakeSeat(tableId, index))); }
    catch (error) { toast.error(errorText(error, 'Không ngồi được.')); void refetch(); }
  }
  async function release(index: number) {
    if (!tableId) return;
    try { accept(await timed(() => cardsApi.blackjackReleaseSeat(tableId, index))); }
    catch (error) { toast.error(errorText(error, 'Không bỏ ô được.')); void refetch(); }
  }
  async function leave() {
    if (!tableId) return;
    try { await cardsApi.blackjackLeave(tableId); navigate('/friends/cards/casino'); }
    catch (error) { toast.error(errorText(error, 'Không rời bàn được.')); }
  }

  const title = 'Ember Blackjack';
  if ((joinError && !tableId) || (query.isError && !data)) {
    const error = joinError ?? query.error;
    return <Page title={title} back="/friends/cards/casino" bell={false} className="derby-page bj-page">
      <div className="dby-error" role="alert">
        <p>{errorText(error, 'Không vào được bàn Blackjack. Hãy thử lại.')}</p>
        <button type="button" className="dby-btn dby-btn--ghost" disabled={joining} onClick={() => void (joinError ? joinTable() : refetch())}>Thử lại</button>
      </div>
    </Page>;
  }
  if (!data || !round || !shownRound || !frame || !liveFrame || !timing) {
    return <Page title={title} back="/friends/cards/casino" bell={false} width="wide" className="derby-page bj-page"><Skeleton height={420} count={1} /></Page>;
  }

  const config = data.config;
  const table = data.table;
  const seated = table.mySeats.length > 0;
  const chip = config.chips.includes(chipChoice) ? chipChoice : config.chips[Math.min(1, config.chips.length - 1)] ?? config.minBet;
  const spendable = data.ember - stakesTotal(localStakes);
  const betting = round.phase === 'betting' && table.status === 'open' && (!round.bettingEndsAt || Date.parse(round.bettingEndsAt) - now > LAST_CALL_MS);
  const iAmReady = Boolean(me && round.ready.includes(me));
  const stakesAt = (index: number) => {
    const pot = round.pot[String(index)] ?? EMPTY;
    const extra = localStakes[String(index)] ?? EMPTY;
    return { main: pot.main + extra.main, pairs: pot.pairs + extra.pairs, plus3: pot.plus3 + extra.plus3 };
  };
  const myStakedHere = Object.values(round.pot).filter(pot => pot.player === me).reduce((sum, pot) => sum + potTotal(pot), 0);
  const myMainIn = Object.values(round.pot).some(pot => pot.player === me && pot.main > 0) || Object.values(localStakes).some(item => item.main > 0);
  const seatedKeys = [...new Set(table.seats.filter(seat => seat.player).map(seat => seat.player!))];
  const waiting = seatedKeys.filter(player => player !== me && !(round.ready.includes(player) && Object.values(round.pot).some(pot => pot.player === player && pot.main > 0)));
  const myHands = handsOf(round, me);
  const insuranceHands = round.phase === 'insurance' && liveFrame.open ? myHands.filter(hand => hand.actions.includes('insurance')) : [];
  const insuranceCost = insuranceHands.reduce((sum, hand) => sum + hand.insuranceCost, 0);
  const nameOf = (player: string | null) => (!player ? null : player === me ? 'Bạn' : data.players[player]?.displayName ?? 'Người chơi khác');
  const profileOf = (player: string | null): BlackjackProfile | null => (player ? data.players[player] ?? null : null);

  function blockFor(index: number, amount: number): string | null {
    if (!betting) return round!.phase === 'betting' ? 'Đã khóa cược' : 'Chờ ván sau';
    if (!table.mySeats.includes(index)) return 'Không phải ô của bạn';
    if (iAmReady) return 'Bạn đã bấm Chia luôn';
    const owner = round!.pot[String(index)]?.player;
    if (owner && owner !== me) return 'Ô đã có cược';
    if (amount > spendable) return 'Không đủ Ember';
    return null;
  }
  function stake(index: number, kind: SideKind) {
    if (blockFor(index, chip) || !round) return;
    audioRef.current?.unlock();
    audioRef.current?.chip();
    setLocal(previous => ({ roundId: round.id, stakes: addStake(previous && previous.roundId === round.id ? previous.stakes : {}, index, kind, chip) }));
    queueRef.current.push({ roundId: round.id, seat: index, kind, amount: chip });
    void flush();
  }
  function chooseChip(value: number) {
    setChipChoice(value);
    try { localStorage.setItem(CHIP_KEY, String(value)); } catch { /* ignore */ }
    audioRef.current?.chip();
  }
  /** "Đặt lại": the last round's bets, box by box, onto the player's boxes here in order. */
  const repeat: SeatStakes | null = (() => {
    const last = data.lastStakes;
    if (!last?.length || myStakedHere > 0 || stakesTotal(localStakes) > 0 || !seated) return null;
    const out: SeatStakes = {};
    table.mySeats.forEach((seat, index) => { if (last[index]) out[String(seat)] = last[index]!; });
    return Object.keys(out).length ? out : null;
  })();
  const repeatBlock = !betting ? 'Đã khóa cược' : iAmReady ? 'Bạn đã bấm Chia luôn' : !repeat ? 'Chưa có cược ván trước' : stakesTotal(repeat) > spendable ? 'Không đủ Ember' : null;
  function placeRepeat() {
    if (!repeat || repeatBlock || !round) return;
    audioRef.current?.unlock();
    audioRef.current?.chip();
    setLocal({ roundId: round.id, stakes: repeat });
    for (const [seat, item] of Object.entries(repeat)) for (const kind of KINDS) if (item[kind] > 0) queueRef.current.push({ roundId: round.id, seat: Number(seat), kind, amount: item[kind] });
    void flush();
  }
  const readyBlock = !betting ? 'Đã khóa cược' : !myMainIn ? 'Đặt cược trước' : null;
  const blocked: Partial<Record<BlackjackAction, string>> = {};
  if (myTurnHand && data.ember < myTurnHand.base) {
    blocked.double = `Cần ${formatEmber(myTurnHand.base)} Ember`;
    blocked.split = `Cần ${formatEmber(myTurnHand.base)} Ember`;
  }
  keyHandler.current = event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.metaKey || event.ctrlKey || event.altKey) return;
    const action = PLAY_ACTIONS.find(item => ACTION_KEYS[item] === event.key.toLowerCase());
    if (!action || !myTurnHand || busy || blocked[action] || !myTurnHand.actions.includes(action)) return;
    event.preventDefault();
    void move(action, myTurnHand.id);
  };

  const turnOwner = turn ? nameOf(turn.player) : null;
  const resultNet = frame.resultShown && mine.staked > 0 ? mine : null;
  const winners = frame.resultShown ? Object.entries(shownRound.hands.reduce<Record<string, number>>((sums, hand) => {
    sums[hand.player] = (sums[hand.player] ?? 0) + handReturn(hand) - hand.stake;
    return sums;
  }, {})).filter(([, net]) => net > 0).sort((a, b) => b[1] - a[1]).map(([player, net]) => ({ me: player === me, player: profileOf(player), net })) : [];
  const nextIn = round.phase === 'settled' && round.endsAt ? Math.max(0, Date.parse(round.endsAt) - now) : null;
  const historyRows = shownHistory;
  const bettingSeconds = Math.max(0, Math.ceil((bettingLeft ?? 0) / 1000));
  const feltLabel = liveFrame.stage === 'betting' ? `Đặt cược · ${bettingSeconds}s`
    : liveFrame.stage === 'dealing' ? 'Đang chia bài'
    : liveFrame.stage === 'insurance' ? 'Bảo hiểm?'
    : liveFrame.stage === 'playing' ? (myTurnHand ? 'Lượt của bạn' : `Lượt của ${turnOwner}`)
    : liveFrame.stage === 'dealer' ? 'Nhà cái lật bài'
    : null;

  const hint = table.status === 'closed' ? 'Bàn này đã đóng.'
    : !seated ? 'Bạn không còn ngồi ở bàn này.'
    : liveFrame.stage === 'betting'
      ? iAmReady ? (waiting.length ? `Chờ ${waiting.length} người nữa${round.bettingEndsAt ? `, hoặc hết ${bettingSeconds} giây` : ''}.` : 'Đang chia bài…')
        : myStakedHere + stakesTotal(localStakes) > 0 ? `Đã đặt ${formatEmber(myStakedHere + stakesTotal(localStakes))} Ember. Bấm “Chia luôn” khi xong${round.bettingEndsAt ? `, hoặc chờ ${bettingSeconds} giây` : ''}.`
        : `Còn ${bettingSeconds} giây đặt cược. Chọn chip rồi bấm vào ô cược; bạn ngồi được tối đa ${table.seatsPerPlayer} ô.`
      : liveFrame.stage === 'dealing' ? 'Đang chia bài…'
      : liveFrame.stage === 'insurance' ? (insuranceHands.length ? 'Nhà cái ngửa A: bạn có mua bảo hiểm không?' : 'Chờ mọi người quyết bảo hiểm…')
      : liveFrame.stage === 'playing' ? (myTurnHand ? `Lượt của bạn: ${myTurnHand.total}${myTurnHand.soft && myTurnHand.total < 21 ? ' (mềm)' : ''}. Rút, Dằn${myTurnHand.actions.includes('double') ? ', Gấp đôi' : ''}${myTurnHand.actions.includes('split') ? ', Tách' : ''}?` : `Lượt của ${turnOwner}.`)
      : liveFrame.stage === 'dealer' ? 'Nhà cái lật bài…'
      : resultNet ? (resultNet.settled ? `${resultNet.net > 0 ? `Bạn lãi ${formatEmber(resultNet.net)} Ember.` : resultNet.net < 0 ? `Bạn lỗ ${formatEmber(-resultNet.net)} Ember.` : 'Bạn hòa vốn.'}` : 'Đang quyết toán…')
      : 'Ván đã xong.';

  const headerActions = <>
    <button type="button" className={`dby-icon-btn${muted ? ' is-muted' : ''}`} aria-pressed={!muted} aria-label={muted ? 'Bật âm thanh' : 'Tắt âm thanh'} onClick={toggleMute}><SoundIcon muted={muted} /></button>
    <button type="button" className="dby-icon-btn" aria-label="Cách chơi" onClick={() => setHelpOpen(true)}><Icon name="helpCircle" size={20} /></button>
    <span className="dby-balance" aria-label={`Số dư ${formatEmber(shownEmber)} Ember`}><Icon name="coins" size={16} /><strong>{formatEmber(shownEmber)}</strong><span>Ember</span></span>
  </>;

  const people = seatedKeys.map(player => ({ player, seats: table.seats.filter(seat => seat.player === player).map(seat => seat.index + 1) }));

  return <Page title={title} back="/friends/cards/casino" bell={false} width="wide" className="derby-page bj-page" actions={headerActions}>
    <div className="dby bj">
      <div className="dby__main">
        <section className="bj-bar" aria-label="Thông tin bàn">
          <span className="bj-bar__table">Bàn <b>{table.number}</b></span>
          <span className="bj-bar__count">{table.seats.filter(seat => seat.player).length}/{table.size} ô có người</span>
          <span className="bj-bar__grow" />
          {seated && table.status === 'open' && <button type="button" className="dby-btn dby-btn--ghost" onClick={() => void leave()}><Icon name="logOut" size={16} />Rời bàn</button>}
        </section>

        {(!seated || table.status === 'closed') && <div className="bj-away" role="status">
          <span>{table.status === 'closed' ? 'Bàn này đã đóng.' : 'Bạn không còn ngồi ở bàn này (vắng mặt, hoặc ngồi 3 ván không cược).'}</span>
          <button type="button" className="dby-btn bj-btn--primary" disabled={joining} onClick={() => void joinTable()}>Ngồi lại</button>
        </div>}

        <section ref={feltRef} className="bj-felt" data-stage={frame.stage} data-last={showLast || undefined} aria-label={`Bàn Blackjack ${table.number}`}>
          {round.phase === 'betting' && round.bettingEndsAt && <span className="dby-pitch__timer" aria-hidden="true">
            <span style={{ transform: `scaleX(${Math.max(0, Math.min(1, (bettingLeft ?? 0) / config.bettingMs))})` }} data-hurry={(bettingLeft ?? 0) <= 3_000 || undefined} />
          </span>}
          <span className="bj-shoe" aria-hidden="true" />
          <div className="bj-felt__dealer">
            <span className="bj-felt__who">Nhà cái</span>
            <DealerHand round={shownRound} shown={frame.dealerShown} holeUp={frame.holeUp} fly={live} />
          </div>
          <p className="bj-felt__rules" aria-hidden="true">Nhà cái dừng ở mọi 17 · Blackjack trả 3:2 · Bảo hiểm trả 2:1</p>
          <div className="bj-felt__status">
            {/* Once the next round is open, its countdown takes this row (the last round's cards stay on the felt). */}
            {frame.resultShown && resultNet?.settled && !showLast
              ? <div className="bj-result" data-tone={resultNet.net > 0 ? 'up' : resultNet.net < 0 ? 'down' : 'flat'} role="status">
                <strong>{resultNet.net > 0 ? 'Thắng' : resultNet.net < 0 ? 'Thua' : 'Hòa vốn'}</strong><span>{signedEmber(resultNet.net)} Ember</span>
              </div>
              : feltLabel && <span className="bj-felt__stage" aria-hidden="true">{feltLabel}</span>}
          </div>
          <div className="bj-seats" style={{ '--seats': table.size, '--arc-room': `${ARC_ROOM}px` } as CSSProperties}>
            {table.seats.map(seat => {
              const index = seat.index;
              // While the last round stays on the felt, a box keeps its old cards only if the same player still sits there.
              const hands = shownRound.hands.filter(hand => hand.seat === index && (!showLast || hand.player === seat.player));
              const owner = seat.player ?? hands[0]?.player ?? null;
              const pot = stakesAt(index);
              const turnHere = !showLast && round.turn && liveFrame.open && round.phase === 'playing' ? hands.find(hand => hand.id === round.turn!.hand) : undefined;
              const ringLeft = turnHere ? (Date.parse(round.turn!.endsAt) - now) / config.turnMs : 1;
              const canSit = !seat.player && !seat.held && table.status === 'open' && table.mySeats.length < table.seatsPerPlayer;
              const myBetHere = round.phase !== 'settled' && round.pot[String(index)]?.player === me;
              const canRelease = seat.me && table.mySeats.length > 1 && !myBetHere && potTotal(localStakes[String(index)]) === 0 && table.status === 'open';
              return <div key={index}
                className={`bj-seat${seat.me ? ' is-me' : ''}${turnHere ? ' is-turn' : ''}${!owner ? ' is-empty' : ''}`}
                style={arcStyle(index, table.size)} data-seat={index}
                aria-label={`Ô ${index + 1}${owner ? `: ${nameOf(owner)}` : ': trống'}`}>
                <div className="bj-seat__hands" data-hands={hands.length}>
                  {hands.map(hand => <HandView key={hand.id} hand={hand} shown={frame.shown[hand.id] ?? 0} resultShown={frame.resultShown} active={turnHere?.id === hand.id} fly={live} />)}
                </div>
                {!showLast && hands[0] && <SideResults hand={hands.find(hand => hand.splitFrom === null)} stakes={round.pot[String(index)] ?? EMPTY} />}
                {round.phase === 'betting' && seat.me && table.status === 'open'
                  ? <BetSpots seat={index} stakes={pot} chip={chip} label={`Ô ${index + 1}`} block={blockFor(index, chip)} onBet={kind => stake(index, kind)} />
                  : round.phase === 'betting' && potTotal(pot) > 0 && <span className="bj-seat__pot" title={`{formatEmber(potTotal(pot))} Ember`}><i className="dby-coin" aria-hidden="true" />{shortEmber(potTotal(pot))}</span>}
                <div className="bj-seat__who">
                  {owner
                    ? <TimerRing left={ringLeft} hurry={Boolean(turnHere) && ringLeft < 0.3}><Avatar player={profileOf(owner)} me={owner === me} /></TimerRing>
                    : null}
                  <span className="bj-seat__name">{owner ? nameOf(owner) : `Ô ${index + 1}`}</span>
                  {round.phase === 'betting' && owner && round.ready.includes(owner) && <span className="bj-seat__ready">Sẵn sàng</span>}
                  {canSit && <button type="button" className="bj-sit" aria-label={`Ngồi ô ${index + 1}`} onClick={() => void sit(index)}>Ngồi</button>}
                  {canRelease && <button type="button" className="bj-release" aria-label={`Bỏ ô ${index + 1}`} title="Bỏ ô này" onClick={() => void release(index)}><Icon name="x" size={12} /></button>}
                </div>
              </div>;
            })}
          </div>
        </section>

        <section className="dby-table bj-controls" aria-label="Điều khiển">
          {myTurnHand && <ActionBar actions={myTurnHand.actions} blocked={blocked} busy={busy} onAct={action => void move(action, myTurnHand.id)} />}
          {myTurnHand && <p className="bj-turn-clock" data-hurry={turnLeft < 4_000 || undefined}>Còn {Math.max(0, Math.ceil(turnLeft / 1000))} giây</p>}
          {insuranceHands.length > 0 && <InsurancePanel cost={insuranceCost} hands={insuranceHands.length} busy={busy} blocked={insuranceCost > data.ember ? 'Không đủ Ember' : null} onAnswer={take => void insure(take)} />}
          {round.phase === 'betting' && table.status === 'open' && seated && <div className="dby-controls">
            <ChipRail chips={config.chips} value={chip} onChange={chooseChip} disabledAbove={Math.max(config.minBet, spendable)} />
            <div className="dby-actions">
              <button type="button" className="dby-btn dby-btn--ghost" disabled={Boolean(repeatBlock) || busy} title={repeatBlock ?? undefined} onClick={placeRepeat}><Icon name="refresh" size={16} />Đặt lại</button>
              {iAmReady
                ? <span className="bj-ready" role="status">{waiting.length ? `Chờ ${waiting.length} người…` : 'Đang chia…'}</span>
                : <button type="button" className="dby-btn bj-btn--primary" disabled={Boolean(readyBlock) || busy} title={readyBlock ?? undefined} onClick={() => void ready()}>Chia luôn</button>}
            </div>
          </div>}
          {nextIn !== null && table.status === 'open' && <p className="dby-muted bj-next">Ván mới sau {Math.ceil(nextIn / 1000)} giây</p>}
          <p className="dby-hint" role="status">{hint}</p>
        </section>
      </div>

      <aside className="dby-side" aria-label="Người chơi và lịch sử">
        <section className="dby-panel" aria-labelledby="bj-people-title">
          <header className="dby-panel__head"><h2 id="bj-people-title">Ở bàn {table.number}</h2><span>{people.length} người</span></header>
          {people.length ? <ul className="bj-people">
            {people.map(row => <li key={row.player}>
              <Avatar player={profileOf(row.player)} me={row.player === me} />
              <span>{nameOf(row.player)}</span>
              <small>Ô {row.seats.join(', ')}</small>
            </li>)}
          </ul> : <p className="dby-muted">Bàn đang trống.</p>}
          {winners.length > 0 && <><h3 className="dby-round__title">Thắng ván này</h3><Winners winners={winners} /></>}
        </section>
        <section className="dby-panel" aria-labelledby="bj-history-title">
          <header className="dby-panel__head"><h2 id="bj-history-title">Ván của bạn</h2><span>{history.data?.rounds.length ?? 0} ván</span></header>
          <HistoryList rows={historyRows} loading={history.isLoading} onPick={setFairId} />
          <button type="button" className="dby-link" onClick={() => setFairId(shownRound.id)}>Hash ván {shownRound.id.slice(-6)} · kiểm chứng</button>
        </section>
      </aside>
    </div>

    <Dialog open={helpOpen} title="Cách chơi Ember Blackjack" onClose={() => setHelpOpen(false)}>
      {/* Built only while open: the table re-renders ten times a second. */}
      {helpOpen && <><ol className="dby-steps">
        <li><strong>Vào bàn</strong><span>Bạn được xếp vào bàn có số nhỏ nhất còn ô trống; bàn {config.seats} ô kín thì mở bàn tiếp theo. Bấm “Ngồi” để ngồi thêm, tối đa {config.seatsPerPlayer} ô, mỗi ô là một tay.</span></li>
        <li><strong>Đặt cược</strong><span>Từ {formatEmber(config.minBet)} Ember, không có mức tối đa. Mỗi ván có {Math.round(config.bettingMs / 1000)} giây đặt cược, tính từ lúc ván mở; hết giờ mà chưa ai cược thì đếm lại. Khi mọi người đang ngồi đều đã cược và bấm “Chia luôn”, bài chia ngay.</span></li>
        <li><strong>Mục tiêu</strong><span>Tổng điểm gần 21 hơn nhà cái mà không quá 21. Lá 2–10 theo số, J/Q/K là 10, A là 1 hoặc 11. A với một lá 10 điểm ở hai lá đầu là Blackjack, trả 3 ăn 2.</span></li>
        <li><strong>Lượt của bạn</strong><span>Rút (H), Dằn (S), Gấp đôi (D: thêm một cược, nhận đúng một lá), Tách (P: hai lá cùng điểm thành hai tay, tách một lần; tách A thì mỗi tay một lá). Mỗi quyết định có {Math.round(config.turnMs / 1000)} giây, hết giờ thì tự dằn.</span></li>
        <li><strong>Nhà cái</strong><span>Có một lá úp. Ngửa A thì mời bảo hiểm (nửa tiền cược, trả 2 ăn 1). Ngửa A hoặc lá 10 điểm thì soi bài: có Blackjack là ván dừng ngay, bạn chỉ mất cược gốc. Nhà cái rút tới 17 và dừng ở mọi 17.</span></li>
        <li><strong>Cược phụ</strong><span>Perfect Pairs (hai lá đầu là đôi): khác màu 5 ăn 1, cùng màu 12 ăn 1, giống hệt 25 ăn 1. 21+3 (hai lá đầu cùng lá ngửa của nhà cái): thùng 5, sảnh 10, sám 30, thùng phá sảnh 40, sám cùng chất 100 ăn 1.</span></li>
        <li><strong>Giữ ô</strong><span>Rời trang hoặc mất kết nối quá {Math.round(config.awayMs / 1000)} giây, hoặc ngồi {config.missedRounds} ván liền không cược, thì ô được trả cho người khác. Tay đang chơi dở vẫn tự dằn và quyết toán bình thường.</span></li>
      </ol>
      <p className="dby-dialog__note">Shoe 8 bộ, xáo lại mỗi ván từ seed của ván; hash của seed có trước khi chia, seed mở khi quyết toán. Không có trần trả. Bạn bè hiện tên, người khác hiện “Người chơi khác”.</p>
      <p className="dby-dialog__note">Ember chỉ là tiền trong Ember Duel, không quy đổi thành tiền thật.</p></>}
    </Dialog>
    <BlackjackFairness roundId={fairId} onClose={closeFair} />
  </Page>;
}
