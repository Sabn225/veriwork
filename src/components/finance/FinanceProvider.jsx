'use client';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { usePathname } from 'next/navigation';
import * as session from '../../lib/finance/demo/session';
import { DEMO_ROLES, actorFor } from '../../lib/finance/demo/runtime';
import { useLanguage } from '../../lib/LanguageContext';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { Skeleton, SkeletonCard } from '../ui/Skeleton';
import DemoBar from './DemoBar';
import { FinanceContext } from './context';
import { areaAllows, areaFor } from './areas';
import './finance.css';

// Puts the browser demo of the finance engine in front of every money screen (see context.js for what useFinance() returns).
// The engine is built (and its story played) the first time a screen asks, in this tab only, never on the server.
function Loading() {
  const { t } = useLanguage();
  return (
    <div className="fin-loading" role="status" aria-live="polite" aria-busy="true">
      <p className="fin-loading-title">{t('fin.demo.loading')}</p>
      <p className="fin-loading-text">{t('fin.demo.loadingText')}</p>
      <div className="fin-loading-grid" aria-hidden="true">
        <SkeletonCard lines={2} />
        <SkeletonCard lines={2} />
        <Skeleton height={120} radius="14px" />
      </div>
    </div>
  );
}

export default function FinanceProvider({ children }) {
  const { t } = useLanguage();
  const snap = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getServerSnapshot);
  const pathname = usePathname() || '';

  // A visitor who follows a link into another area (the sidebar, a deep link) becomes that area's default role, unless the role they
  // already have may open it. The role switcher in the demo bar does the same thing in the other direction.
  useEffect(() => {
    const area = areaFor(pathname);
    if (area && !area.roles.includes(snap.roleKey)) session.setRole(area.defaultRole);
  }, [pathname, snap.roleKey]);

  const value = useMemo(() => {
    const rt = snap.rt;
    const role = DEMO_ROLES.find((r) => r.key === snap.roleKey) || DEMO_ROLES[0];
    return {
      status: snap.status, error: snap.error, rt, engine: rt ? rt.engine : null, directory: rt ? rt.directory : {}, version: snap.version,
      roleKey: snap.roleKey, role, actor: rt ? actorFor(rt, snap.roleKey) : null, now: rt ? rt.clock.now() : null,
      setRole: session.setRole, reset: session.reset,
    };
  }, [snap]);

  let body = children;
  if (snap.status === 'error') {
    body = (
      <EmptyState
        icon="alert"
        title={t('fin.demo.errorTitle')}
        text={snap.error?.message || t('fin.err.UNKNOWN')}
        actions={<Button icon="refresh" onClick={session.reset}>{t('fin.demo.retry')}</Button>}
      />
    );
  } else if (snap.status !== 'ready' || !areaAllows(pathname, snap.roleKey)) {
    // while the role is still being switched to the one this area needs, show the loading state (the engine would refuse the page's questions)
    body = <Loading />;
  }

  return (
    <FinanceContext.Provider value={value}>
      <DemoBar />
      {body}
    </FinanceContext.Provider>
  );
}
