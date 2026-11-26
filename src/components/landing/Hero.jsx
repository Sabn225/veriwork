'use client';
import Icon from '../ui/Icon';
import SearchBox from '../ui/SearchBox';
import HeroVideo from '../HeroVideo';
import HeroCard from './HeroCard';
import { useLanguage } from '../../lib/LanguageContext';

const TRUST = [
  { icon: 'shield-check', key: 'hero.t1' },
  { icon: 'badge-info', key: 'hero.t2' },
  { icon: 'qr', key: 'hero.t3' },
];

// Hero: trust badge, three-line headline (last line in the brand blue), search, three honest trust facts, and the floating sample card.
// The search sends the query to /projects?q=… (an empty search opens the full list).
export default function Hero() {
  const { t } = useLanguage();
  return (
    <section className="lp-hero" id="hero" aria-labelledby="hero-title">
      <div className="lp-atmos" aria-hidden="true">
        <span className="lp-orb lp-orb-a" />
        <span className="lp-orb lp-orb-b" />
        <span className="lp-lines" />
      </div>

      <div className="container lp-hero-grid">
        <div className="lp-hero-copy">
          <p className="lp-badge">
            <Icon name="shield-check" filled />
            {t('hero.eyebrow')}
          </p>

          <h1 id="hero-title" className="lp-hero-title">
            <span className="lp-line">{t('hero.line1')}</span>{' '}
            <span className="lp-line">{t('hero.line2')}</span>{' '}
            <span className="lp-line lp-accent">{t('hero.line3')}</span>
          </h1>

          <p className="lp-hero-text">{t('hero.text')}</p>

          <div className="lp-hero-search">
            <SearchBox variant="bar" placeholder={t('hero.search')} submitLabel={t('ui.search')} />
          </div>

          <HeroVideo />

          <ul className="lp-trust">
            {TRUST.map(({ icon, key }) => (
              <li key={key}>
                <Icon name={icon} />
                <span>{t(key)}</span>
              </li>
            ))}
          </ul>
        </div>

        <HeroCard />
      </div>
    </section>
  );
}
