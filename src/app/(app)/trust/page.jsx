'use client';
import Link from 'next/link';
import './trust.css';
import Badge from '../../../components/ui/Badge';
import { ProgressRing } from '../../../components/ui/Progress';
import { Icon, PageHeader, Progress, Section } from '../../../components/app/Common';
import { useApp } from '../../../components/app/AppState';
import { useLanguage } from '../../../lib/LanguageContext';
import { TRUST_FACTORS, loc } from '../../../lib/sampleApp';
import { usePageTitle } from '../../../lib/usePageTitle';

const PRINCIPLES = [
  { id: 'p1', icon: 'shield-check' },
  { id: 'p2', icon: 'layers' },
  { id: 'p3', icon: 'qr' },
];

export default function TrustPage() {
  const { t, language } = useLanguage();
  usePageTitle('app.nav.trust');
  const { counts } = useApp();

  const earned = TRUST_FACTORS.reduce((sum, f) => sum + f.earned, 0);
  const max = TRUST_FACTORS.reduce((sum, f) => sum + f.max, 0);

  return (
    <div className="app-page">
      <PageHeader title={t('ts.title')} lead={t('ts.lead')} />

      <p className="hint-box"><Icon name="info" />{t('ts.sampleNote')}</p>

      <div className="ts-top">
        <section className="ts-score" aria-labelledby="ts-score-title">
          <div className="ts-score-head">
            <h2 id="ts-score-title" className="ts-score-title">{t('ts.score.title')}</h2>
            <Badge tone="neutral">{t('common.sample')}</Badge>
          </div>
          <ProgressRing value={earned} max={max} size={176} stroke={12} label={t('ts.score.label', { earned, max })}>
            <span className="ts-score-num"><span>{earned}</span><small>/ {max}</small></span>
          </ProgressRing>
          <p className="ts-score-text">{t('ts.score.text')}</p>
        </section>

        <Section id="entries" title={t('ts.entries.title')} lead={t('ts.entries.lead')}>
          <ul className="ts-counts">
            <li>
              <span className="ts-count-value">{counts.verified}</span>
              <Badge tone="verified" icon="check">{t('ts.entries.verified')}</Badge>
              <span className="ts-count-text">{t('trust.verifiedText')}</span>
            </li>
            <li>
              <span className="ts-count-value">{counts.self}</span>
              <Badge tone="self">{t('ts.entries.self')}</Badge>
              <span className="ts-count-text">{t('trust.selfText')}</span>
            </li>
            <li>
              <span className="ts-count-value">{counts.pending}</span>
              <Badge tone="pending">{t('ts.entries.pending')}</Badge>
              <span className="ts-count-text">{t('prof.verify.sent')}</span>
            </li>
          </ul>
          <p style={{ marginTop: 16 }}>
            <Link href="/profile#experience" className="link-arrow">{t('ts.entries.manage')}<Icon name="arrow-right" /></Link>
          </p>
        </Section>
      </div>

      <Section id="factors" title={t('ts.factors.title')} lead={t('ts.factors.lead')}>
        <ul className="ts-factors">
          {TRUST_FACTORS.map((factor) => {
            const name = loc(factor.name, language);
            const points = t('ts.factor.points', { earned: factor.earned, max: factor.max });
            return (
              <li key={factor.id} className="ts-factor">
                <div className="ts-factor-head">
                  <h3 className="ts-factor-name">{name}</h3>
                  <p className="ts-factor-points">{points}</p>
                </div>
                <Progress value={factor.earned} max={factor.max} label={`${name}: ${points}`} />
                <p className="ts-factor-text">{loc(factor.text, language)}</p>
                <div className="ts-factor-next">
                  <p><Icon name="arrow-right" /><span><span className="ts-factor-next-label">{t('ts.factor.next')}:</span> {loc(factor.action, language)}</span></p>
                  {factor.href ? (
                    <Link href={factor.href} className="link-arrow" aria-label={`${t('ts.factor.open')}: ${name}`}>{t('ts.factor.open')}<Icon name="arrow-right" /></Link>
                  ) : <Badge tone="neutral">{t('ts.factor.unavailable')}</Badge>}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <div className="ts-bottom">
        <Section id="how" title={t('ts.how.title')} lead={t('ts.how.lead')}>
          <div className="ts-principles">
            {PRINCIPLES.map((p) => (
              <div key={p.id} className="ts-principle">
                <span className="icon-tile" aria-hidden="true"><Icon name={p.icon} /></span>
                <h3>{t(`trust.${p.id}.title`)}</h3>
                <p>{t(`trust.${p.id}.text`)}</p>
              </div>
            ))}
          </div>
        </Section>

        <Section id="limits" title={t('ts.limits.title')} lead={t('ts.limits.lead')}>
          <ul className="ts-limits">
            {['review', 'identity', 'reference'].map((id) => (
              <li key={id}><Icon name="info" /><span>{t(`ts.limits.${id}`)}</span></li>
            ))}
          </ul>
        </Section>
      </div>
    </div>
  );
}
