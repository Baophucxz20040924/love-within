import type { AviaEffect, AviaEvent, AviaFlight, AviaKind, AviaLegEnd } from './aviaTypes';

/**
 * Turns a stored flight into a timeline the stage can draw at any moment. Pure: times are in seconds at the default
 * speed ("Đi bộ"); the stage advances its own clock by `dt x speed`, so the speed can change mid-flight without
 * touching the timeline. Nothing here decides an outcome: every value comes from the server script.
 *
 * Altitude is 0 at sea level and 1 at the top of the sky band. Numbers and multipliers lift the plane, rockets that
 * hit push it down, as in the original.
 */

export const TAKEOFF = 1.4;
export const FIRST_GAP = 0.6;
export const SPACING = 0.85;
export const DECK_ALT = 0.05;
const TURN = 0.45;
const MIN_ALT = 0.14;
const MAX_ALT = 0.9;

export interface Held { laser: number; nitro: number; magnetLeft: number; magnet: boolean; buoys: number }

export interface TimelineObject {
  id: string;
  leg: number;
  index: number;
  kind: AviaKind;
  value: number;
  effect: AviaEffect;
  /** World time at which the plane reaches it. */
  t: number;
  alt: number;
  /** An object off the path: only collected when `pulled`. */
  near: boolean;
  pulled: boolean;
}

export interface TimelineCue {
  t: number;
  kind: 'event' | 'near' | 'end' | 'touch' | 'bounce' | 'shot' | 'magnetPull';
  leg: number;
  index: number;
  /** Multiplier after the cue, hundredths. */
  m100: number;
  object?: TimelineObject;
  end?: AviaLegEnd;
  held: Held;
}

export interface TimelineEnding {
  leg: number;
  end: AviaLegEnd;
  /** Time the plane meets the island, the water or the deck. */
  touch: number;
  /** World time of the island centre (null: no island in view). */
  islandAt: number | null;
  /** Magnet: the island slides from `islandFrom` to `islandAt` between `pullFrom` and `pullTo`. */
  islandFrom?: number;
  pullFrom?: number;
  pullTo?: number;
}

export interface Window { from: number; to: number }

export interface Timeline {
  duration: number;
  objects: TimelineObject[];
  cues: TimelineCue[];
  endings: TimelineEnding[];
  /** Altitude keyframes, eased between. */
  altitude: { t: number; alt: number }[];
  nitro: Window[];
  magnet: Window[];
  floats: Window[];
  /** World scroll stops after the final touch. */
  stopAt: number;
  final: { end: AviaLegEnd; m100: number; landed: boolean };
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

function lift(event: AviaEvent): number {
  if (event.kind === 'add') return event.value >= 10 ? 0.13 : event.value >= 5 ? 0.09 : 0.06;
  if (event.kind === 'mul') return 0.08 + event.value * 0.015;
  if (event.kind === 'rocket') return event.effect === 'hit' ? -0.16 : 0;
  return 0.02;
}

/** Same booster bookkeeping as the engine, to show what the plane holds after each object. */
function step(held: Held, event: AviaEvent, math: { laserShots: number; nitroEvents: number; magnetEvents: number }): Held {
  const next = { ...held };
  const shielded = next.nitro > 0, pulling = next.magnetLeft > 0;
  if (event.kind === 'rocket' && !shielded && next.laser > 0) next.laser -= 1;
  if (shielded) next.nitro -= 1;
  if (pulling) next.magnetLeft -= 1;
  if (event.kind === 'laser') next.laser += math.laserShots;
  else if (event.kind === 'nitro') next.nitro = math.nitroEvents;
  else if (event.kind === 'magnet') { next.magnet = true; next.magnetLeft = math.magnetEvents; }
  else if (event.kind === 'buoy') next.buoys += 1;
  return next;
}

export function buildTimeline(flight: AviaFlight, math: { laserShots: number; nitroEvents: number; magnetEvents: number }): Timeline {
  const objects: TimelineObject[] = [];
  const cues: TimelineCue[] = [];
  const endings: TimelineEnding[] = [];
  const altitude: { t: number; alt: number }[] = [{ t: 0, alt: DECK_ALT }, { t: TAKEOFF * 0.35, alt: DECK_ALT }, { t: TAKEOFF, alt: 0.4 }];
  const nitro: Window[] = [], magnet: Window[] = [], floats: Window[] = [];
  let held: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };
  let alt = 0.4;
  let m100 = 100;
  let t = TAKEOFF + FIRST_GAP - SPACING;
  let stopAt = 0;

  flight.legs.forEach((leg, legIndex) => {
    leg.events.forEach((event, index) => {
      t += SPACING;
      const before = held;
      const object: TimelineObject = { id: `${legIndex}-${index}`, leg: legIndex, index, kind: event.kind, value: event.value, effect: event.effect, t, alt, near: false, pulled: false };
      objects.push(object);
      if (event.near) {
        const above = (index + legIndex) % 2 === 0;
        const nearAlt = clamp(alt + (above ? 0.19 : -0.17), 0.08, 0.97);
        const near: TimelineObject = { id: `${legIndex}-${index}-near`, leg: legIndex, index, kind: event.near.kind, value: event.near.value, effect: 'collect', t: t + 0.12, alt: nearAlt, near: true, pulled: event.near.pulled };
        objects.push(near);
      }
      held = step(before, event, math);
      if (event.kind === 'rocket' && event.effect === 'shot') cues.push({ t: t - 0.42, kind: 'shot', leg: legIndex, index, m100, object, held });
      // A pulled near object lands a beat after the main one, so the counter shows both steps.
      const pulled = event.near?.pulled ? event.near : null;
      const main = pulled ? (pulled.kind === 'add' ? event.m100 - pulled.value * 100 : event.m100 / pulled.value) : event.m100;
      m100 = Number.isInteger(main) && main >= 1 ? main : event.m100;
      cues.push({ t, kind: 'event', leg: legIndex, index, m100, object, held });
      m100 = event.m100;
      if (pulled) cues.push({ t: t + 0.12, kind: 'near', leg: legIndex, index, m100, held });
      if (event.kind === 'nitro') {
        const last = Math.min(leg.events.length - 1, index + math.nitroEvents);
        nitro.push({ from: t, to: t + (last - index) * SPACING + 0.3 });
      }
      if (event.kind === 'magnet') {
        const last = Math.min(leg.events.length - 1, index + math.magnetEvents);
        magnet.push({ from: t, to: t + (last - index) * SPACING + 0.3 });
      }
      altitude.push({ t, alt });
      alt = clamp(alt + lift(event), MIN_ALT, MAX_ALT);
      altitude.push({ t: t + TURN, alt });
    });

    const last = t;
    const end = leg.end;
    if (end === 'buoy') {
      const touch = last + 1.25;
      altitude.push({ t: last + 0.35, alt }, { t: touch, alt: 0 }, { t: touch + 0.65, alt: 0.42 });
      held = { ...held, buoys: Math.max(0, held.buoys - 1), magnet: false };
      endings.push({ leg: legIndex, end, touch, islandAt: null });
      cues.push({ t: touch, kind: 'bounce', leg: legIndex, index: leg.events.length, m100, end, held });
      alt = 0.42;
      t = touch + 1.3 - SPACING;
      return;
    }
    if (end === 'sea') {
      const touch = last + 1.4;
      altitude.push({ t: last + 0.3, alt }, { t: touch, alt: -0.04 }, { t: touch + 1.1, alt: -0.32 });
      endings.push({ leg: legIndex, end, touch, islandAt: touch + 1.25 });
      cues.push({ t: touch, kind: 'touch', leg: legIndex, index: leg.events.length, m100, end, held: { ...held, magnet: false } });
      stopAt = touch;
      return;
    }
    if (end === 'water') {
      const touch = last + 1.4;
      floats.push({ from: last + 0.3, to: Infinity });
      altitude.push({ t: last + 0.3, alt }, { t: touch, alt: 0.006 }, { t: touch + 2, alt: 0.006 });
      endings.push({ leg: legIndex, end, touch, islandAt: null });
      cues.push({ t: touch, kind: 'touch', leg: legIndex, index: leg.events.length, m100, end, held });
      stopAt = touch;
      return;
    }
    // island, magnet, max: a runway under the plane.
    const touch = last + (end === 'max' ? 1.1 : 1.5);
    const islandAt = touch + 0.3;
    altitude.push({ t: last + 0.35, alt }, { t: touch, alt: DECK_ALT }, { t: touch + 2, alt: DECK_ALT });
    if (end === 'magnet') {
      const pullFrom = touch - 0.95, pullTo = touch - 0.1;
      endings.push({ leg: legIndex, end, touch, islandAt, islandFrom: islandAt + 1.7, pullFrom, pullTo });
      cues.push({ t: pullFrom, kind: 'magnetPull', leg: legIndex, index: leg.events.length, m100, end, held });
    } else endings.push({ leg: legIndex, end, touch, islandAt });
    cues.push({ t: touch, kind: 'touch', leg: legIndex, index: leg.events.length, m100, end, held: { ...held, magnet: false } });
    stopAt = touch;
  });

  const finalEnd = flight.legs[flight.legs.length - 1]?.end ?? 'sea';
  const tail = finalEnd === 'sea' ? 1.5 : 1.3;
  cues.sort((a, b) => a.t - b.t);
  altitude.sort((a, b) => a.t - b.t);
  return { duration: stopAt + tail, objects, cues, endings, altitude, nitro, magnet, floats, stopAt, final: { end: finalEnd, m100: flight.m100, landed: flight.landed } };
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/** Plane altitude at time t. */
export function altitudeAt(timeline: Timeline, t: number): number {
  const frames = timeline.altitude;
  if (t <= frames[0].t) return frames[0].alt;
  for (let i = 1; i < frames.length; i++) {
    const b = frames[i];
    if (t <= b.t) {
      const a = frames[i - 1];
      const span = b.t - a.t;
      return span <= 0 ? b.alt : a.alt + (b.alt - a.alt) * smooth((t - a.t) / span);
    }
  }
  return frames[frames.length - 1].alt;
}

/** World scroll position: the clock until the final touch, then an easing roll to a stop. */
export function scrollAt(timeline: Timeline, t: number): number {
  if (t <= timeline.stopAt) return t;
  const end = timeline.final.end;
  const roll = end === 'sea' ? 0.25 : end === 'water' ? 0.6 : 0.45;
  const x = Math.min(1, (t - timeline.stopAt) / 1.1);
  return timeline.stopAt + roll * (1 - (1 - x) * (1 - x));
}

export const inWindow = (windows: Window[], t: number) => windows.some(w => t >= w.from && t <= w.to);

/** Multiplier on screen at time t (the last cue passed). */
export function counterAt(timeline: Timeline, t: number): number {
  let value = 100;
  for (const cue of timeline.cues) {
    if (cue.t > t) break;
    if (cue.kind === 'event' || cue.kind === 'near') value = cue.m100;
  }
  return value;
}
