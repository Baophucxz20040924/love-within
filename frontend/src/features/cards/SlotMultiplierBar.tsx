import { forwardRef, useImperativeHandle, useRef } from 'react';

export interface MultiplierBarHandle {
  /** Light step `index` (ladder index, -1 for none), the next one invites, earlier ones stay warm. */
  setStep(index: number, options?: { pulse?: boolean }): void;
  /** Free spins start at x8: the lower steps lock. */
  setMode(mode: 'base' | 'free'): void;
}

interface Props { steps: number[]; freeStartIndex: number }

/**
 * The ladder above the forge: x1 x2 x4 … x1024. Updated imperatively from the playback so a cascade can bump it
 * without re-rendering the page; the DOM is eleven small nodes.
 */
export const SlotMultiplierBar = forwardRef<MultiplierBarHandle, Props>(function SlotMultiplierBar({ steps, freeStartIndex }, ref) {
  const list = useRef<HTMLOListElement>(null);
  const live = useRef<HTMLSpanElement>(null);
  useImperativeHandle(ref, () => ({
    setStep(index, options) {
      const items = list.current?.children;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i] as HTMLElement;
        item.classList.toggle('is-active', i === index);
        item.classList.toggle('is-next', i === index + 1);
        item.classList.toggle('is-passed', i < index);
        if (i === index && options?.pulse) {
          item.classList.remove('is-pop');
          void item.offsetWidth;
          item.classList.add('is-pop');
        }
      }
      if (index >= 0 && live.current) live.current.textContent = `Hệ số ×${steps[index]}`;
      const active = items[index] as HTMLElement | undefined;
      active?.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: options?.pulse ? 'smooth' : 'auto' });
    },
    setMode(mode) {
      const root = list.current;
      if (!root) return;
      root.classList.toggle('is-free', mode === 'free');
      for (let i = 0; i < root.children.length; i++) (root.children[i] as HTMLElement).classList.toggle('is-locked', mode === 'free' && i < freeStartIndex);
    },
  }), [steps, freeStartIndex]);

  return <div className="slot-mult" role="group" aria-label="Thanh hệ số">
    <ol ref={list} className="slot-mult__list">
      {steps.map((step, index) => <li key={step} className={`slot-mult__step${index === 0 ? ' is-active' : ''}${index === 1 ? ' is-next' : ''}`} onAnimationEnd={event => event.currentTarget.classList.remove('is-pop')}>
        <span className="slot-mult__value">×{step}</span>
        <span className="slot-mult__spark" aria-hidden="true" />
      </li>)}
    </ol>
    <span ref={live} className="visually-hidden" aria-live="polite">Hệ số ×1</span>
  </div>;
});
