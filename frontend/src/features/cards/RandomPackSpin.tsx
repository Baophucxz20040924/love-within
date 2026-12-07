import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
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
  const trackRef = useRef<HTMLDivElement>(null);
  const position = useRef(0);
  const placeTiles = useRef<(position: number) => void>(() => {});
  const winnerRef = useRef<PackDef | null>(null);
  const skipRef = useRef<(() => void) | null>(null);
  const [finishedSpin, setFinishedSpin] = useState(0);
  const spinning = spinId !== 0 && finishedSpin !== spinId;
  const result = spinning ? null : outcome;
  const canSpin = balance >= spinCost && packs.length > 0;
  const spinLabel = spinCost === 0 ? 'Quay miễn phí' : `${result ? 'Quay tiếp' : 'Quay pack'} · ${spinCost} Ember`;

  // Each pack keeps its image node. Only tiles outside the window wrap to the other end.
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const tiles = Array.from(track.children) as HTMLElement[];
    if (!tiles.length) return;
    let width = 0;
    let pitch = 0;
    let lastCenter = NaN;
    const place = (value: number) => {
      const center = Math.round(value);
      if (center !== lastCenter) {
        const first = center - Math.floor(tiles.length / 2);
        tiles.forEach((tile, i) => {
          const slot = ((i - first) % tiles.length + tiles.length) % tiles.length;
          tile.style.left = `${(first + slot - center) * pitch}px`;
        });
        lastCenter = center;
      }
      track.style.transform = `translate(${-width / 2 - (value - center) * pitch}px, -50%)`;
    };
    const measure = () => {
      width = tiles[0]!.getBoundingClientRect().width;
      pitch = width + parseFloat(getComputedStyle(track).columnGap);
      lastCenter = NaN;
      place(position.current);
    };
    placeTiles.current = place;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tiles[0]!);
    return () => { observer.disconnect(); };
  }, [packs]);

  useEffect(() => { winnerRef.current = outcome?.pack ?? null; }, [outcome]);

  useEffect(() => {
    const track = trackRef.current;
    if (!spinId || !track || !packs.length) {
      setFinishedSpin(0);
      return;
    }
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const profile = createPackSpinProfile();
    const speed = profile.tiles * profile.friction / profile.durationMs;
    let lastTime = performance.now();
    let landing: { from: number; to: number; time: number } | undefined;
    let frame = 0;

    const move = (to: number) => {
      position.current = to;
      placeTiles.current(to);
    };

    function finish() {
      const index = packs.findIndex(pack => pack.id === winnerRef.current?.id);
      if (index < 0) return;
      cancelAnimationFrame(frame);
      move(index);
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
        landing = { from: previous, to: minimum + extra, time: now };
      }
      if (landing) {
        const progress = (now - landing.time) / profile.durationMs;
        if (reducedMotion || progress >= 1) { finish(); return; }
        move(landing.from + (landing.to - landing.from) * spinProgress(progress, profile.friction));
      } else if (!reducedMotion) {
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
          <span className="pack-spin__balance" aria-label={`Số dư ${balance} Ember`}>{balance.toLocaleString('vi-VN')} Ember</span>
          <button type="button" className="btn btn-outline btn-sm" disabled={busy !== null} onClick={requestClose}>Đóng</button>
        </header>

        <div className={`pack-spin__viewport${result ? ' is-done' : ''}`} aria-hidden="true">
          <span className="pack-spin__selector" />
          <div ref={trackRef} className="pack-spin__track">
            {packs.map(pack =>
              <span key={pack.id} className={`pack-spin__item${pack.id === GOLDEN_PACK_ID ? ' pack-spin__item--golden' : ''}`} style={{ '--pack-a': pack.colors[0], '--pack-b': pack.colors[1] } as CSSProperties}>
                <span className="pack-spin__seal">
                  <img className="pack-spin__art" src={`/card-art/${pack.art}.svg`} alt="" width="64" height="64" loading="eager" decoding="sync"
                    onLoad={event => { event.currentTarget.parentElement!.dataset.loaded = 'true'; }}
                    onError={event => { delete event.currentTarget.parentElement!.dataset.loaded; }} />
                </span>
                <b className="pack-wrapper__name">{pack.name.replace(/^Pack /, '')}</b>
              </span>
            )}
          </div>
          <span className="pack-spin__fade pack-spin__fade--left" />
          <span className="pack-spin__fade pack-spin__fade--right" />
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
