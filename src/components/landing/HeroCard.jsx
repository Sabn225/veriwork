'use client';
import Icon from '../ui/Icon';
import Badge from '../ui/Badge';
import { useLanguage } from '../../lib/LanguageContext';
import { CATEGORY_ICONS, FEATURED_PROJECT, budgetLabel, pick } from './data';

// The tilted floating card in the hero. It shows one entry of the sample data and says so ("Sample"); nothing on it is invented.
// Structure: .lp-visual (positioning) > .lp-float (float animation) > .lp-card (3D tilt). The plate and orbs behind it are pure CSS.
export default function HeroCard() {
  const { t, language } = useLanguage();
  const p = FEATURED_PROJECT;
  return (
    <div className="lp-visual">
      <span className="lp-plate" aria-hidden="true" />
      <div className="lp-float">
        <article className="lp-card" aria-label={t('hero.card.aria')}>
          <header className="lp-card-top">
            <span className="lp-card-label">
              <Icon name="folder-open" />
              {t('hero.card.label')}
            </span>
            <Badge tone="primary" dot>{t('hero.card.sample')}</Badge>
          </header>

          <div className="lp-card-main">
            <div className="lp-card-thumb" aria-hidden="true">
              <span className="lp-thumb-win"><i /><i /><i /></span>
              <Icon name={CATEGORY_ICONS[p.category]} />
            </div>
            <div className="lp-card-info">
              <p className="lp-card-title">{pick(p.title, language)}</p>
              <p className="lp-card-cat">{t(`cat.${p.category}`)}</p>
              <p className="lp-card-meta">
                <Icon name="clock" />
                {pick(p.duration, language)}
              </p>
            </div>
            <p className="lp-card-price">
              <strong>{budgetLabel(p)}</strong>
              <span>{p.budget.unit === 'hour' ? t('projects.hourly') : t('projects.fixed')}</span>
            </p>
          </div>

          <ul className="tags lp-card-tags">
            {p.skills.map((s) => <li key={s} className="tag">{s}</li>)}
          </ul>

          <footer className="lp-card-foot">
            <Icon name="shield-check" />
            <span>{t('projects.applyNote')}</span>
          </footer>
        </article>
      </div>
    </div>
  );
}
