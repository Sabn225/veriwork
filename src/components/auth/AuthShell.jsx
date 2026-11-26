'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import Icon from '../ui/Icon';
import Logo from '../ui/Logo';
import SkipLink from '../ui/SkipLink';
import LangSwitch from '../LangSwitch';
import ThemeToggle from '../ThemeToggle';
import { useLanguage } from '../../lib/LanguageContext';

// The brand panel speaks to whoever is on the page: businesses get their own message, points and example.
const PANELS = {
  default: {
    title: 'auth.panel', text: 'auth.panel.text',
    points: [{ icon: 'briefcase', key: 'auth.point1' }, { icon: 'shield-check', key: 'auth.point2' }, { icon: 'file-check', key: 'auth.point3' }],
    sample: { icon: 'file-badge', label: 'auth.sample.label', title: 'auth.sample.title', steps: ['auth.sample.step1', 'auth.sample.step2', 'auth.sample.step3'] },
  },
  business: {
    title: 'acc.panel.business', text: 'acc.panel.businessText',
    points: [{ icon: 'target', key: 'acc.panel.b1' }, { icon: 'list-checks', key: 'acc.panel.b2' }, { icon: 'banknote', key: 'acc.panel.b3' }],
    sample: { icon: 'building', label: 'acc.panel.sample', title: 'acc.panel.sampleTitle', steps: ['acc.panel.s1', 'acc.panel.s2', 'acc.panel.s3'] },
  },
};

export default function AuthShell({ children }) {
  const { t } = useLanguage();
  const panel = usePathname() === '/signup/business' ? PANELS.business : PANELS.default;
  return (
    <div className="auth" data-audience={panel === PANELS.business ? 'business' : undefined}>
      <SkipLink />

      <aside className="auth-panel" aria-hidden="true">
        <span className="auth-orb auth-orb-a" />
        <span className="auth-orb auth-orb-b" />
        <span className="auth-grid" />
        <div className="auth-panel-inner">
          <Logo href={null} className="auth-panel-logo" />

          <div>
            <p className="auth-panel-title">{t(panel.title)}</p>
            <p className="auth-panel-text">{t(panel.text)}</p>
            <ul className="auth-points">
              {panel.points.map((point) => (
                <li key={point.key}>
                  <span className="auth-point-icon"><Icon name={point.icon} /></span>
                  {t(point.key)}
                </li>
              ))}
            </ul>
          </div>

          <div className="auth-sample">
            <div className="auth-sample-top">
              <span className="auth-sample-label"><Icon name={panel.sample.icon} />{t(panel.sample.label)}</span>
              <span className="auth-sample-badge">{t('auth.sample.badge')}</span>
            </div>
            <p className="auth-sample-title">{t(panel.sample.title)}</p>
            <ol className="auth-steps">
              {panel.sample.steps.map((key, index) => (
                <li key={key} data-state={index === 0 ? 'current' : 'todo'}>
                  <span className="auth-step-dot" />
                  {t(key)}
                </li>
              ))}
            </ol>
          </div>
        </div>
      </aside>

      <div className="auth-col">
        <header className="auth-top">
          <Logo className="auth-logo" />
          <Link href="/" className="auth-back"><Icon name="arrow-left" />{t('auth.back')}</Link>
          <div className="auth-tools">
            <LangSwitch />
            <ThemeToggle />
          </div>
        </header>
        <main id="main" className="auth-main" tabIndex={-1}>
          <div className="auth-card">{children}</div>
        </main>
      </div>
    </div>
  );
}
