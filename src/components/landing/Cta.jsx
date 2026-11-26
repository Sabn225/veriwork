'use client';
import Button from '../ui/Button';
import SafeImage from '../ui/SafeImage';
import { useLanguage } from '../../lib/LanguageContext';

// Closing call to action. The picture is /public/cta-image.png (any 4:3-ish image works: it is cropped to fit the frame);
// if the file is missing, a soft placeholder is shown instead of a broken image.
export default function Cta() {
  const { t } = useLanguage();
  return (
    <section className="lp-section lp-cta-section" id="cta" aria-labelledby="cta-title">
      <div className="container">
        <div className="lp-cta">
          <span className="lp-cta-orb" aria-hidden="true" />
          <div className="lp-cta-copy">
            <h2 id="cta-title" className="lp-cta-title">{t('cta.title')}</h2>
            <p className="lp-cta-text">{t('cta.text')}</p>
            <div className="lp-cta-actions">
              <Button href="/signup" variant="inverse" size="lg" className="btn-pill">{t('cta.button')}</Button>
              <Button href="/projects" variant="on-dark" size="lg" className="btn-pill">{t('cta.secondary')}</Button>
            </div>
          </div>
          <div className="lp-cta-media">
            <SafeImage
              src="/cta-image.png"
              alt={t('cta.imgAlt')}
              fill
              sizes="(min-width: 1024px) 460px, 90vw"
              className="lp-cta-img"
              fallbackIcon="graduation"
              fallbackClassName="lp-cta-fallback"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
