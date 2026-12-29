import type { AviaEffect, AviaEvent, AviaFlight, AviaKind, AviaLegEnd } from './aviaTypes';

/**
 * Turns a stored flight into a timeline the stage can draw at any moment. Pure: times are in seconds at the default
 * speed ("Đi bộ"); the stage advances its own clock by `dt x speed`, so the speed can change mid-flight without
 * touching the timeline. Nothing here decides an outcome: every value comes from the server script.
 *
 * Altitude (0 at sea level, 1 at the top of the flight band) is simulated like a glider, as in the original: with
 * nothing to pick up the plane loses height slowly; a number or a multiplier gives it an upward kick; a rocket that
 * hits throws it into a sharp dive. The vertical speed always eases back to the gentle glide. A soft ceiling and a
 * soft floor keep the plane inside the band, and every leg ends with an approach curve onto the runway, the water
 * or into the sea. The result is sampled every 1/60 s.
 */

export const SAMPLE_DT = 1 / 60;
export const TAKEOFF = 1.7;
export const FIRST_GAP = 0.8;
/** Average gap between objects; the actual gaps vary (0.75–1.35 s) so the glide between them shows. */
export const SPACING = 0.95;
export const DECK_ALT = 0.05;
export const CRUISE_ALT = 0.84;
export const CEILING = 0.94;
export const FLOOR = 0.22;
/** Steady descent when nothing happens, altitude per second (slower close to the floor). */
export const GLIDE = 0.045;
/** Pickups ease up over ~0.4 s; a rocket hit is a sharp dive (~0.16 s). */
const LIFT_TAU = 0.42;
const DIVE_TAU = 0.16;
const BOUNCE_LIFT = 0.58;

/** Gap before object `index` of leg `leg`: deterministic, 0.75–1.35 s. */
export function gapOf(leg: number, index: number): number {
  return 0.75 + ((index * 29 + leg * 13 + 3) % 7) * 0.1;
}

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
  /** Altitude where it waits (for path objects, exactly the plane's altitude at `t`). */
  alt: number;
  /** An object off the path: only collected when `pulled`. */
  near: boolean;
  pulled: boolean;
  /** Rockets fly in from this altitude offset. */
  approach: number;
}

export interface TimelineCue {
  t: number;
  kind: 'event' | 'near' | 'touch' | 'bounce' | 'shot' | 'magnetPull';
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
  /** Time the plane meets the island, the water or the sea. */
  touch: number;
  /** Start of the approach curve. */
  approach: number;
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
  /** Plane altitude every SAMPLE_DT seconds from t = 0. */
  samples: Float32Array;
  nitro: Window[];
  magnet: Window[];
  floats: Window[];
  /** Times a rocket hit: the plane trails black smoke for a moment after each. */
  hits: number[];
  /** World scroll stops after the final touch. */
  stopAt: number;
  final: { end: AviaLegEnd; m100: number; landed: boolean };
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/**
 * Vertical reaction to an object, as a fraction of the room it acts on: pickups lift the plane by a share of the
 * height left above it, a rocket that hits drops it by a share of its height above the floor. Proportional moves
 * keep the plane inside the band without flat clamping, and settle it in the upper half on an average flight.
 */
export function kickOf(event: Pick<AviaEvent, 'kind' | 'value' | 'effect'>): number {
  if (event.kind === 'add') return event.value >= 10 ? 0.38 : event.value >= 5 ? 0.3 : event.value >= 2 ? 0.24 : 0.2;
  if (event.kind === 'mul') return 0.3 + (event.value - 2) * 0.05;
  if (event.kind === 'rocket') return event.effect === 'hit' ? -0.34 : 0;
  return 0.12;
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

/** The glider: steady descent plus eased impulses (pickups up, rocket dives down), sampled at SAMPLE_DT. */
class Flight {
  readonly samples: number[] = [];
  alt = DECK_ALT;
  private impulses: { d: number; tau: number; age: number }[] = [];

  get time(): number { return this.samples.length * SAMPLE_DT; }

  /** Vertical speed over the last sample. */
  get speed(): number {
    const n = this.samples.length;
    return n >= 2 ? (this.samples[n - 1] - this.samples[n - 2]) / SAMPLE_DT : 0;
  }

  /** Free flight until `t`. */
  glideTo(t: number): void {
    while (this.time < t) {
      let next = this.alt - GLIDE * clamp((this.alt - FLOOR) / 0.22, 0.1, 1) * SAMPLE_DT;
      for (const impulse of this.impulses) {
        const before = 1 - Math.exp(-impulse.age / impulse.tau);
        impulse.age += SAMPLE_DT;
        next += impulse.d * (1 - Math.exp(-impulse.age / impulse.tau) - before);
      }
      this.impulses = this.impulses.filter(impulse => impulse.age < impulse.tau * 7);
      // Never pushed below the floor by the glide or a dive; a bounce from the water may climb from under it.
      if (next < this.alt) next = Math.max(next, Math.min(this.alt, FLOOR - 0.03));
      this.alt = Math.min(CEILING, next);
      this.samples.push(this.alt);
    }
  }

  /** `share` > 0 lifts by that share of the room above; < 0 dives by that share of the height above the floor. */
  kick(share: number): void {
    if (share >= 0) this.impulses.push({ d: share * Math.max(0, CEILING - this.alt), tau: LIFT_TAU, age: 0 });
    else this.impulses.push({ d: share * Math.max(0, this.alt - FLOOR + 0.05), tau: DIVE_TAU, age: 0 });
  }

  /** A Hermite curve from the current state to (`t`, `alt`) arriving with vertical speed `endSpeed`. */
  curveTo(t: number, alt: number, endSpeed: number): void {
    const t0 = this.time, a0 = this.alt, v0 = clamp(this.speed, -0.8, 0.8), span = Math.max(SAMPLE_DT, t - t0);
    this.impulses = [];
    while (this.time < t) {
      const s = clamp((this.time + SAMPLE_DT - t0) / span, 0, 1);
      const s2 = s * s, s3 = s2 * s;
      this.alt = clamp((2 * s3 - 3 * s2 + 1) * a0 + (s3 - 2 * s2 + s) * span * v0 + (-2 * s3 + 3 * s2) * alt + (s3 - s2) * span * endSpeed, -0.4, CEILING);
      this.samples.push(this.alt);
    }
    this.alt = alt;
  }

  holdTo(t: number, alt: number): void {
    this.impulses = [];
    while (this.time < t) this.samples.push(alt);
    this.alt = alt;
  }
}

export function buildTimeline(flight: AviaFlight, math: { laserShots: number; nitroEvents: number; magnetEvents: number }): Timeline {
  const objects: TimelineObject[] = [];
  const cues: TimelineCue[] = [];
  const endings: TimelineEnding[] = [];
  const nitro: Window[] = [], magnet: Window[] = [], floats: Window[] = [];
  const hits: number[] = [];
  const plane = new Flight();
  let held: Held = { laser: 0, nitro: 0, magnetLeft: 0, magnet: false, buoys: 0 };
  let m100 = 100;
  let stopAt = 0;

  // Roll on the deck, lift off, climb to cruise.
  plane.holdTo(0.5, DECK_ALT);
  plane.curveTo(TAKEOFF, CRUISE_ALT, 0.02);
  let legStart = TAKEOFF + FIRST_GAP;
  let t = legStart;

  flight.legs.forEach((leg, legIndex) => {
    // Object times first: uneven gaps, so the plane visibly glides between pickups.
    const times: number[] = [];
    leg.events.forEach((_, index) => times.push(index === 0 ? legStart : times[index - 1] + gapOf(legIndex, index)));
    const windowEnd = (index: number, count: number) => times[Math.min(times.length - 1, index + count)] + 0.3;
    leg.events.forEach((event, index) => {
      t = times[index];
      plane.glideTo(t);
      const object: TimelineObject = { id: `${legIndex}-${index}`, leg: legIndex, index, kind: event.kind, value: event.value, effect: event.effect, t, alt: 0, near: false, pulled: false, approach: ((index * 37 + legIndex * 11) % 5 - 2) * 0.05 };
      objects.push(object);
      if (event.near) {
        objects.push({ id: `${legIndex}-${index}-near`, leg: legIndex, index, kind: event.near.kind, value: event.near.value, effect: 'collect', t: t + 0.12, alt: (index + legIndex) % 2 === 0 ? 0.19 : -0.17, near: true, pulled: event.near.pulled, approach: 0 });
      }
      held = step(held, event, math);
      if (event.kind === 'rocket' && event.effect === 'shot') cues.push({ t: t - 0.42, kind: 'shot', leg: legIndex, index, m100, object, held });
      if (event.kind === 'rocket' && event.effect === 'hit') hits.push(t);
      // A pulled near object lands a beat after the main one, so the counter shows both steps.
      const pulled = event.near?.pulled ? event.near : null;
      const main = pulled ? (pulled.kind === 'add' ? event.m100 - pulled.value * 100 : event.m100 / pulled.value) : event.m100;
      cues.push({ t, kind: 'event', leg: legIndex, index, m100: Number.isInteger(main) && main >= 1 ? main : event.m100, object, held });
      m100 = event.m100;
      if (pulled) cues.push({ t: t + 0.12, kind: 'near', leg: legIndex, index, m100, held });
      if (event.kind === 'nitro') nitro.push({ from: t, to: windowEnd(index, math.nitroEvents) });
      if (event.kind === 'magnet') magnet.push({ from: t, to: windowEnd(index, math.magnetEvents) });
      const kick = kickOf(event);
      if (kick !== 0) plane.kick(kick);
      if (pulled) plane.kick(kickOf({ kind: pulled.kind, value: pulled.value, effect: 'collect' }) * 0.6);
    });

    // Glide a moment, then the approach: longer from higher up, so the descent stays a glide.
    const last = t;
    plane.glideTo(last + 0.35);
    const end = leg.end;
    const from = plane.time;
    const target = end === 'sea' ? -0.03 : end === 'buoy' ? 0 : end === 'water' ? 0.008 : DECK_ALT;
    const touch = from + clamp(1 + (plane.alt - target) * 2.2, 1.1, 2.9);
    const endSpeed = end === 'sea' ? -0.45 : end === 'buoy' ? -0.3 : end === 'water' ? -0.03 : -0.05;
    plane.curveTo(touch, target, endSpeed);

    if (end === 'buoy') {
      held = { ...held, buoys: Math.max(0, held.buoys - 1), magnet: false };
      endings.push({ leg: legIndex, end, touch, approach: from, islandAt: null });
      cues.push({ t: touch, kind: 'bounce', leg: legIndex, index: leg.events.length, m100, end, held });
      plane.holdTo(touch + SAMPLE_DT, 0.02);
      plane.kick(BOUNCE_LIFT);
      legStart = touch + 1.4;
      return;
    }
    stopAt = touch;
    if (end === 'sea') {
      endings.push({ leg: legIndex, end, touch, approach: from, islandAt: touch + 1.35 });
      cues.push({ t: touch, kind: 'touch', leg: legIndex, index: leg.events.length, m100, end, held: { ...held, magnet: false } });
      plane.curveTo(touch + 1.2, -0.34, 0);
      return;
    }
    if (end === 'water') {
      floats.push({ from: from - 0.2, to: Infinity });
      endings.push({ leg: legIndex, end, touch, approach: from, islandAt: null });
      cues.push({ t: touch, kind: 'touch', leg: legIndex, index: leg.events.length, m100, end, held });
      plane.holdTo(touch + 2, 0.008);
      return;
    }
    // island, magnet, max: a runway under the plane.
    const islandAt = touch + 0.3;
    if (end === 'magnet') {
      const pullFrom = touch - 0.95, pullTo = touch - 0.1;
      endings.push({ leg: legIndex, end, touch, approach: from, islandAt, islandFrom: islandAt + 1.7, pullFrom, pullTo });
      cues.push({ t: pullFrom, kind: 'magnetPull', leg: legIndex, index: leg.events.length, m100, end, held });
    } else endings.push({ leg: legIndex, end, touch, approach: from, islandAt });
    cues.push({ t: touch, kind: 'touch', leg: legIndex, index: leg.events.length, m100, end, held: { ...held, magnet: false } });
    plane.holdTo(touch + 2, DECK_ALT);
  });

  const samples = Float32Array.from(plane.samples);
  const timeline: Timeline = {
    duration: 0, objects, cues: cues.sort((a, b) => a.t - b.t), endings, samples, nitro, magnet, floats, hits, stopAt,
    final: { end: flight.legs[flight.legs.length - 1]?.end ?? 'sea', m100: flight.m100, landed: flight.landed },
  };
  // Path objects wait exactly where the plane will pass; near objects sit above or below that.
  for (const object of objects) {
    const path = altitudeAt(timeline, object.near ? object.t - 0.12 : object.t);
    object.alt = object.near ? clamp(path + object.alt, 0.1, 0.98) : path;
  }
  timeline.duration = stopAt + (timeline.final.end === 'sea' ? 1.6 : 1.4);
  return timeline;
}

/** Plane altitude at time t. */
export function altitudeAt(timeline: Pick<Timeline, 'samples'>, t: number): number {
  const samples = timeline.samples;
  if (!samples.length) return DECK_ALT;
  const x = t / SAMPLE_DT;
  if (x <= 0) return samples[0];
  const i = Math.floor(x);
  if (i >= samples.length - 1) return samples[samples.length - 1];
  return samples[i] + (samples[i + 1] - samples[i]) * (x - i);
}

/** Vertical speed (altitude per second) at time t, for the plane's pitch. */
export function climbAt(timeline: Pick<Timeline, 'samples'>, t: number): number {
  return (altitudeAt(timeline, t + 0.05) - altitudeAt(timeline, t - 0.05)) / 0.1;
}

/** World scroll position: the clock until the final touch, then an easing roll to a stop. */
export function scrollAt(timeline: Pick<Timeline, 'stopAt' | 'final'>, t: number): number {
  if (t <= timeline.stopAt) return t;
  const end = timeline.final.end;
  const roll = end === 'sea' ? 0.25 : end === 'water' ? 0.6 : 0.45;
  const x = Math.min(1, (t - timeline.stopAt) / 1.1);
  return timeline.stopAt + roll * (1 - (1 - x) * (1 - x));
}

export const inWindow = (windows: Window[], t: number) => windows.some(w => t >= w.from && t <= w.to);

/** Multiplier on screen at time t (the last cue passed). */
export function counterAt(timeline: Pick<Timeline, 'cues'>, t: number): number {
  let value = 100;
  for (const cue of timeline.cues) {
    if (cue.t > t) break;
    if (cue.kind === 'event' || cue.kind === 'near') value = cue.m100;
  }
  return value;
}
