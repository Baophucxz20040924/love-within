import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useModal } from '../../hooks/useModal';
import { GOLDEN_PACK_ID, PackWrapper } from './PackWrapper';
import type { PackSpinAudio } from './pack-spin-audio';
import { createPackSpinProfile, spinProgress } from './pack-spin-mechanics';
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
  balance: number;
  busy: 'spin' | 'open' | null;
  onSpin: () => void;
  onOpenPack: () => void;
  onClose: () => void;
}

export function RandomPackSpin({ packs, outcome, audio, spinId, spinCost, balance, busy, onSpin, onOpenPack, onClose }: Props) {
  const { overlayRef, dialogRef, requestClose } = useModal({ open: true, onClose, busy: busy !== null });
  const viewportRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const scrollToPosition = useRef<(position: number) => void>(() => {});
  const latest = useRef({ packs, outcome, audio });
  const skipRef = useRef<(() => void) | null>(null);
  const [finishedSpin, setFinishedSpin] = useState(0);
  const spinning = spinId !== 0 && finishedSpin !== spinId;
  const result = spinning ? null : outcome;
  const canSpin = balance >= spinCost && packs.length > 0;
  const spinLabel = spinCost === 0 ? 'Quay miễn phí' : `${result ? 'Quay tiếp' : 'Quay pack'} · ${spinCost} Ember`;

  useLayoutEffect(() => { latest.current = { packs, outcome, audio }; }, [packs, outcome, audio]);

  // Wrap between identical copies after one full pass through the catalog.
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const first = trackRef.current?.firstElementChild;
    const second = first?.nextElementSibling;
    if (!viewport || !first || !second) return;

    let pitch = 0;
    let firstCenter = 0;
    const count = packs.length;
    const scroll = (value: number) => {
      const wrapped = ((value % count) + count) % count;
      viewport.scrollLeft = firstCenter + (count + wrapped) * pitch;
    };
    const measure = () => {
      const firstBounds = first.getBoundingClientRect();
      pitch = second.getBoundingClientRect().left - firstBounds.left;
      firstCenter = viewport.scrollLeft + firstBounds.left + firstBounds.width / 2
        - viewport.getBoundingClientRect().left - viewport.clientLeft - viewport.clientWidth / 2;
      const winner = result && packs.findIndex(pack => pack.id === result.pack.id);
      if (winner !== null && winner >= 0) position.current = winner;
      scroll(position.current);
    };
    scrollToPosition.current = scroll;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(first);
    return () => {
      observer.disconnect();
      scrollToPosition.current = () => {};
    };
  }, [packs, result]);

  useEffect(() => {
    if (!spinId) {
      setFinishedSpin(0);
      return;
    }
    if (finishedSpin === spinId) return;

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const profile = createPackSpinProfile();
    const speed = profile.tiles * profile.friction / profile.durationMs;
    let lastTime = performance.now();
    let landing: { from: number; to: number; time: number; friction: number; index: number; count: number } | undefined;
    let frame = 0;

    const move = (to: number) => {
      position.current = to;
      scrollToPosition.current(to);
    };

    const winningIndex = () => latest.current.packs.findIndex(pack => pack.id === latest.current.outcome?.pack.id);

    function finish() {
      const index = winningIndex();
      if (index < 0) return;
      cancelAnimationFrame(frame);
      move(index);
      setFinishedSpin(spinId);
      latest.current.audio?.play('item_reveal3_rare');
      skipRef.current = null;
    }

    function animate(now: number) {
      const previous = position.current;
      const index = winningIndex();
      const count = latest.current.packs.length;
      if (index >= 0 && (landing?.index !== index || landing.count !== count)) {
        if (reducedMotion) { finish(); return; }
        const from = previous + speed * (now - lastTime);
        const ideal = from + profile.tiles;
        let to = index + Math.round((ideal - index) / count) * count;
        if (to <= from) to += count;
        // Keep the spin duration consistent across prizes and enter the slowdown at rolling speed.
        const friction = Math.max(1.5, speed * profile.durationMs / (to - from));
        landing = { from, to, time: now, friction, index, count };
      }
      if (landing) {
        const progress = (now - landing.time) / profile.durationMs;
        if (progress >= 1) {
          landing = undefined;
          if (index >= 0) { finish(); return; }
        } else {
          move(landing.from + (landing.to - landing.from) * spinProgress(progress, landing.friction));
        }
      } else if (!reducedMotion) {
        move(previous + speed * (now - lastTime));
      }
      if (Math.round(previous) !== Math.round(position.current)) latest.current.audio?.play('csgo_ui_crate_item_scroll');
      lastTime = now;
      frame = requestAnimationFrame(animate);
    }

    latest.current.audio?.play('csgo_ui_crate_open');
    skipRef.current = finish;
    frame = requestAnimationFrame(animate);
    return () => { cancelAnimationFrame(frame); skipRef.current = null; };
  }, [finishedSpin, spinId]);

  return (
    <div ref={overlayRef} className="cards-overlay pack-spin" onClick={event => { if (event.target === event.currentTarget) requestClose(); }}>
      <div ref={dialogRef} className="cards-overlay__panel pack-spin__panel" role="dialog" aria-modal="true" aria-label="Quay pack ngẫu nhiên" tabIndex={-1}>
        <header className="cards-overlay__head">
          <h2>Quay pack</h2>
          <span className="pack-spin__balance" aria-label={`Số dư ${balance} Ember`}>{balance.toLocaleString('vi-VN')} Ember</span>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy !== null} onClick={requestClose}>Đóng</button>
        </header>

        <div className="pack-spin__stage" aria-hidden="true">
          <div ref={viewportRef} className="pack-spin__viewport">
            <div ref={trackRef} className="pack-spin__track">
              {[0, 1, 2].map(copy => packs.map(pack =>
                <span key={`${copy}-${pack.id}`} className="pack-spin__item" data-winner={result?.pack.id === pack.id || undefined}>
                  <PackWrapper pack={pack} size="reel" />
                </span>
              ))}
            </div>
          </div>
          <span className="pack-spin__selector" />
        </div>

        <div className="pack-spin__action">
          {result && <section className="pack-spin__result" role="status">
            <strong>Bạn nhận được {result.pack.name}</strong>
            {result.pack.id === GOLDEN_PACK_ID && <p>{result.pack.tagline}</p>}
            <p>{result.emberSpent === 0 ? 'Đã dùng lượt quay miễn phí hôm nay' : `Đã trừ ${result.emberSpent} Ember`} · {result.owned} pack trong kho</p>
          </section>}
          <div className="pack-spin__buttons">
            {result && <button type="button" className="btn btn-primary btn-lg" disabled={busy !== null} onClick={onOpenPack}>Mở pack vừa nhận</button>}
            {spinning
              ? <button type="button" className="btn btn-outline btn-lg" disabled={!outcome} onClick={() => skipRef.current?.()}>{outcome ? 'Bỏ qua hiệu ứng' : 'Đang quay…'}</button>
              : <button type="button" className={`btn ${result ? 'btn-outline' : 'btn-primary'} btn-lg`} disabled={!canSpin || busy !== null} onClick={onSpin}>{spinLabel}</button>}
          </div>
          {!spinning && balance < spinCost && <p className="form-feedback">Cần thêm {spinCost - balance} Ember để quay tiếp.</p>}
        </div>

        <details className="pack-spin__catalog" open>
          <summary>Các pack có thể nhận</summary>
          <ul className="cards-random-lobby__packs" aria-label="Các loại pack có thể nhận">
            {packs.map(pack => <li key={pack.id}><PackWrapper pack={pack} size="sm" /><span><strong>{pack.name}</strong><small>{pack.tagline}</small></span></li>)}
          </ul>
        </details>
      </div>
    </div>
  );
}
