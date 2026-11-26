'use client';
import Icon from '../ui/Icon';
import SearchBox from '../ui/SearchBox';
import LangSwitch from '../LangSwitch';
import ThemeToggle from '../ThemeToggle';
import { useLanguage } from '../../lib/LanguageContext';
import { useApp } from './AppState';
import AppBreadcrumbs from './AppBreadcrumbs';
import NotificationCenter from './NotificationCenter';
import UserMenu from './UserMenu';

// Sticky glass top bar of the workspace: menu button (small screens), breadcrumbs, search, notifications, theme, language, account.
export default function AppHeader() {
  const { t } = useLanguage();
  const { mobileNav } = useApp();
  return (
    <header className="app-header">
      <div className="app-header-start">
        <button
          type="button"
          className="icon-btn app-menu-btn"
          aria-label={t('app.menu.open')}
          aria-haspopup="dialog"
          aria-expanded={mobileNav.open}
          onClick={() => mobileNav.setOpen(true)}
        >
          <Icon name="menu" />
        </button>
        <AppBreadcrumbs />
      </div>
      <div className="app-search">
        <SearchBox variant="pill" action="/projects" placeholder={t('app.search.placeholder')} label={t('app.search.label')} />
      </div>
      <div className="app-header-actions">
        <NotificationCenter />
        <ThemeToggle />
        <LangSwitch />
        <UserMenu />
      </div>
    </header>
  );
}
