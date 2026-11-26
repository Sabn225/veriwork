'use client';
import Icon from './ui/Icon';
import { useLanguage } from '../lib/LanguageContext';

const STEPS = [
  { k: 'step1', icon: 'user-plus' },
  { k: 'step2', icon: 'briefcase' },
  { k: 'step3', icon: 'shield-check' },
  { k: 'step4', icon: 'qr' },
  { k: 'step5', icon: 'rocket' },
];

// Five numbered steps. A horizontal flow with a connecting line on wide screens, a vertical rail on narrow ones.
// It is an ordered list, so assistive technology announces the order.
export default function HowItWorks() {
  const { t } = useLanguage();
  return (
    <section className="lp-section lp-band" id="how-it-works" aria-labelledby="how-title">
      <div className="container">
        <header className="lp-head lp-head-stack">
          <h2 id="how-title" className="section-title">{t('how.title')}</h2>
          <p className="section-lead">{t('how.lead')}</p>
        </header>

        <ol className="lp-steps">
          {STEPS.map(({ k, icon }, i) => (
            <li key={k} className="lp-step">
              <span className="lp-step-node" aria-hidden="true">
                <Icon name={icon} />
                <b>{i + 1}</b>
              </span>
              <h3 className="lp-step-title">{t(`${k}.title`)}</h3>
              <p className="lp-step-text">{t(`${k}.text`)}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
