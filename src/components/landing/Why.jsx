'use client';
import Icon from '../ui/Icon';
import { useLanguage } from '../../lib/LanguageContext';

const VALUES = [
  { k: 'value1', icon: 'shield-check' },
  { k: 'value2', icon: 'file-badge' },
  { k: 'value3', icon: 'user-check' },
  { k: 'value4', icon: 'briefcase' },
];

// "Why Wellchance": the four things the product gives a student (copy unchanged from the original site, no numbers or claims added).
export default function Why() {
  const { t } = useLanguage();
  return (
    <section className="lp-section" id="why" aria-labelledby="why-title">
      <div className="container">
        <header className="lp-head lp-head-stack">
          <h2 id="why-title" className="section-title">{t('features.title')}</h2>
          <p className="section-lead">{t('features.lead')}</p>
        </header>
        <ul className="lp-values">
          {VALUES.map(({ k, icon }) => (
            <li key={k} className="lp-value">
              <span className="icon-tile icon-tile-lg" aria-hidden="true"><Icon name={icon} /></span>
              <h3 className="lp-value-title">{t(`${k}.title`)}</h3>
              <p className="lp-value-text">{t(`${k}.text`)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
