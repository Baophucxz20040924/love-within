import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CardFace } from './CardFace';
import { RARITY_LABEL, RARITY_ORDER } from './presentation';
import type { CardDef, PackCard, PackDef, Rarity } from './types';

interface Props {
  pack: PackDef | null;
  cards: PackCard[] | null;
  byId: Map<string, CardDef>;
  /** Number of packs represented by this reveal. */
  count: number;
  /** Unopened packs of this kind still in the inventory after this reveal. */
  remaining: number;
  busy: boolean;
  onOpenNext: () => void;
  onClose: () => void;
}
const RANK: Record<Rarity, number> = { common: 0, rare: 1, epic: 2, legendary: 3 };
/** A tap that lands on "Đóng" this soon after "Lấy hết" is the second half of a double tap, not a close. */
const CLOSE_GUARD_MS = 500;

/**
 * Pack reveal: the cards sit in one stack, top card face-up. Each tap slides the top card into the "collected" row and
 * the next card surfaces. The header button reads "Lấy hết" while cards remain and turns into "Đóng" once all are taken,
 * so a 10-pack batch never needs a scroll to the bottom. "Mở pack tiếp" stays pinned to the bottom of the sheet.
 */
export function PackReveal({ pack, cards, byId, count, remaining, busy, onOpenNext, onClose }: Props) {
  const [taken, setTaken] = useState(0);
  const [flying, setFlying] = useState(false);
  const stackRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const revealedAt = useRef(0);
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const total = cards?.length ?? 0;
  const done = cards !== null && taken >= total;
  const batch = total > 5;
  useEffect(() => { setTaken(0); setFlying(false); revealedAt.current = 0; if (cards) { panelRef.current?.scrollTo({ top: 0 }); stackRef.current?.focus(); } }, [cards]);
  function takeAll() {
    revealedAt.current = Date.now();
    setTaken(total);
    panelRef.current?.scrollTo({ top: 0 });
  }
  function close() {
    if (Date.now() - revealedAt.current < CLOSE_GUARD_MS) return;
    onClose();
  }
  const next = useCallback(() => {
    if (!cards || flying || taken >= total) return;
    if (reduced) { setTaken(n => n + 1); return; }
    setFlying(true);
    setTimeout(() => { setTaken(n => n + 1); setFlying(false); }, 380);
  }, [cards, flying, taken, total, reduced]);
  useEffect(() => {
    if (!cards) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cards, next, done, onClose]);
  const best = useMemo(() => (cards ?? []).reduce<PackCard | null>((top, c) => (!top || RANK[c.rarity] > RANK[top.rarity] ? c : top), null), [cards]);
  // Once everything is out, the best pulls lead the list: rarest first, new cards before duplicates.
  const sorted = useMemo(() => [...(cards ?? [])].sort((a, b) => RANK[b.rarity] - RANK[a.rarity] || Number(a.wasDuplicate) - Number(b.wasDuplicate)), [cards]);
  if (!pack || !cards) return null;
  const current = cards[taken];
  const currentDef = current ? byId.get(current.cardId) : undefined;
  const wrapper = { '--pack-a': pack.colors[0], '--pack-b': pack.colors[1] } as React.CSSProperties;
  const collected = done ? sorted : cards.slice(0, taken);
  const rarityCounts = [...RARITY_ORDER].reverse().map(r => [r, cards.filter(c => c.rarity === r).length] as const).filter(([, n]) => n > 0);
  return (
    <div className="cards-overlay pack-open" role="dialog" aria-modal="true" aria-label={`Mở ${pack.name}`} style={wrapper}>
      <div ref={panelRef} className="cards-overlay__panel pack-open__panel">
        <header className="cards-overlay__head">
          <div>
            <p className="cards-eyebrow">{pack.name}</p>
            <h2>{done ? `Đã mở ${count} pack · ${total} lá` : `Lá ${Math.min(taken + 1, total)}/${total}`}</h2>
          </div>
          {done
            ? <button type="button" className="btn btn-outline btn-sm pack-open__head-action" onClick={close}>Đóng</button>
            : <button type="button" className="btn btn-primary btn-sm pack-open__head-action" onClick={takeAll}>Lấy hết</button>}
        </header>

        {!done ? (
          <button ref={stackRef} type="button" className={`pack-stack${flying ? ' is-flying' : ''}`} onClick={next} aria-live="polite"
            aria-label={currentDef ? `${currentDef.name}, ${RARITY_LABEL[current!.rarity]}${current!.wasDuplicate ? ', lá trùng' : ', lá mới'}. Chạm để lấy lá này và xem lá tiếp theo.` : 'Chạm để lật'}>
            {/* Cards below the top one show as a fanned stack of wrappers, so the remaining count is visible at a glance. */}
            {cards.slice(taken + 1, taken + 5).map((_, i) => (
              <span key={i} className="pack-stack__back" style={{ '--i': i + 1 } as React.CSSProperties} aria-hidden="true" />
            ))}
            {currentDef && (
              <span className={`pack-stack__top pack-stack__top--${current!.rarity}`}>
                <CardFace def={currentDef} size="lg" />
                <span className={`pack-reveal__tag pack-reveal__tag--${current!.rarity}`}>
                  {RARITY_LABEL[current!.rarity]} · {current!.wasDuplicate ? `Lá trùng → ×${current!.copies}` : 'Lá mới!'}
                </span>
              </span>
            )}
            <span className="pack-stack__hint">{taken + 1 < total ? 'Chạm để lấy và xem lá tiếp theo' : 'Chạm để lấy lá cuối'}</span>
          </button>
        ) : (
          <div className="pack-open__summary" role="status">
            <span className="pack-open__summary-art" aria-hidden="true">{best?.rarity === 'legendary' ? '🌟' : best?.rarity === 'epic' ? '💎' : '✨'}</span>
            <strong>{best ? `Lá tốt nhất: ${byId.get(best.cardId)?.name ?? ''} (${RARITY_LABEL[best.rarity]})` : ''}</strong>
            {batch && <span className="pack-open__rarities">{rarityCounts.map(([r, n]) => <span key={r} className={`chip cards-rarity cards-rarity--${r}`}>{n} {RARITY_LABEL[r]}</span>)}</span>}
            <span className="text-sm text-muted">{cards.filter(c => !c.wasDuplicate).length} lá mới · {cards.filter(c => c.wasDuplicate).length} bản sao thêm vào kho</span>
          </div>
        )}

        <ul className={`pack-open__row${batch ? ' pack-open__row--batch' : ''}`} aria-label={done ? 'Lá vừa mở, hiếm nhất trước' : 'Lá đã lấy'}>
          {collected.map((c, i) => {
            const def = byId.get(c.cardId);
            return def ? <li key={i} className={`pack-open__got pack-open__got--${c.rarity}`}><CardFace def={def} size="sm" /><span className="pack-open__card-name">{def.name}</span><span>{RARITY_LABEL[c.rarity]} · {c.wasDuplicate ? `Trùng ×${c.copies}` : 'Mới'}</span></li> : null;
          })}
          {/* Empty slots preview a single pack; a 50-card batch would only push the list down. */}
          {!batch && Array.from({ length: total - taken }, (_, i) => <li key={`e${i}`} className="pack-open__slot" aria-hidden="true" />)}
        </ul>

        <div className="pack-open__actions">
          {done && remaining > 0 && <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={onOpenNext}>{busy && <span className="spinner" aria-hidden="true" />}Mở pack tiếp ({remaining} còn lại)</button>}
        </div>
      </div>
    </div>
  );
}
