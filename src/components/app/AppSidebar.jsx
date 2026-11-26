'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from '../ui/Icon';
import Logo from '../ui/Logo';
import { ProgressRing } from '../ui/Progress';
import { useLanguage } from '../../lib/LanguageContext';
import { useApp } from './AppState';
import { homeFor, isActive, navFor } from './navConfig';
import { useSession } from '../../lib/useSession';

// Workspace navigation. Two renderings of the same links:
//   variant="desktop"  fixed column on the left, can collapse to an icon rail (remembered per browser)
//   variant="drawer"   inside the mobile drawer; `onNavigate` closes the drawer after a link is followed
export default function AppSidebar({ variant = 'desktop', onNavigate }) {
  const { t } = useLanguage();
  const pathname = usePathname() || '/';
  const { sidebar, completion } = useApp();
  const role = useSession().user?.role;
  const rail = variant === 'desktop' && sidebar.collapsed;
  const drawer = variant === 'drawer';

  return (
    <div className="side" data-rail={rail || undefined} data-variant={variant}>
      {!drawer && (
        <div className="side-brand">
          <Logo href={homeFor(role)} showText={!rail} />
          <button
            type="button"
            className="icon-btn icon-btn-sm side-toggle"
            aria-label={rail ? t('app.sidebar.expand') : t('app.sidebar.collapse')}
            aria-expanded={!rail}
            onClick={sidebar.toggleCollapsed}
          >
            <Icon name={rail ? 'panel-left-open' : 'panel-left-close'} />
          </button>
        </div>
      )}

      <nav className="side-nav" aria-label={t('app.nav.aria')}>
        {navFor(role).map((group) => (
          <div className="side-group" key={group.group}>
            <p className="side-group-label" aria-hidden={rail || undefined}>{t(group.group)}</p>
            <ul>
              {group.items.map((item) => {
                const active = isActive(pathname, item.href);
                const label = t(item.label);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className="side-link"
                      aria-current={active ? 'page' : undefined}
                      title={rail ? label : undefined}
                      onClick={onNavigate}
                    >
                      <Icon name={item.icon} />
                      <span className="side-label">{label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="side-foot">
        {role === 'business' ? null : (
        <Link href="/profile" className="side-card" onClick={onNavigate} title={rail ? t('app.profileCompletion', { pct: completion }) : undefined}>
          <ProgressRing value={completion} size={44} stroke={5} label={t('app.profileCompletion', { pct: completion })}>
            <span className="side-card-pct">{completion}</span>
          </ProgressRing>
          <span className="side-card-copy">
            <span className="side-card-title">{t('app.profileCompletion', { pct: completion })}</span>
            <span className="side-card-sub">{t('app.profileFinish')}</span>
          </span>
        </Link>
        )}
        <Link href="/" className="side-link side-link-quiet" onClick={onNavigate} title={rail ? t('app.nav.website') : undefined}>
          <Icon name="arrow-left" />
          <span className="side-label">{t('app.nav.website')}</span>
        </Link>
      </div>
    </div>
  );
}
