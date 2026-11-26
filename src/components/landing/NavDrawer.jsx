'use client';
import Link from 'next/link';
import Icon from '../ui/Icon';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import SearchBox from '../ui/SearchBox';
import LanguageSelect from '../LanguageSelect';
import { useLanguage } from '../../lib/LanguageContext';
import { useSession } from '../../lib/useSession';
import { useTheme } from '../../lib/theme';
import { BROWSE_ITEMS, CATEGORY_ITEMS, WHY_ITEMS } from './navData';

// Mobile navigation: a right-hand drawer built on the shared Modal (focus trap, Escape, scroll lock, focus returns to the menu button).
// Everything the desktop header offers is here: search, grouped links, auth buttons, language and appearance.
export default function NavDrawer({ open, onClose, homeCurrent, active }) {
  const { t } = useLanguage();
  const { user } = useSession();
  const { theme, setPreference } = useTheme();

  const row = (item) => (
    <li key={item.id}>
      <Link
        className="nav-drawer-link"
        href={item.href}
        onClick={onClose}
        aria-current={item.section && active === item.section ? 'location' : undefined}
      >
        <Icon name={item.icon} />
        <span>{t(item.title)}</span>
      </Link>
    </li>
  );

  return (
    <Modal open={open} onClose={onClose} variant="drawer" title={t('nav.menu')} className="nav-drawer">
      <SearchBox variant="pill" placeholder={t('nav.search')} onNavigate={onClose} />

      <nav className="nav-drawer-nav" aria-label={t('nav.primary')}>
        <ul>
          <li>
            <Link className="nav-drawer-link" href="/" onClick={onClose} aria-current={homeCurrent ? 'page' : undefined} data-autofocus>
              <Icon name="home" />
              <span>{t('nav.home')}</span>
            </Link>
          </li>
        </ul>
        <p className="nav-drawer-label">{t('nav.findProjects')}</p>
        <ul>{[...BROWSE_ITEMS, ...CATEGORY_ITEMS].map(row)}</ul>
        <p className="nav-drawer-label">{t('nav.why')}</p>
        <ul>{WHY_ITEMS.map(row)}</ul>
      </nav>

      <div className="nav-drawer-actions">
        {user ? <Button href={user.next} variant="primary" block onClick={onClose}>{t('acc.nav.workspace')}</Button> : (
          <>
            <Button href="/login" variant="secondary" block onClick={onClose}>{t('auth.login')}</Button>
            <Button href="/signup" variant="primary" block onClick={onClose}>{t('auth.signup')}</Button>
          </>
        )}
      </div>

      <div className="nav-drawer-prefs">
        <div className="nav-drawer-pref">
          <p className="nav-drawer-label">{t('nav.language')}</p>
          <LanguageSelect />
        </div>
        <div className="nav-drawer-pref">
          <p className="nav-drawer-label">{t('nav.appearance')}</p>
          <div className="segmented" role="group" aria-label={t('nav.appearance')}>
            <button type="button" className="segmented-btn" aria-pressed={theme === 'light'} onClick={() => setPreference('light')}>
              <Icon name="sun" />{t('nav.light')}
            </button>
            <button type="button" className="segmented-btn" aria-pressed={theme === 'dark'} onClick={() => setPreference('dark')}>
              <Icon name="moon" />{t('nav.dark')}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
