import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { BottomSheet } from './BottomSheet';
import { appLockEpoch, isAppLocked, subscribeAppLock } from '../features/appLock/store';
import { currentAccessEpoch } from '../lib/apiClient';
import { subscribeVerification } from '../features/realtime/verification';
import { tokenStore } from '../lib/tokenStore';

export function FeatureHelp({ title, children }: { title: string; children: ReactNode }) {
  const location = useLocation();
  const [opened, setOpened] = useState<{ route: string; session: string; lock: number; access: number } | null>(null);
  const current = () => !!opened && opened.route === location.key && tokenStore.isCurrent(opened.session)
    && opened.lock === appLockEpoch() && opened.access === currentAccessEpoch() && !isAppLocked()
    && !document.documentElement.hasAttribute('data-app-mask');
  useEffect(() => { setOpened(null); }, [location.key]);
  useEffect(() => {
    if (!opened) return;
    const check = () => { if (!current() || document.visibilityState === 'hidden') setOpened(null); };
    const unsubscribe = subscribeAppLock(check);
    const unsubscribeVerification = subscribeVerification(check);
    const observer = new MutationObserver(check);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-app-mask'] });
    window.addEventListener('storage', check);
    document.addEventListener('visibilitychange', check);
    check();
    return () => {
      unsubscribe(); unsubscribeVerification(); observer.disconnect();
      window.removeEventListener('storage', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [opened, location.key]);
  return <>
    <button type="button" className="icon-btn feature-help" aria-label={title} title={title} onClick={() => {
      if (!isAppLocked() && !document.documentElement.hasAttribute('data-app-mask')) {
        setOpened({ route: location.key, session: tokenStore.generation(), lock: appLockEpoch(), access: currentAccessEpoch() });
      }
    }}><span aria-hidden="true">ⓘ</span></button>
    <BottomSheet open={current()} title={title} onClose={() => setOpened(null)}>
      <div className="stack feature-help__content">{children}</div>
    </BottomSheet>
  </>;
}
