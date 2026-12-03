import type { DuelEffectAnchor, DuelEffectCue } from './DuelEffects';
import type { CardDef, LogEvent, MatchView } from './types';

type Source = NonNullable<LogEvent['source']>;
type Cue = Omit<DuelEffectCue, 'id'>;
export interface DuelBeat { events: LogEvent[]; source?: Source; reveal?: Cue }

function publicReveal(event: LogEvent, defs: Map<string, CardDef>): Cue | undefined {
  if (!event.side || !event.cardId || (event.t !== 'summon' && event.t !== 'trap')) return;
  const card = defs.get(event.cardId);
  if (!card || card.rarity !== 'legendary') return;
  if (event.t === 'summon' && card.type === 'minion' && event.iids?.[0] !== undefined) {
    return { kind: 'summon', card, sourceSide: event.side, targets: [] };
  }
  if (event.t === 'trap' && card.type === 'trap') {
    return { kind: 'trap', card, sourceSide: event.side, targets: [] };
  }
}

function eventSource(event: LogEvent): Source | undefined {
  if (event.t === 'set') return undefined;
  if (event.source) return event.source;
  // Old replays have the public card on the play/summon marker only.
  if ((event.t === 'play' || event.t === 'summon') && event.side && event.cardId && event.iids?.[0] !== undefined) {
    return { side: event.side, cardId: event.cardId, iid: event.iids[0], via: 'play' };
  }
}

/** One animation per cast or strike, even if a spell emits a damage record for every point or target. */
export function duelBeats(events: LogEvent[], defs: Map<string, CardDef>): DuelBeat[] {
  const beats: DuelBeat[] = [];
  for (const event of events) {
    const source = eventSource(event);
    const last = beats[beats.length - 1];
    const previous = last?.source;
    const reveal = publicReveal(event, defs);
    if (reveal) {
      const play = last?.events[0];
      if (last && last.events.length === 1 && play?.t === 'play' && play.side === event.side &&
          play.cardId === event.cardId && play.iids?.[0] === event.iids?.[0] && reveal.kind === 'summon') {
        last.events.push(event);
        last.reveal = reveal;
      } else beats.push({ events: [event], source, reveal });
    } else if (last && !last.reveal && previous && source && source.iid === previous.iid && source.cardId === previous.cardId && source.side === previous.side &&
        (source.via === previous.via || (previous.via === 'play' && source.via === 'enter')) &&
        event.t !== 'attack' && event.t !== 'play' && event.t !== 'trap') {
      last.events.push(event);
    } else if (!source && !previous && last?.events[0]?.t === 'attack' && last.events.length === 1 &&
        (event.t === 'damage' || (event.t === 'shield' && event.shield === false)) &&
        (event.hero ? last.events[0].hero === event.hero : event.iids?.[0] !== undefined && last.events[0].iids?.[1] === event.iids[0])) {
      // Older logs identify the attacker on the declaration and its victim on the following hit.
      last.events.push(event);
    } else beats.push({ events: [event], source });
  }
  return beats;
}

export function duelCue(beat: DuelBeat, board: MatchView, defs: Map<string, CardDef>): Omit<DuelEffectCue, 'id'> | null {
  if (beat.reveal) return beat.reveal;
  const first = beat.events[0]!;
  const attacker = first.t === 'attack' && first.side ? board[first.side].board.find(m => m.iid === first.iids?.[0]) : undefined;
  const side = beat.source?.side ?? first.side;
  const cardId = beat.source?.cardId ?? attacker?.cardId ?? (first.t === 'trap' ? first.cardId : undefined);
  const card = cardId && defs.get(cardId);
  if (!card || !side || first.t === 'set' || first.t === 'cancel') return null;
  // A public ordinary summon gets a localized cue at its slot. Legendary
  // summons continue through the reveal path above.
  const publicSummon = beat.events.find(event => event.t === 'summon' && event.side === side && event.cardId === card.id);
  if (publicSummon && card.type === 'minion' && card.rarity !== 'legendary') {
    const iid = publicSummon.iids?.[0];
    const anchor: DuelEffectAnchor = publicSummon.slotId
      ? `slot:${side}:${publicSummon.slotId}`
      : iid !== undefined ? `m:${iid}` : `h:${side}`;
    return { card, kind: 'ability', source: anchor, sourceSide: side, targets: [anchor] };
  }
  const via = beat.source?.via;
  const strike = first.t === 'attack' || via === 'attack' || via === 'counter';
  const sourceIid = beat.source?.iid ?? attacker?.iid;
  const summon = beat.events.find(e => e.t === 'summon' && e.side === side && e.cardId === card.id && e.iids?.[0] === sourceIid);
  const onBoard = board[side].board.some(m => m.iid === sourceIid && m.cardId === card.id);
  const hit = strike && beat.events.find(e => e.t === 'damage' || (e.t === 'shield' && e.shield === false));
  // A trap can interrupt the declaration. Only the resolved hit (including a shield block) makes contact.
  if (strike && (!onBoard || !hit)) return null;
  if (card.rarity === 'legendary') {
    // Use the public instance or its accepted summon/cast, never the contents of either hand.
    if (card.type === 'minion' && !onBoard && !summon) return null;
    if (card.type === 'spell' && !beat.events.some(e => sourceIid !== undefined && e.t === 'play' && e.side === side &&
        e.cardId === card.id && e.iids?.[0] === sourceIid)) return null;
  }
  let source: DuelEffectAnchor = `h:${side}`;
  if (card.type === 'minion' && sourceIid !== undefined) {
    if (onBoard) source = `m:${sourceIid}`;
    else if (summon?.slotId) source = `slot:${side}:${summon.slotId}`;
  }
  const targets = new Set<DuelEffectAnchor>();
  for (const event of hit ? [hit] : beat.events) {
    // Draw/discard iids belong to the hand. A transform replaces the old minion in the same slot.
    if (event.t === 'transform' && event.slotId && event.side) targets.add(`slot:${event.side}:${event.slotId}`);
    else if (event.target?.kind === 'minion') targets.add(`m:${event.target.iid}`);
    else if (event.target?.kind === 'hero') targets.add(`h:${event.target.side}`);
    else if (event.hero) targets.add(`h:${event.hero}`);
    else if (hit && event.iids?.[0] !== undefined) targets.add(`m:${event.iids[0]}`);
    else if (event.t === 'summon' && event.iids?.[0] !== undefined && event.iids[0] !== sourceIid) targets.add(`m:${event.iids[0]}`);
  }
  if (!targets.size) targets.add(source);
  return { card, kind: strike ? 'attack' : 'ability', source, sourceSide: side, targets: [...targets] };
}
