import { Fragment, useEffect, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { CardDef, Side } from './types';
import './duel-effects.css';

export type DuelEffectAnchor = `m:${number}` | `h:${Side}` | `slot:${Side}:${string}`;
export interface DuelEffectCue {
  id: number;
  card: Pick<CardDef, 'id' | 'name' | 'art' | 'rarity' | 'theme' | 'type'>;
  kind: 'attack' | 'ability' | 'summon' | 'trap';
  source?: DuelEffectAnchor;
  sourceSide?: Side;
  targets: readonly DuelEffectAnchor[];
}

export const DUEL_EFFECT_MS = { ordinary: 480, legendary: 910 } as const;
export function duelEffectDuration(cue: Pick<DuelEffectCue, 'card' | 'kind'>) {
  return cue.kind === 'summon' || cue.kind === 'trap' ? 1_400 : DUEL_EFFECT_MS[duelEffectTier(cue.card)];
}
export function duelEffectTier(card: Pick<CardDef, 'rarity' | 'type'>) {
  return card.rarity === 'legendary' && card.type !== 'trap' ? 'legendary' : 'ordinary';
}

const LEGENDARY_SIGNATURE: Record<string, string> = {
  c046: 'night-sail',
  c047: 'heartbeat',
  c048: 'hearth',
  c106: 'ghost-ship',
  c107: 'shadow',
  c108: 'lotus',
  c109: 'dragon',
  c110: 'moon',
};

interface Point {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface EffectGeometry {
  frame: { left: number; top: number; width: number; height: number };
  source: Point | undefined;
  targets: { anchor: DuelEffectAnchor; point: Point }[];
}

function pointStyle(point: Point) {
  return {
    '--fx-x': `${point.x}px`,
    '--fx-y': `${point.y}px`,
    '--fx-width': `${point.width}px`,
    '--fx-height': `${point.height}px`,
  } as CSSProperties;
}

/** Positions the effect without changing board layout or interfering with taps. */
export function DuelEffects({ cue, arenaRef }: { cue: DuelEffectCue | null; arenaRef: RefObject<HTMLElement> }) {
  return cue ? <DuelEffect key={cue.id} cue={cue} arenaRef={arenaRef} /> : null;
}

function DuelEffect({ cue, arenaRef }: { cue: DuelEffectCue; arenaRef: RefObject<HTMLElement> }) {
  const [geometry, setGeometry] = useState<EffectGeometry | null>(null);
  const [expired, setExpired] = useState(false);
  const tier = duelEffectTier(cue.card);
  const legendary = tier === 'legendary';
  const fullscreen = cue.kind === 'summon' || cue.kind === 'trap';
  const duration = duelEffectDuration(cue);
  const source = cue.source;
  const sourceHero: DuelEffectAnchor | undefined = cue.sourceSide ? `h:${cue.sourceSide}` : undefined;
  const targets = cue.targets;
  useEffect(() => {
    const timeout = window.setTimeout(() => setExpired(true), duration);
    return () => window.clearTimeout(timeout);
  }, [duration]);
  useLayoutEffect(() => {
    const arena = arenaRef.current;
    if (!arena || expired || fullscreen) return;
    const requested = new Set([source, sourceHero, ...targets]);
    const header = arena.querySelector('.battle__top');
    const dock = arena.querySelector('.battle__dock');
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(remeasure);
    const measure = () => {
      const bounds = arena.getBoundingClientRect();
      const left = Math.max(0, bounds.left);
      const top = Math.max(0, bounds.top, header?.getBoundingClientRect().bottom ?? bounds.top);
      const right = Math.min(document.documentElement.clientWidth, bounds.right);
      const bottom = Math.min(window.innerHeight, bounds.bottom, dock?.getBoundingClientRect().top ?? bounds.bottom);
      if (right <= left || bottom <= top) { setGeometry(null); return; }

      const anchors = new Map<DuelEffectAnchor, HTMLElement>();
      for (const element of arena.querySelectorAll<HTMLElement>('[data-duel-fx-anchor], [data-duel-fx-slot]')) {
        for (const value of [element.dataset.duelFxAnchor, element.dataset.duelFxSlot]) {
          const anchor = value as DuelEffectAnchor | undefined;
          if (anchor && requested.has(anchor)) anchors.set(anchor, element);
        }
      }

      function pointFor(anchor: DuelEffectAnchor | undefined): Point | undefined {
        const element = anchor ? anchors.get(anchor) : undefined;
        if (!element?.isConnected) return undefined;
        const rect = element.getBoundingClientRect();
        const lane = element.closest('.battle-lane')?.getBoundingClientRect();
        const visibleLeft = Math.max(rect.left, left, lane?.left ?? left);
        const visibleRight = Math.min(rect.right, right, lane?.right ?? right);
        const visibleTop = Math.max(rect.top, top);
        const visibleBottom = Math.min(rect.bottom, bottom);
        if (visibleRight <= visibleLeft || visibleBottom <= visibleTop) return undefined;
        return {
          x: (visibleLeft + visibleRight) / 2 - left,
          y: (visibleTop + visibleBottom) / 2 - top,
          width: visibleRight - visibleLeft,
          height: visibleBottom - visibleTop,
        };
      }

      const visibleTargets = [...new Set(targets)].flatMap(anchor => {
        const point = pointFor(anchor);
        return point ? [{ anchor, point }] : [];
      });
      setGeometry({
        frame: { left, top, width: right - left, height: bottom - top },
        source: pointFor(source) ?? pointFor(sourceHero),
        targets: visibleTargets,
      });
    };

    let frame = 0;
    function remeasure() {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    }
    measure();
    observer?.observe(arena);
    for (const element of [header, dock, arena.querySelector('.battle__mid')]) {
      if (element) observer?.observe(element);
    }
    window.addEventListener('resize', remeasure);
    window.addEventListener('scroll', remeasure, true);
    return () => {
      window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', remeasure);
      window.removeEventListener('scroll', remeasure, true);
    };
  }, [arenaRef, expired, fullscreen, source, sourceHero, targets]);

  const origin = geometry?.source;
  const focus = origin ?? geometry?.targets[0]?.point;
  if (expired) return null;
  const style = { '--fx-duration': `${duration}ms`, '--fx-icon': `url(/card-art/${encodeURIComponent(cue.card.art)}.svg)` } as CSSProperties;
  if (fullscreen) return createPortal(<div
    className="duel-fx duel-fx--reveal"
    aria-hidden="true"
    data-fx-tier="legendary"
    data-fx-kind={cue.kind}
    data-fx-fullscreen="true"
    data-fx-signature={LEGENDARY_SIGNATURE[cue.card.id] ?? cue.card.theme}
    style={style}
  >
    <div className="duel-fx__seal"><i className="duel-fx__emblem" /></div>
    <div className="duel-fx__caption"><span>{cue.kind === 'summon' ? 'Triệu hồi huyền thoại' : 'Kích hoạt bẫy huyền thoại'}</span><strong>{cue.card.name}</strong></div>
  </div>, document.body);
  if (!geometry || !focus) return null;
  return <div
    className="duel-fx"
    aria-hidden="true"
    data-fx-tier={tier}
    data-fx-kind={cue.kind}
    data-fx-card={cue.card.type === 'trap' ? undefined : cue.card.id}
    data-fx-signature={legendary ? LEGENDARY_SIGNATURE[cue.card.id] ?? cue.card.theme : undefined}
    style={{ ...geometry.frame, ...style }}
  >
    {origin && <i className="duel-fx__source" style={pointStyle(origin)} />}
    {geometry.targets.map(({ anchor, point }) => {
      const dx = origin ? point.x - origin.x : 0;
      const dy = origin ? point.y - origin.y : 0;
      const length = Math.hypot(dx, dy);
      return <Fragment key={anchor}>
        {origin && length > 14 && <i className="duel-fx__trail" style={{
          ...pointStyle(origin),
          '--fx-distance': `${length}px`,
          '--fx-angle': `${Math.atan2(dy, dx)}rad`,
        } as CSSProperties} />}
        <i className="duel-fx__target" data-fx-anchor={anchor} style={pointStyle(point)}>
          {legendary && cue.kind === 'attack' && <i className="duel-fx__slash" />}
        </i>
      </Fragment>;
    })}
    {legendary && <div
      className="duel-fx__crest"
      data-placement={focus.y - focus.height / 2 < 50 ? 'below' : 'above'}
      style={pointStyle(focus)}
    >
      <i className="duel-fx__glyph" />
      <strong>{cue.card.name}</strong>
    </div>}
  </div>;
}
