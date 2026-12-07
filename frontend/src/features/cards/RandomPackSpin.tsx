import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useModal } from '../../hooks/useModal';
import { GOLDEN_PACK_ID, PackWrapper } from './PackWrapper';
import type { PackSpinAudio } from './pack-spin-audio';
import { createPackSpinProfile, spinProgress, stopFraction } from './pack-spin-mechanics';
import type { PackDef } from './types';

export interface RandomPackOutcome {
  pack: PackDef;
  owned: number;
  emberSpent: number;
}

interface Props {
  packs: PackDef[];
  outcome: RandomPackOutcome | null;
  audio: PackSpinAudio | null;
  spinId: number;
  spinCost: number;
  canSpin: boolean;
  busy: 'spin' | 'open' | null;
  onSpin: () => void;
  onOpenPack: () => void;
  onClose: () => void;
}

export function RandomPackSpin({ packs, outcome, audio, spinId, spinCost, canSpin, busy, onSpin, onOpenPack, onClose }: Props) {
  const { overlayRef, dialogRef, requestClose } = useModal({ open: true, onClose, busy: busy !== null });
  const trackRef = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const winnerRef = useRef<PackDef | null>(null);
  const skipRef = useRef<(() => void) | null>(null);
  const [finishedSpin, setFinishedSpin] = useState(0);
  const spinning = spinId !== 0 && finishedSpin !== spinId;
  const result = spinning ? null : outcome;

  useEffect(() => { winnerRef.current = outcome?.pack ?? null; }, [outcome]);

  useEffect(() => {
    const track = trackRef.current;
    if (!spinId || !track || !packs.length) {
      setFinishedSpin(0);
      return;
    }
    const profile = createPackSpinProfile(Math.random, matchMedia('(prefers-reduced-motion: reduce)').matches);
    const speed = profile.tiles * profile.friction / profile.durationMs;
    const landingOffset = stopFraction() - 0.5;
    let lastTime = performance.now();
    let landing: { from: number; to: number; time: number } | undefined;
    let frame = 0;

    // Keep the selector inside the middle copy of the track, including during long requests.
    const move = (to: number) => {
      const count = packs.length;
      const wrapped = ((to % count) + count) % count;
      track.style.setProperty('--pack-spin-position', String(count + wrapped));
      position.current = to;
    };

    function finish() {
      const index = packs.findIndex(pack => pack.id === winnerRef.current?.id);
      if (index < 0) return;
      cancelAnimationFrame(frame);
      move(index + landingOffset);
      setFinishedSpin(spinId);
      audio?.play('item_reveal3_rare');
      skipRef.current = null;
    }

    function animate(now: number) {
      const previous = position.current;
      if (!landing && winnerRef.current) {
        const index = packs.findIndex(pack => pack.id === winnerRef.current?.id);
        const minimum = Math.ceil(previous + profile.tiles);
        const extra = (index - minimum % packs.length + packs.length) % packs.length;
        landing = { from: previous, to: minimum + extra + landingOffset, time: now };
      }
      if (landing) {
        const progress = (now - landing.time) / profile.durationMs;
        if (progress >= 1) { finish(); return; }
        move(landing.from + (landing.to - landing.from) * spinProgress(progress, profile.friction));
      } else {
        move(previous + speed * (now - lastTime));
      }
      if (Math.round(previous) !== Math.round(position.current)) audio?.play('csgo_ui_crate_item_scroll');
      lastTime = now;
      frame = requestAnimationFrame(animate);
    }

    audio?.play('csgo_ui_crate_open');
    skipRef.current = finish;
    frame = requestAnimationFrame(animate);
    return () => { cancelAnimationFrame(frame); skipRef.current = null; };
  }, [audio, packs, spinId]);

  return (
    <div ref={overlayRef} className="cards-overlay pack-spin" onClick={event => { if (event.target === event.currentTarget) requestClose(); }}>
      <div ref={dialogRef} className="cards-overlay__panel pack-spin__panel" role="dialog" aria-modal="true" aria-label="Quay pack ngẫu nhiên" tabIndex={-1}>
        <header className="cards-overlay__head">
          <h2>Quay pack</h2>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy !== null} onClick={requestClose}>Đóng</button>
        </header>

        <div className={`pack-spin__viewport${result ? ' is-done' : ''}`} aria-hidden="true">
          <span className="pack-spin__selector" />
          <div ref={trackRef} className="pack-spin__track" style={{ '--pack-spin-start': packs.length } as CSSProperties}>
            {[...packs, ...packs, ...packs].map((pack, index) =>
              <span key={`${index}-${pack.id}`} className={`pack-spin__item${pack.id === GOLDEN_PACK_ID ? ' pack-spin__item--golden' : ''}`} style={{ '--pack-a': pack.colors[0], '--pack-b': pack.colors[1], '--pack-icon': `url(/card-art/${pack.art}.svg)` } as CSSProperties}>
                <i className="pack-wrapper__icon" /><b className="pack-wrapper__name">{pack.name.replace(/^Pack /, '')}</b>
              </span>
            )}
          </div>
          <span className="pack-spin__fade pack-spin__fade--left" />
          <span className="pack-spin__fade pack-spin__fade--right" />
        </div>

        <div className="pack-spin__action">
          {spinning
            ? <button type="button" className="btn btn-outline" disabled={!outcome} onClick={() => skipRef.current?.()}>{outcome ? 'Bỏ qua hiệu ứng' : 'Đang quay…'}</button>
            : <button type="button" className="btn btn-primary btn-lg" disabled={!canSpin || busy !== null} onClick={onSpin}>{spinCost === 0 ? 'Quay miễn phí' : `Quay pack · ${spinCost} Ember`}</button>}
          {!spinning && !canSpin && <p className="form-feedback">Bạn cần thêm Ember để quay pack này.</p>}
        </div>

        {result && <section className="pack-spin__result" role="status">
          <PackWrapper pack={result.pack} size="sm" />
          <div><strong>{result.pack.name}</strong>
            {result.pack.id === GOLDEN_PACK_ID && <p>{result.pack.tagline}</p>}
            <p>{result.emberSpent === 0 ? 'Đã dùng lượt quay miễn phí hôm nay' : `Đã trừ ${result.emberSpent} Ember`} · Bạn đang có {result.owned} pack này trong kho.</p>
          </div>
          <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={onOpenPack}>Mở pack vừa nhận</button>
        </section>}

        <section className="pack-spin__catalog" aria-labelledby="pack-spin-catalog-title">
          <strong id="pack-spin-catalog-title" className="pack-spin__catalog-head">Các pack có thể nhận</strong>
          <ul className="cards-random-lobby__packs" aria-label="Các loại pack có thể nhận">
            {packs.map(pack => <li key={pack.id}><PackWrapper pack={pack} size="sm" /><span><strong>{pack.name}</strong><small>{pack.tagline}</small></span></li>)}
          </ul>
        </section>
      </div>
    </div>
  );
}
