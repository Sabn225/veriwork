'use client';
import Icon from '../ui/Icon';
import Badge from '../ui/Badge';
import { useLanguage } from '../../lib/LanguageContext';

const PRINCIPLES = [
  { k: 'trust.p1', icon: 'file-check' },
  { k: 'trust.p2', icon: 'layers' },
  { k: 'trust.p3', icon: 'qr' },
];

// Trust: only what the product copy commits to. Verified and self-declared are always shown as two labelled states.
export default function Trust() {
  const { t } = useLanguage();
  return (
    <section className="lp-section lp-trust-section" id="trust" aria-labelledby="trust-title">
      <div className="container lp-trust-grid">
        <div className="lp-trust-intro">
          <h2 id="trust-title" className="section-title">{t('trust.title')}</h2>
          <p className="section-lead">{t('trust.lead')}</p>

          <div className="lp-legend">
            <p className="lp-legend-title">{t('trust.legendTitle')}</p>
            <dl>
              <div className="lp-legend-row">
                <dt><Badge tone="verified" icon="check">{t('cred.badge')}</Badge></dt>
                <dd>{t('trust.verifiedText')}</dd>
              </div>
              <div className="lp-legend-row">
                <dt><Badge tone="self">{t('cred.selfTitle')}</Badge></dt>
                <dd>{t('trust.selfText')}</dd>
              </div>
            </dl>
          </div>
        </div>

        <ul className="lp-principles">
          {PRINCIPLES.map(({ k, icon }) => (
            <li key={k} className="lp-principle">
              <span className="icon-tile" aria-hidden="true"><Icon name={icon} /></span>
              <div>
                <h3 className="lp-principle-title">{t(`${k}.title`)}</h3>
                <p className="lp-principle-text">{t(`${k}.text`)}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
