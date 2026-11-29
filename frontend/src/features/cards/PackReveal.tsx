import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CardFace } from './CardFace';
import { RARITY_LABEL } from './presentation';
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

/**
 * Pack reveal: the five cards sit in one stack, top card face-up. Each tap slides the top card into the
 * "collected" row and the next card surfaces. The last tap shows the summary; "Mở pack tiếp" chains the next pack.
 */
export function PackReveal({ pack, cards, byId, count, remaining, busy, onOpenNext, onClose }: Props) {
  const [taken, setTaken] = useState(0);
  const [flying, setFlying] = useState(false);
  const stackRef = useRef<HTMLButtonElement>(null);
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const total = cards?.length ?? 0;
  const done = cards !== null && taken >= total;
  useEffect(() => { setTaken(0); setFlying(false); if (cards) stackRef.current?.focus(); }, [cards]);
  const next = useCallback(() => {
    if (!cards || flying || taken >= total) return;
    if (reduced) { setTaken(n => n + 1); return; }
    setFlying(true);
    setTimeout(() => { setTaken(n => n + 1); setFlying(false); }, 380);
  }, [cards, flying, taken, total, reduced]);
  useEffect(() => {
    if (!cards) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); if (e.key === ' ' || e.key === 'Enter') { if (done) return; e.preventDefault(); next(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cards, next, done, onClose]);
  const best = useMemo(() => (cards ?? []).reduce<PackCard | null>((top, c) => (!top || RANK[c.rarity] > RANK[top.rarity] ? c : top), null), [cards]);
  if (!pack || !cards) return null;
  const current = cards[taken];
  const currentDef = current ? byId.get(current.cardId) : undefined;
  const wrapper = { '--pack-a': pack.colors[0], '--pack-b': pack.colors[1] } as React.CSSProperties;
  return (
    <div className="cards-overlay pack-open" role="dialog" aria-modal="true" aria-label={`Mở ${pack.name}`} style={wrapper}>
      <div className="cards-overlay__panel pack-open__panel">
        <header className="cards-overlay__head">
          <div>
            <p className="cards-eyebrow">{pack.name}</p>
            <h2>{done ? `Đã mở ${count} pack · ${total} lá` : `Lá ${Math.min(taken + 1, total)}/${total}`}</h2>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onClose}>Đóng</button>
        </header>

        {!done ? (
          <button ref={stackRef} type="button" className={`pack-stack${flying ? ' is-flying' : ''}`} onClick={next} aria-live="polite"
            aria-label={currentDef ? `${currentDef.name}, ${RARITY_LABEL[current!.rarity]}${current!.wasDuplicate ? ', lá trùng' : ', lá mới'}. Chạm để lấy lá này và xem lá tiếp theo.` : 'Chạm để lật'}>
            {/* Cards below the top one show as a fanned stack of wrappers, so the remaining count is visible at a glance. */}
            {cards.slice(taken + 1).map((_, i) => (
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
            <span className="text-sm text-muted">{cards.filter(c => !c.wasDuplicate).length} lá mới · {cards.filter(c => c.wasDuplicate).length} bản sao thêm vào kho</span>
          </div>
        )}

        <ul className="pack-open__row" aria-label="Lá đã lấy">
          {cards.slice(0, taken).map((c, i) => {
            const def = byId.get(c.cardId);
            return def ? <li key={i} className={`pack-open__got pack-open__got--${c.rarity}`}><CardFace def={def} size="sm" /><strong className="pack-open__card-name">{def.name}</strong><span>{c.wasDuplicate ? `×${c.copies}` : 'Mới'}</span></li> : null;
          })}
          {Array.from({ length: total - taken }, (_, i) => <li key={`e${i}`} className="pack-open__slot" aria-hidden="true" />)}
        </ul>

        <div className="btn-row cards-overlay__actions">
          {!done && <button type="button" className="btn btn-outline" onClick={() => setTaken(total)}>Lấy hết</button>}
          {done && remaining > 0 && <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={onOpenNext}>{busy && <span className="spinner" aria-hidden="true" />}Mở pack tiếp ({remaining} còn lại)</button>}
          {done && <button type="button" className={`btn btn-lg ${remaining > 0 ? 'btn-outline' : 'btn-primary'}`} onClick={onClose}>Xong</button>}
        </div>
      </div>
    </div>
  );
}
