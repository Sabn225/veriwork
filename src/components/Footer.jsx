'use client';
import Link from 'next/link';
import Logo from './ui/Logo';
import ThemeToggle from './ThemeToggle';
import LanguageSelect from './LanguageSelect';
import { useLanguage } from '../lib/LanguageContext';
import { FOOTER_COLUMNS } from './landing/navData';

// Public site footer. Every link goes to a page or section that exists; there are no social, legal or pricing placeholders
// because those destinations do not exist yet. Add them here when they do.
export default function Footer() {
  const { t } = useLanguage();
  const year = new Date().getFullYear();

  return (
    <footer className="ft">
      <div className="container ft-main">
        <div className="ft-brand">
          <Logo />
          <p className="ft-desc">{t('footer.desc')}</p>
        </div>

        {FOOTER_COLUMNS.map((column) => (
          <nav key={column.title} className="ft-col" aria-labelledby={`ft-${column.title}`}>
            <h2 id={`ft-${column.title}`} className="ft-title">{t(column.title)}</h2>
            <ul className="ft-links">
              {column.links.map((link) => (
                <li key={link.href}><Link href={link.href}>{t(link.label)}</Link></li>
              ))}
            </ul>
          </nav>
        ))}
      </div>

      <div className="ft-bottom">
        <div className="container ft-bottom-inner">
          <p className="ft-copy">
            &copy; <span suppressHydrationWarning>{year}</span> Wellchance. {t('footer.rights')}
          </p>
          <div className="ft-prefs">
            <LanguageSelect />
            <ThemeToggle className="icon-btn-bordered" />
          </div>
        </div>
      </div>
    </footer>
  );
}
