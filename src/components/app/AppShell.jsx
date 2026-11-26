'use client';
import { useEffect } from 'react';
import Icon from '../ui/Icon';
import Modal from '../ui/Modal';
import SkipLink from '../ui/SkipLink';
import { APP_PREVIEW } from '../../lib/siteConfig';
import { useLanguage } from '../../lib/LanguageContext';
import { useApp } from './AppState';
import AppHeader from './AppHeader';
import AppSidebar from './AppSidebar';
import AccountBanner from './AccountBanner';
import { useSession } from '../../lib/useSession';

// Frame of every workspace page: sidebar (icon rail option) + header + <main>. Below 1024px the sidebar becomes a drawer.
// Rendered by app/(app)/layout.jsx inside <AppStateProvider>.
export default function AppShell({ children }) {
  const { t } = useLanguage();
  const { sidebar, mobileNav, preview } = useApp();
  const { user } = useSession();
  const closeDrawer = () => mobileNav.setOpen(false);

  // If the window grows past the drawer breakpoint while the drawer is open, close it.
  const { setOpen } = mobileNav;
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const onChange = () => { if (media.matches) setOpen(false); };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [setOpen]);

  return (
    <div className="app" data-rail={sidebar.collapsed || undefined}>
      <SkipLink />
      <aside className="app-side">
        <AppSidebar variant="desktop" />
      </aside>
      <div className="app-body">
        <AppHeader />
        <AccountBanner />
        {APP_PREVIEW && !preview.dismissed ? (
          <section className="app-preview" aria-label={t('app.preview.label')}>
            <Icon name="info" />
            <p>{user ? t('acc.workspaceSample', { email: user.email }) : t('app.preview')}</p>
            <button type="button" className="icon-btn icon-btn-sm" aria-label={t('app.preview.dismiss')} onClick={preview.dismiss}>
              <Icon name="close" />
            </button>
          </section>
        ) : null}
        <main id="main" tabIndex={-1} className="app-main">{children}</main>
      </div>
      <Modal open={mobileNav.open} onClose={closeDrawer} variant="drawer" side="start" size="sm" title={t('app.nav.aria')} className="app-drawer">
        <AppSidebar variant="drawer" onNavigate={closeDrawer} />
      </Modal>
    </div>
  );
}
