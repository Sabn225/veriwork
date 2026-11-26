'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLanguage } from '../../lib/LanguageContext';
import { APP_ITEMS, isActive } from './navConfig';

// "Workspace › Projects". The first crumb is plain text on the dashboard and a link everywhere else; on narrow screens only the current page is shown.
export default function AppBreadcrumbs() {
  const { t } = useLanguage();
  const pathname = usePathname() || '/';
  const current = APP_ITEMS.find((item) => isActive(pathname, item.href));
  if (!current) return null;
  const onDashboard = current.href === '/dashboard';
  return (
    <nav className="crumbs" aria-label={t('app.crumb.aria')}>
      <ol>
        <li className="crumbs-root">
          {onDashboard ? <span>{t('app.crumb.workspace')}</span> : <Link href="/dashboard">{t('app.crumb.workspace')}</Link>}
        </li>
        <li aria-current="page">{t(current.label)}</li>
      </ol>
    </nav>
  );
}
