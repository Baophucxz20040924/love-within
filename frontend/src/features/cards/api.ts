import { apiRequest } from '../../lib/apiClient';
import type { Action, Board, BuyResult, Catalog, Difficulty, EmberDuelInbox, MatchResult, OpenResult, PlayerView, PvpChallengeList, PvpMatchView, RandomPackResult, Shrine, ShrineTitleView, UpgradeResult, WriteResult } from './types';
import type { AviatorState, AviatorBet, AviatorRound } from './aviatorTypes';
import type { DerbyBet, DerbyHistory, DerbyRound, DerbyStakes, DerbyState } from './derbyTypes';
import type { CrazyBet, CrazyHistory, CrazyRound, CrazyStakes, CrazyState, Flapper } from './crazyTypes';
import type { SicboBet, SicboHistory, SicboRound, SicboStakes, SicboState } from './sicboTypes';
import type { BaccaratBet, BaccaratHistory, BaccaratRound, BaccaratStakes, BaccaratState } from './baccaratTypes';
import type { StockBet, StockHistory, StockRound, StockStakes, StockState } from './stockTypes';
import type { FunkyBet, FunkyHistory, FunkyRound, FunkyStakes, FunkyState } from './funkyTypes';
import type { IcefishBet, IcefishHistory, IcefishRound, IcefishStakes, IcefishState } from './icefishTypes';
import type { TycoonBet, TycoonHistory, TycoonRound, TycoonStakes, TycoonState } from './tycoonTypes';
import type { MoveChange } from './betTable';
import type { BlackjackAction, BlackjackBet, BlackjackHistoryRow, BlackjackRound, BlackjackState, SideKind } from './blackjackTypes';
import type { SlotHistoryResponse, SlotMath, SlotRotateResponse, SlotSpinResponse, SlotSpinView, SlotState } from './slotTypes';
import type { MistHistoryResponse, MistMath, MistMode, MistSpinResponse, MistSpinView, MistState, SlotLobby } from './mistTypes';
import type { AviaHistoryResponse, AviaMath, AviaMode, AviaSpinResponse, AviaSpinView, AviaState } from './aviaTypes';

const base = '/friends/cards';
export const cardsKey = (userId: string) => ['friends', 'cards', userId] as const;
export const catalogKey = ['friends', 'cards', 'catalog'] as const;
export interface Operation { operationId: string; expectedRevision: number; matchId?: string }
const post = <T>(path: string, body: unknown, timeoutMs = 20_000) => apiRequest<WriteResult<T>>(`${base}/${path}`, { method: 'POST', body, timeoutMs });
const put = <T>(path: string, body: unknown) => apiRequest<WriteResult<T>>(`${base}/${path}`, { method: 'PUT', body, timeoutMs: 20_000 });

export const cardsApi = {
  catalog: (signal?: AbortSignal) => apiRequest<Catalog>(`${base}/catalog`, { signal, timeoutMs: 20_000 }),
  state: (signal?: AbortSignal) => apiRequest<PlayerView>(`${base}/state`, { signal, timeoutMs: 15_000 }),
  inbox: (signal?: AbortSignal) => apiRequest<EmberDuelInbox>(`${base}/inbox`, { signal, timeoutMs: 15_000 }),
  markInboxSeen: (ids: string[]) => apiRequest<{ ok: true }>(`${base}/inbox/seen`, { method: 'POST', body: { ids }, timeoutMs: 15_000 }),
  claimGift: (op: Operation, noticeId: string) => post<{ noticeId: string; packId: string; count: number }>(`inbox/${encodeURIComponent(noticeId)}/claim`, op),
  board: (cursor?: string, signal?: AbortSignal) => apiRequest<Board>(`${base}/leaderboard?limit=20${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal, timeoutMs: 15_000 }),
  /** Lò Thiêng: tiers and who burned most; burning (for good) and wearing a title. */
  shrine: (signal?: AbortSignal) => apiRequest<Shrine>(`${base}/shrine`, { signal, timeoutMs: 15_000 }),
  burnEmber: (op: Operation, amount: number) => post<{ amount: number; burned: number; reached: ShrineTitleView | null }>('shrine/burn', { ...op, amount }),
  wearTitle: (op: Operation, titleId: string | null) => post<{ title: ShrineTitleView | null }>('shrine/title', { ...op, titleId }),
  onboard: (op: Operation) => post<{ ember: number; packId: string; packs: number; deckId: string }>('onboard', op),
  claimLogin: (op: Operation) => post<{ ember: number }>('daily/claim-login', op),
  claimQuest: (op: Operation, questId: string) => post<{ ember: number; questId: string }>('daily/claim-quest', { ...op, questId }),
  purchaseAndOpen: (op: Operation, packId: string, count: 1 | 10) => post<OpenResult & { emberSpent: number }>('packs/purchase-open', { ...op, packId, count }),
  buyPacks: (op: Operation, packId: string, count: 1 | 10) => post<BuyResult>('packs/buy', { ...op, packId, count }),
  spinRandom: (op: Operation) => post<RandomPackResult>('packs/spin-random', op),
  openPack: (op: Operation, packId: string, count = 1) => post<OpenResult>('packs/open', { ...op, packId, count }),
  /** Merge: the copy at `level` eats one +0 copy of the same card. */
  upgrade: (op: Operation, cardId: string, level: number) => post<UpgradeResult>('cards/upgrade', { ...op, cardId, level }),
  saveDeck: (op: Operation, deckId: string, name: string, cardIds: string[], formation?: import('./types').FormationSnapshot) => put<{ deckId: string; problems: string[] }>(`decks/${deckId}`, { ...op, name, cardIds, ...(formation ? { formation } : {}) }),
  deleteDeck: (op: Operation, deckId: string) => post<{ deckId: string }>(`decks/${deckId}/delete`, op),
  activateDeck: (op: Operation, deckId: string) => post<{ deckId: string }>(`decks/${deckId}/activate`, op),
  startMatch: (op: Operation, difficulty: Difficulty, deckId?: string, formation?: import('./types').FormationSnapshot) => post<MatchResult>('match/start', { ...op, difficulty, ...(deckId ? { deckId } : {}), ...(formation ? { formation } : {}) }),
  action: (op: Operation, action: Action) => post<MatchResult>('match/action', { ...op, action }),
  pvpChallenges: (signal?: AbortSignal) => apiRequest<PvpChallengeList>(`${base}/pvp/challenges`, { signal, timeoutMs: 15_000 }),
  pvpChallenge: (op: Operation, targetUserId: string, deckId?: string, formation?: import('./types').FormationSnapshot) => apiRequest<{ id: string; status: string; expiresAt: string }>(`${base}/pvp/challenges`, { method: 'POST', body: { ...op, targetUserId, ...(deckId ? { deckId } : {}), ...(formation ? { formation } : {}) } }),
  pvpAccept: (challengeId: string, op: Operation, deckId?: string, formation?: import('./types').FormationSnapshot) => apiRequest<{ matchId: string }>(`${base}/pvp/challenges/${encodeURIComponent(challengeId)}/accept`, { method: 'POST', body: { ...op, ...(deckId ? { deckId } : {}), ...(formation ? { formation } : {}) } }),
  pvpDecline: (challengeId: string, op: Operation) => apiRequest<{ ok: true }>(`${base}/pvp/challenges/${encodeURIComponent(challengeId)}/decline`, { method: 'POST', body: op }),
  /** `since`: the revision on screen; the response then only carries the events of later revisions. */
  pvpMatch: (matchId: string, since?: number, signal?: AbortSignal) => apiRequest<PvpMatchView>(`${base}/pvp/${encodeURIComponent(matchId)}${since !== undefined ? `?since=${since}` : ''}`, { signal, timeoutMs: 15_000 }),
  pvpAction: (matchId: string, op: Operation, action: Action) => apiRequest<PvpMatchView>(`${base}/pvp/${encodeURIComponent(matchId)}/action`, { method: 'POST', body: { ...op, action }, timeoutMs: 20_000 }),
  crazyState: (signal?: AbortSignal) => apiRequest<CrazyState>(`${base}/crazy/state`, { signal, timeoutMs: 15_000 }),
  crazyHistory: (signal?: AbortSignal) => apiRequest<CrazyHistory>(`${base}/crazy/history`, { signal, timeoutMs: 15_000 }),
  crazyRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: CrazyRound }>(`${base}/crazy/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round's next mark (at most 25 s), then the round as it stands. */
  crazyWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: CrazyRound }>(`${base}/crazy/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  crazyBet: (op: Operation, roundId: string, stakes: Partial<CrazyStakes>) => apiRequest<CrazyState & { bet: CrazyBet }>(`${base}/crazy/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  /** Taking a slip back (its Ember comes back) and moving Ember between spots, while betting is open. */
  derbyWithdraw: (betId: string) => apiRequest<DerbyState>(`${base}/derby/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  derbyMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<DerbyState>(`${base}/derby/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  crazyWithdraw: (betId: string) => apiRequest<CrazyState>(`${base}/crazy/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  crazyMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<CrazyState>(`${base}/crazy/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  sicboWithdraw: (betId: string) => apiRequest<SicboState>(`${base}/sicbo/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  sicboMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<SicboState>(`${base}/sicbo/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  crazyPick: (roundId: string, kind: 'chest' | 'flap', value: number) => apiRequest<{ picks: { chest: number | null; flap: Flapper | null } }>(`${base}/crazy/rounds/${encodeURIComponent(roundId)}/pick`, { method: 'POST', body: { kind, value }, timeoutMs: 15_000 }),
  /** Sicbo Ember (plan/EMBER_SICBO.md): three dice, 52 spots, lightning. */
  sicboState: (signal?: AbortSignal) => apiRequest<SicboState>(`${base}/sicbo/state`, { signal, timeoutMs: 15_000 }),
  sicboHistory: (signal?: AbortSignal) => apiRequest<SicboHistory>(`${base}/sicbo/history`, { signal, timeoutMs: 15_000 }),
  sicboRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: SicboRound }>(`${base}/sicbo/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round's next mark (at most 25 s), then the round as it stands. */
  sicboWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: SicboRound }>(`${base}/sicbo/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  sicboBet: (op: Operation, roundId: string, stakes: SicboStakes) => apiRequest<SicboState & { bet: SicboBet }>(`${base}/sicbo/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  baccaratState: (signal?: AbortSignal) => apiRequest<BaccaratState>(`${base}/baccarat/state`, { signal, timeoutMs: 15_000 }),
  baccaratWithdraw: (betId: string) => apiRequest<BaccaratState>(`${base}/baccarat/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  baccaratMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<BaccaratState>(`${base}/baccarat/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  baccaratHistory: (signal?: AbortSignal) => apiRequest<BaccaratHistory>(`${base}/baccarat/history`, { signal, timeoutMs: 15_000 }),
  baccaratRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: BaccaratRound }>(`${base}/baccarat/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  baccaratWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: BaccaratRound }>(`${base}/baccarat/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  baccaratBet: (op: Operation, roundId: string, stakes: BaccaratStakes) => apiRequest<BaccaratState & { bet: BaccaratBet }>(`${base}/baccarat/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  /** Sàn Ember (plan/EMBER_STOCK.md): Lên or Xuống on a pretend stock. */
  stockState: (signal?: AbortSignal) => apiRequest<StockState>(`${base}/stock/state`, { signal, timeoutMs: 15_000 }),
  stockHistory: (signal?: AbortSignal) => apiRequest<StockHistory>(`${base}/stock/history`, { signal, timeoutMs: 15_000 }),
  stockRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: StockRound }>(`${base}/stock/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until there is more to show (the opening, then the points so far about twice a second). */
  stockWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: StockRound }>(`${base}/stock/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  stockBet: (op: Operation, roundId: string, stakes: StockStakes) => apiRequest<StockState & { bet: StockBet }>(`${base}/stock/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  stockWithdraw: (betId: string) => apiRequest<StockState>(`${base}/stock/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  stockMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<StockState>(`${base}/stock/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  /** Funky Ember (plan/EMBER_FUNKY.md): the disco wheel with letters, stage lights and four bonus games. */
  funkyState: (signal?: AbortSignal) => apiRequest<FunkyState>(`${base}/funky/state`, { signal, timeoutMs: 15_000 }),
  funkyHistory: (signal?: AbortSignal) => apiRequest<FunkyHistory>(`${base}/funky/history`, { signal, timeoutMs: 15_000 }),
  funkyRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: FunkyRound }>(`${base}/funky/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round's next mark (at most 25 s), then the round as it stands. */
  funkyWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: FunkyRound }>(`${base}/funky/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  funkyBet: (op: Operation, roundId: string, stakes: FunkyStakes) => apiRequest<FunkyState & { bet: FunkyBet }>(`${base}/funky/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  funkyWithdraw: (betId: string) => apiRequest<FunkyState>(`${base}/funky/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  funkyMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<FunkyState>(`${base}/funky/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  funkyPick: (roundId: string, kind: 'glass' | 'ladder', value: number) => apiRequest<{ picks: { glass: number | null; ladder: number | null } }>(`${base}/funky/rounds/${encodeURIComponent(roundId)}/pick`, { method: 'POST', body: { kind, value }, timeoutMs: 15_000 }),
  /** Câu Cá Băng (plan/EMBER_ICEFISH.md): the speed wheel of leaves and fish, boosts and the fishing game. */
  icefishState: (signal?: AbortSignal) => apiRequest<IcefishState>(`${base}/icefish/state`, { signal, timeoutMs: 15_000 }),
  icefishHistory: (signal?: AbortSignal) => apiRequest<IcefishHistory>(`${base}/icefish/history`, { signal, timeoutMs: 15_000 }),
  icefishRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: IcefishRound }>(`${base}/icefish/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round's next mark (at most 25 s), then the round as it stands. */
  icefishWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: IcefishRound }>(`${base}/icefish/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  icefishBet: (op: Operation, roundId: string, stakes: IcefishStakes) => apiRequest<IcefishState & { bet: IcefishBet }>(`${base}/icefish/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  icefishWithdraw: (betId: string) => apiRequest<IcefishState>(`${base}/icefish/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  icefishMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<IcefishState>(`${base}/icefish/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  /** Tỷ Phú Ember (plan/EMBER_TYCOON.md): the wheel of numbers, Cơ Hội and the 2 Lượt / 4 Lượt board games. */
  tycoonState: (signal?: AbortSignal) => apiRequest<TycoonState>(`${base}/tycoon/state`, { signal, timeoutMs: 15_000 }),
  tycoonHistory: (signal?: AbortSignal) => apiRequest<TycoonHistory>(`${base}/tycoon/history`, { signal, timeoutMs: 15_000 }),
  tycoonRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: TycoonRound }>(`${base}/tycoon/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round's next mark (at most 25 s), then the round as it stands. */
  tycoonWatch: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: TycoonRound }>(`${base}/tycoon/rounds/${encodeURIComponent(roundId)}/watch`, { signal, timeoutMs: 40_000 }),
  tycoonBet: (op: Operation, roundId: string, stakes: TycoonStakes) => apiRequest<TycoonState & { bet: TycoonBet }>(`${base}/tycoon/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  tycoonWithdraw: (betId: string) => apiRequest<TycoonState>(`${base}/tycoon/bets/${encodeURIComponent(betId)}/withdraw`, { method: 'POST', body: {}, timeoutMs: 20_000 }),
  tycoonMove: (operationId: string, roundId: string, change: MoveChange) => apiRequest<TycoonState>(`${base}/tycoon/moves`, { method: 'POST', body: { operationId, roundId, ...change }, timeoutMs: 20_000 }),
  /** Ember Blackjack (plan/EMBER_BLACKJACK.md): sits the player at their table, or the first table with a free box. */
  blackjackJoin: () => apiRequest<{ tableId: string; number: number }>(`${base}/blackjack/join`, { method: 'POST', body: {}, timeoutMs: 15_000 }),
  blackjackTable: (tableId: string, signal?: AbortSignal) => apiRequest<BlackjackState>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the table's next mark or change (at most 20 s); `version` is the one on screen. */
  blackjackWatch: (tableId: string, version: string | undefined, signal?: AbortSignal) => apiRequest<BlackjackState>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/watch${version ? `?version=${encodeURIComponent(version)}` : ''}`, { signal, timeoutMs: 40_000 }),
  blackjackTakeSeat: (tableId: string, index: number) => apiRequest<BlackjackState>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/seats`, { method: 'POST', body: { index }, timeoutMs: 15_000 }),
  blackjackReleaseSeat: (tableId: string, index: number) => apiRequest<BlackjackState>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/seats/release`, { method: 'POST', body: { index }, timeoutMs: 15_000 }),
  blackjackLeave: (tableId: string) => apiRequest<{ left: boolean }>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/leave`, { method: 'POST', body: {}, timeoutMs: 15_000 }),
  blackjackBet: (op: Operation, tableId: string, roundId: string, seat: number, kind: SideKind, amount: number) => apiRequest<BlackjackState & { bet: BlackjackBet }>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/bets`, { method: 'POST', body: { ...op, roundId, seat, kind, amount }, timeoutMs: 20_000 }),
  /** "Chia luôn": once everyone seated has bet and pressed it, the cards go out. */
  blackjackReady: (tableId: string, roundId: string) => apiRequest<BlackjackState>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/ready`, { method: 'POST', body: { roundId }, timeoutMs: 20_000 }),
  blackjackMove: (op: Operation, tableId: string, roundId: string, roundRevision: number, hand: number, action: BlackjackAction) => apiRequest<BlackjackState>(`${base}/blackjack/tables/${encodeURIComponent(tableId)}/actions`, { method: 'POST', body: { ...op, roundId, roundRevision, hand, action }, timeoutMs: 20_000 }),
  blackjackHistory: (signal?: AbortSignal) => apiRequest<{ rounds: BlackjackHistoryRow[] }>(`${base}/blackjack/history`, { signal, timeoutMs: 15_000 }),
  blackjackRound: (roundId: string, signal?: AbortSignal) => apiRequest<{ round: BlackjackRound }>(`${base}/blackjack/rounds/${encodeURIComponent(roundId)}`, { signal, timeoutMs: 15_000 }),
  derbyState: (signal?: AbortSignal) => apiRequest<DerbyState>(`${base}/derby/state`, { signal, timeoutMs: 15_000 }),
  derbyHistory: (signal?: AbortSignal) => apiRequest<DerbyHistory>(`${base}/derby/history`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round's cards are revealed (at most 25 s); `revealed: false` means ask again. */
  derbyReveal: (roundId: string, signal?: AbortSignal) => apiRequest<{ revealed: boolean; round: DerbyRound | null }>(`${base}/derby/rounds/${encodeURIComponent(roundId)}/reveal`, { signal, timeoutMs: 40_000 }),
  derbyBet: (op: Operation, roundId: string, stakes: Partial<DerbyStakes>) => apiRequest<DerbyState & { bet: DerbyBet }>(`${base}/derby/bets`, { method: 'POST', body: { ...op, roundId, stakes }, timeoutMs: 20_000 }),
  aviatorState: (signal?: AbortSignal) => apiRequest<AviatorState>(`${base}/aviator/state`, { signal, timeoutMs: 15_000 }),
  /** Held open by the server until the round crashes (at most 25 s); `landed: false` means ask again. */
  aviatorLanding: (roundId: string, signal?: AbortSignal) => apiRequest<{ landed: boolean; round: AviatorRound | null }>(`${base}/aviator/rounds/${encodeURIComponent(roundId)}/landing`, { signal, timeoutMs: 40_000 }),
  aviatorHistory: (signal?: AbortSignal) => apiRequest<{ rounds: (AviatorRound & { bets: AviatorBet[] })[] }>(`${base}/aviator/history`, { signal, timeoutMs: 15_000 }),
  aviatorBet: (op: Operation, roundId: string, amount: number, autoCashoutMultiplier: number | null) => apiRequest<AviatorState>(`${base}/aviator/bets`, { method: 'POST', body: { ...op, roundId, amount, autoCashoutMultiplier }, timeoutMs: 20_000 }),
  aviatorCashout: (op: Operation, betId: string, roundId: string) => apiRequest<AviatorState>(`${base}/aviator/bets/${encodeURIComponent(betId)}/cashout`, { method: 'POST', body: { ...op, roundId }, timeoutMs: 20_000 }),
  slotLobby: (signal?: AbortSignal) => apiRequest<SlotLobby>(`${base}/slot/lobby`, { signal, timeoutMs: 15_000 }),
  slotState: (signal?: AbortSignal) => apiRequest<SlotState>(`${base}/slot/state?game=forge`, { signal, timeoutMs: 15_000 }),
  slotSpin: (op: Operation, bet: number, mode: 'base' | 'buy' = 'base') => apiRequest<SlotSpinResponse>(`${base}/slot/spins`, { method: 'POST', body: mode === 'buy' ? { ...op, bet, game: 'forge', mode } : { ...op, bet }, timeoutMs: 30_000 }),
  slotHistory: (limit = 30, signal?: AbortSignal) => apiRequest<SlotHistoryResponse>(`${base}/slot/history?limit=${limit}&game=forge`, { signal, timeoutMs: 15_000 }),
  slotSpinById: (spinId: string, signal?: AbortSignal) => apiRequest<{ spin: SlotSpinView; math: SlotMath | null }>(`${base}/slot/spins/${encodeURIComponent(spinId)}`, { signal, timeoutMs: 15_000 }),
  slotRotateSeed: (clientSeed: string | null) => apiRequest<SlotRotateResponse>(`${base}/slot/seed/rotate`, { method: 'POST', body: { clientSeed }, timeoutMs: 15_000 }),
  /** Sương Đen shares the seed line and the rotate endpoint with Lò Rèn. */
  mistState: (signal?: AbortSignal) => apiRequest<MistState>(`${base}/slot/state?game=mist`, { signal, timeoutMs: 15_000 }),
  mistSpin: (op: Operation, bet: number, mode: MistMode) => apiRequest<MistSpinResponse>(`${base}/slot/spins`, { method: 'POST', body: { ...op, bet, game: 'mist', mode }, timeoutMs: 30_000 }),
  mistHistory: (limit = 30, signal?: AbortSignal) => apiRequest<MistHistoryResponse>(`${base}/slot/history?limit=${limit}&game=mist`, { signal, timeoutMs: 15_000 }),
  mistSpinById: (spinId: string, signal?: AbortSignal) => apiRequest<{ spin: MistSpinView; math: MistMath | null }>(`${base}/slot/spins/${encodeURIComponent(spinId)}`, { signal, timeoutMs: 15_000 }),
  /** Aviator Ember 2 runs on the slot engine (seed line, history, rotate) but is listed in the Casino lobby. */
  aviaState: (signal?: AbortSignal) => apiRequest<AviaState>(`${base}/slot/state?game=avia`, { signal, timeoutMs: 15_000 }),
  aviaSpin: (op: Operation, bet: number, mode: AviaMode) => apiRequest<AviaSpinResponse>(`${base}/slot/spins`, { method: 'POST', body: { ...op, bet, game: 'avia', mode }, timeoutMs: 30_000 }),
  aviaHistory: (limit = 30, signal?: AbortSignal) => apiRequest<AviaHistoryResponse>(`${base}/slot/history?limit=${limit}&game=avia`, { signal, timeoutMs: 15_000 }),
  aviaSpinById: (spinId: string, signal?: AbortSignal) => apiRequest<{ spin: AviaSpinView; math: AviaMath | null }>(`${base}/slot/spins/${encodeURIComponent(spinId)}`, { signal, timeoutMs: 15_000 }),
};
