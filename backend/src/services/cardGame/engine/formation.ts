import { EngineError, type Minion, type Position } from './types.js';

export type Lane = 'frontline' | 'backline';
export interface FormationSlot { id: string; lane: Lane; row: number; column: number; temporary?: true }
export interface FormationSnapshot { presetName: string; slots: FormationSlot[] }

const MAX_SLOTS = 5;
const MAX_ROW = 1;
const MAX_COLUMN = 4;

export const DEFAULT_FORMATION: FormationSnapshot = {
  presetName: 'Cân bằng',
  slots: [
    { id: 'front-1', lane: 'frontline', row: 0, column: 1 },
    { id: 'back-1', lane: 'backline', row: 1, column: 0 },
    { id: 'back-2', lane: 'backline', row: 1, column: 1 },
    { id: 'back-3', lane: 'backline', row: 1, column: 2 },
    { id: 'back-4', lane: 'backline', row: 1, column: 3 },
  ],
};

function fail(message: string): never { throw new EngineError(`Formation không hợp lệ: ${message}`); }

export function validateFormation(input: FormationSnapshot): FormationSnapshot {
  if (!input || typeof input.presetName !== 'string' || input.presetName.trim().length === 0 || input.presetName.length > 24) fail('tên preset không hợp lệ.');
  if (!Array.isArray(input.slots) || input.slots.length !== MAX_SLOTS) fail('cần đúng 5 slot.');
  const ids = new Set<string>(), positions = new Set<string>();
  let frontline = 0, backline = 0;
  const slots = input.slots.map(slot => {
    if (!slot || !/^[a-z][a-z0-9-]{1,20}$/.test(slot.id) || ids.has(slot.id)) fail('slot ID bị trùng hoặc không hợp lệ.');
    if (slot.lane !== 'frontline' && slot.lane !== 'backline') fail('lane không hợp lệ.');
    if (!Number.isInteger(slot.row) || slot.row < 0 || slot.row > MAX_ROW || !Number.isInteger(slot.column) || slot.column < 0 || slot.column > MAX_COLUMN) fail('vị trí slot không hợp lệ.');
    if (slot.row !== (slot.lane === 'frontline' ? 0 : 1)) fail('hàng không khớp lane.');
    const position = `${slot.row}:${slot.column}`;
    if (positions.has(position)) fail('vị trí slot bị trùng.');
    ids.add(slot.id); positions.add(position);
    if (slot.lane === 'frontline') frontline += 1; else backline += 1;
    return { id: slot.id, lane: slot.lane, row: slot.row, column: slot.column };
  });
  if (!frontline || !backline) fail('cần ít nhất một Frontline và một Backline.');
  return { presetName: input.presetName.trim(), slots };
}

export function cloneFormation(input: FormationSnapshot): FormationSnapshot {
  const valid = validateFormation(input);
  return { presetName: valid.presetName, slots: valid.slots.map(slot => ({ ...slot })) };
}

export function positionForLane(lane: Lane): Position { return lane === 'frontline' ? 'defense' : 'attack'; }

const TEMPORARY_SLOT_PREFIX = 'temp:';

export function temporaryFrontlineSlotId(iid: number): string { return `${TEMPORARY_SLOT_PREFIX}${iid}`; }

/** Temporary slots exist only while a minion occupies them. The saved formation has five base slots. */
export function formationForBoard(snapshot: FormationSnapshot, board: Minion[]): FormationSnapshot {
  const formation = cloneFormation(snapshot);
  let column = Math.max(...formation.slots.filter(slot => slot.lane === 'frontline').map(slot => slot.column)) + 1;
  for (const minion of board) {
    if (minion.slotId?.startsWith(TEMPORARY_SLOT_PREFIX)) {
      formation.slots.push({ id: minion.slotId, lane: 'frontline', row: 0, column: column++, temporary: true });
    }
  }
  return formation;
}

export function laneForMinion(snapshot: FormationSnapshot, minion: Minion): Lane {
  if (minion.slotId?.startsWith(TEMPORARY_SLOT_PREFIX)) return 'frontline';
  const slot = minion.slotId && slotFor(snapshot, minion.slotId);
  return slot ? slot.lane : minion.position === 'defense' ? 'frontline' : 'backline';
}

export function visibleFrontline(snapshot: FormationSnapshot, board: Minion[]): Minion[] {
  return board.filter(minion => laneForMinion(snapshot, minion) === 'frontline' && !minion.stealth);
}

export function slotFor(snapshot: FormationSnapshot, slotId: string): FormationSlot | undefined { return snapshot.slots.find(slot => slot.id === slotId); }
export function laneForSlot(snapshot: FormationSnapshot, slotId: string): Lane | null { return slotFor(snapshot, slotId)?.lane ?? null; }

export function slotForBoardIndex(snapshot: FormationSnapshot, index: number): FormationSlot | undefined {
  return snapshot.slots[index];
}

export function nextFreeSlot(snapshot: FormationSnapshot, occupied: Set<string>, lane?: Lane): FormationSlot | undefined {
  return snapshot.slots
    .filter(slot => !occupied.has(slot.id) && (!lane || slot.lane === lane))
    .sort((a, b) => a.row - b.row || a.column - b.column)[0];
}

export function setPositionForLane(minion: Minion, lane: Lane): void { minion.position = positionForLane(lane); }

export function occupiedSlots(board: Minion[]): Set<string> { return new Set(board.flatMap(minion => minion.slotId ? [minion.slotId] : [])); }

export function validateMove(snapshot: FormationSnapshot, board: Minion[], iid: number, targetSlotId: string): FormationSlot {
  const target = slotFor(snapshot, targetSlotId);
  if (!target) fail('slot đích không tồn tại.');
  const minion = board.find(item => item.iid === iid);
  if (!minion) fail('sinh vật không tồn tại.');
  const occupied = occupiedSlots(board);
  if (occupied.has(targetSlotId) && !board.some(item => item.iid === iid && item.slotId === targetSlotId)) fail('slot đích đã có sinh vật.');
  return target;
}

export function validateSwap(snapshot: FormationSnapshot, board: Minion[], firstIid: number, secondIid: number): [Minion, Minion] {
  if (firstIid === secondIid) fail('không thể đổi chỗ cùng một sinh vật.');
  const first = board.find(item => item.iid === firstIid), second = board.find(item => item.iid === secondIid);
  if (!first || !second || !first.slotId || !second.slotId || !slotFor(snapshot, first.slotId) || !slotFor(snapshot, second.slotId)) fail('sinh vật hoặc slot không tồn tại.');
  return [first, second];
}
