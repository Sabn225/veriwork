'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import Icon from './ui/Icon';
import Logo from './ui/Logo';
import SearchBox from './ui/SearchBox';
import Dropdown, { DropdownItem, DropdownLabel } from './ui/Dropdown';
import ThemeToggle from './ThemeToggle';
import LangSwitch from './LangSwitch';
import NavDrawer from './landing/NavDrawer';
import { useLanguage } from '../lib/LanguageContext';
import { useSession } from '../lib/useSession';
import { BROWSE_ITEMS, CATEGORY_ITEMS, WHY_ITEMS, SPY_IDS, FIND_SECTIONS, WHY_SECTIONS } from './landing/navData';

// Header state that follows the page: has it scrolled yet?
const subscribeScroll = (callback) => {
  window.addEventListener('scroll', callback, { passive: true });
  return () => window.removeEventListener('scroll', callback);
};
const readScrolled = () => window.scrollY > 8;

// Which home-page section is in the thin band just above the middle of the viewport. null on other pages.
function useActiveSection(enabled) {
  const [active, setActive] = useState(null);
  useEffect(() => {
    if (!enabled || typeof IntersectionObserver === 'undefined') return undefined;
    const elements = SPY_IDS.map((id) => document.getElementById(id)).filter(Boolean);
    if (!elements.length) return undefined;
    const visible = new Set();
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((e) => (e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id)));
      setActive(SPY_IDS.find((id) => visible.has(id)) || null);
    }, { rootMargin: '-40% 0px -55% 0px' });
    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [enabled]);
  return enabled ? active : null;
}

function MenuRow({ item, active, t }) {
  return (
    <DropdownItem
      role={null}
      href={item.href}
      icon={item.icon}
      title={t(item.title)}
      description={item.desc ? t(item.desc) : undefined}
      aria-current={item.section && active === item.section ? 'location' : undefined}
    />
  );
}

// Public site header: sticky glass bar, pill-shaped links, two dropdowns, search, language, theme and the two account buttons.
// Below 1024px everything except the logo moves into the drawer (components/landing/NavDrawer.jsx).
export default function Navbar() {
  const { t } = useLanguage();
  const { user } = useSession();
  const pathname = usePathname();
  const scrolled = useSyncExternalStore(subscribeScroll, readScrolled, () => false);
  const onHome = pathname === '/';
  const active = useActiveSection(onHome);
  const homeCurrent = onHome && (!active || active === 'hero');
  const findActive = FIND_SECTIONS.includes(active);
  const whyActive = WHY_SECTIONS.includes(active);

  // The drawer belongs to the page it was opened on: navigating (including browser back) closes it without an effect.
  const [menu, setMenu] = useState({ open: false, path: null });
  const menuOpen = menu.open && menu.path === pathname;
  const openMenu = () => setMenu({ open: true, path: pathname });
  const closeMenu = () => setMenu((m) => ({ ...m, open: false }));

  // Growing past the mobile breakpoint while the drawer is open: close it.
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const onChange = (e) => { if (e.matches) setMenu((m) => ({ ...m, open: false })); };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);

  return (
    <header className="nav" data-scrolled={scrolled ? 'true' : 'false'}>
      <div className="container nav-inner">
        <Logo className="nav-logo" />
        <span className="nav-sep" aria-hidden="true" />

        <nav className="nav-links" aria-label={t('nav.primary')}>
          <ul className="nav-list">
            <li>
              <Link className="nav-link" href="/" aria-current={homeCurrent ? 'page' : undefined}>
                <Icon name="home" />
                {t('nav.home')}
              </Link>
            </li>
            <li>
              <Dropdown
                role="disclosure"
                hover
                align="start"
                panelClassName="nav-panel nav-panel-wide"
                trigger={({ props }) => (
                  <button {...props} type="button" className="nav-link" data-active={findActive ? 'true' : undefined}>
                    {t('nav.findProjects')}
                    <Icon name="chevron-down" className="nav-caret" />
                  </button>
                )}
              >
                <div className="nav-mega">
                  <div className="nav-mega-col">
                    <DropdownLabel>{t('nav.browse')}</DropdownLabel>
                    {BROWSE_ITEMS.map((item) => <MenuRow key={item.id} item={item} active={active} t={t} />)}
                  </div>
                  <div className="nav-mega-col">
                    <DropdownLabel>{t('nav.byCategory')}</DropdownLabel>
                    {CATEGORY_ITEMS.map((item) => <MenuRow key={item.id} item={item} active={active} t={t} />)}
                  </div>
                </div>
              </Dropdown>
            </li>
            <li>
              <Dropdown
                role="disclosure"
                hover
                align="start"
                panelClassName="nav-panel"
                trigger={({ props }) => (
                  <button {...props} type="button" className="nav-link" data-active={whyActive ? 'true' : undefined}>
                    {t('nav.why')}
                    <Icon name="chevron-down" className="nav-caret" />
                  </button>
                )}
              >
                {WHY_ITEMS.map((item) => <MenuRow key={item.id} item={item} active={active} t={t} />)}
              </Dropdown>
            </li>
          </ul>
        </nav>

        <div className="nav-search">
          <SearchBox variant="pill" placeholder={t('nav.search')} />
        </div>

        <div className="nav-tools">
          <LangSwitch className="nav-lang" />
          <ThemeToggle />
          {user ? (
            <Link className="btn btn-primary btn-pill nav-signup" href={user.next}>{t('acc.nav.workspace')}</Link>
          ) : (
            <>
              <Link className="btn btn-ghost nav-login" href="/login">{t('auth.login')}</Link>
              <Link className="btn btn-primary btn-pill nav-signup" href="/signup">{t('auth.signup')}</Link>
            </>
          )}
          <button
            type="button"
            className="icon-btn icon-btn-bordered nav-burger"
            aria-label={t('nav.menu')}
            aria-haspopup="dialog"
            aria-expanded={menuOpen}
            onClick={openMenu}
          >
            <Icon name="menu" />
          </button>
        </div>
      </div>

      <NavDrawer open={menuOpen} onClose={closeMenu} homeCurrent={homeCurrent} active={active} />
    </header>
  );
}
