'use client';
import { useLanguage } from '../../lib/LanguageContext';

// First focusable element on every page; jumps over the navigation to <main id="main">. Each shell (site, auth, app) renders one.
export default function SkipLink({ target = 'main' }) {
  const { t } = useLanguage();
  return <a className="skip-link" href={`#${target}`}>{t('ui.skip')}</a>;
}
