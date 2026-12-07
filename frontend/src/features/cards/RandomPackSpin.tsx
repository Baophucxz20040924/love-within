import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PackDef } from './types';
import { PackSpinAudio } from './pack-spin-audio';
import { createPackSpinProfile, spinProgress, stopFraction } from './pack-spin-mechanics';

interface Props {
  packs: PackDef[];
  /** Null while the server request is in flight. The reel still animates during this phase. */
  winner: PackDef | null;
  owned: number | null;
  emberSpent: number | null;
  audio: PackSpinAudio | null;
  opening?: boolean;
  onOpenPack: () => void;
  onClose: () => void;
}

function SpinPackCard({ pack }: { pack: PackDef }) {
  return (
    <span className={`pack-spin__item${pack.id === 'golden-legendary' ? ' pack-spin__item--golden' : ''}`} style={{ '--pack-a': pack.colors[0], '--pack-b': pack.colors[1], '--pack-icon': `url(/card-art/${pack.art}.svg)` } as CSSProperties}>
      <i className="pack-wrapper__icon" aria-hidden="true" />
      <b className="pack-wrapper__name">{pack.name.replace(/^Pack /, '')}</b>
    </span>
  );
}

/** Reel presentation for a server-selected random pack. It never decides the reward. */
export function RandomPackSpin({ packs, winner, owned, emberSpent, audio, opening = false, onOpenPack, onClose }: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef(0);
  const pendingTimerRef = useRef<number | null>(null);
  const endOffsetRef = useRef(0);
  const [phase, setPhase] = useState<'spinning' | 'done'>('spinning');
  const [items, setItems] = useState<PackDef[]>([]);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const profile = createPackSpinProfile(Math.random, reduced);
    const winnerIndex = profile.tiles + 2;
    const reelWinner = winner ?? packs[0];
    if (!reelWinner) return;
    const reel = Array.from({ length: winnerIndex + 5 }, (_, index) => index === winnerIndex
      ? reelWinner
      : packs[Math.floor(Math.random() * packs.length)] ?? reelWinner);
    setItems(reel);
    setPhase('spinning');
    audio?.play('csgo_ui_crate_open');

    const startAnimation = () => {
      if (cancelled || !viewportRef.current || !trackRef.current) return;
      const viewportWidth = viewportRef.current.clientWidth;
      const cardWidth = Math.min(180, Math.max(142, viewportWidth * 0.3));
      const cardHeight = Math.min(238, Math.max(188, cardWidth * 1.32));
      const gap = 12;
      const step = cardWidth + gap;
      const start = viewportWidth / 2 - cardWidth / 2 - 2 * step;
      const end = viewportWidth / 2 - cardWidth / 2 - winnerIndex * step - (step - cardWidth) * stopFraction();
      endOffsetRef.current = end;
      setOffset(start);
      if (trackRef.current) trackRef.current.style.transform = `translate3d(${start}px, -50%, 0)`;
      const started = performance.now();
      let lastCell = Math.floor((viewportWidth / 2 - start) / step);
      const finish = () => {
        if (cancelled) return;
        // Keep the pending reel moving until the server tells us which pack won.
        if (!winner) {
          pendingTimerRef.current = window.setTimeout(startAnimation, 120);
          return;
        }
        setOffset(end);
        setPhase('done');
        audio?.play('item_reveal3_rare');
      };
      const animate = (now: number) => {
        if (cancelled) return;
        const progress = Math.max(0, Math.min(1, (now - started) / profile.durationMs));
        const next = start + (end - start) * spinProgress(progress, profile.friction);
        setOffset(next);
        if (trackRef.current) trackRef.current.style.transform = `translate3d(${next}px, -50%, 0)`;
        const cell = Math.floor((viewportWidth / 2 - next) / step);
        if (cell !== lastCell) {
          audio?.play('csgo_ui_crate_item_scroll');
          lastCell = cell;
        }
        if (progress < 1) frameRef.current = requestAnimationFrame(animate);
        else finish();
      };
      // Keep dimensions on each tile stable while the track moves.
      trackRef.current.style.setProperty('--pack-spin-card-width', `${cardWidth}px`);
      trackRef.current.style.setProperty('--pack-spin-card-height', `${cardHeight}px`);
      frameRef.current = requestAnimationFrame(animate);
    };
    const frame = requestAnimationFrame(startAnimation);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(frameRef.current);
      if (pendingTimerRef.current !== null) window.clearTimeout(pendingTimerRef.current);
    };
  }, [audio, packs, winner]);

  function skip() {
    cancelAnimationFrame(frameRef.current);
    setOffset(endOffsetRef.current);
    if (trackRef.current) trackRef.current.style.transform = `translate3d(${endOffsetRef.current}px, -50%, 0)`;
    if (!winner) return;
    setPhase('done');
    audio?.play('item_reveal3_rare');
  }

  return (
    <div className="cards-overlay pack-spin" role="dialog" aria-modal="true" aria-label="Quay pack ngẫu nhiên">
      <div className="cards-overlay__panel pack-spin__panel">
        <header className="cards-overlay__head">
          <div>
            <p className="cards-eyebrow">Vòng quay pack</p>
            <h2>{phase === 'spinning' ? 'Đang chọn pack của bạn…' : 'Bạn đã nhận được pack'}</h2>
          </div>
          {phase === 'spinning'
            ? <button type="button" className="btn btn-outline btn-sm" disabled={!winner} onClick={skip}>{winner ? 'Bỏ qua hiệu ứng' : 'Đang nhận kết quả…'}</button>
            : <button type="button" className="btn btn-outline btn-sm" onClick={onClose}>Đóng</button>}
        </header>

        <div ref={viewportRef} className={`pack-spin__viewport${phase === 'done' ? ' is-done' : ''}`}>
          <span className="pack-spin__selector" aria-hidden="true" />
          <div ref={trackRef} className="pack-spin__track" style={{ transform: `translate3d(${offset}px, -50%, 0)` }}>
            {items.map((pack, index) => <SpinPackCard key={`${pack.id}-${index}`} pack={pack} />)}
          </div>
          <span className="pack-spin__fade pack-spin__fade--left" aria-hidden="true" />
          <span className="pack-spin__fade pack-spin__fade--right" aria-hidden="true" />
        </div>

        {phase === 'done' ? (
          <section className="pack-spin__result" role="status">
            <div className={`pack-spin__result-pack${winner?.id === 'golden-legendary' ? ' pack-spin__result-pack--golden' : ''}`} style={{ '--pack-a': winner?.colors[0], '--pack-b': winner?.colors[1], '--pack-icon': winner ? `url(/card-art/${winner.art}.svg)` : undefined } as CSSProperties}>
              <i className="pack-wrapper__icon" aria-hidden="true" />
              <b className="pack-wrapper__name">{winner?.name.replace(/^Pack /, '')}</b>
            </div>
            <div>
              <strong>{winner?.name}</strong>
              <p>{winner?.id === 'golden-legendary' ? 'Pack này có 3 lá Huyền thoại chắc chắn. ' : ''}{emberSpent === 0 ? 'Đã dùng lượt quay miễn phí hôm nay' : `Đã trừ ${emberSpent} Ember`} · Bạn đang có {owned} pack này trong kho.</p>
            </div>
            <button type="button" className="btn btn-primary" disabled={opening} onClick={onOpenPack}>{opening && <span className="spinner" aria-hidden="true" />}Mở pack vừa nhận</button>
          </section>
        ) : <p className="pack-spin__hint" aria-live="polite">Kết quả được máy chủ chọn trước. Hiệu ứng chỉ hiển thị quá trình quay.</p>}
      </div>
    </div>
  );
}
