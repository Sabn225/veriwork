'use client';
import Link from 'next/link';
import Icon from '../ui/Icon';
import Badge from '../ui/Badge';
import Avatar from '../ui/Avatar';
import Logo from '../ui/Logo';
import { useLanguage } from '../../lib/LanguageContext';

const SAMPLE_SKILLS = ['Copywriting', 'SEO', 'Editing'];

// Decorative QR-style pattern (fixed seed, so server and browser draw the same thing). It is NOT a scannable code:
// the whole card is labelled "Sample credential" and the pattern is hidden from assistive technology.
const QR_SIZE = 21;
function buildQrPath() {
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const cells = [];
  const finder = (ox, oy) => {
    for (let y = 0; y < 7; y += 1) {
      for (let x = 0; x < 7; x += 1) {
        const ring = x === 0 || x === 6 || y === 0 || y === 6;
        const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
        if (ring || core) cells.push([ox + x, oy + y]);
      }
    }
  };
  finder(0, 0); finder(QR_SIZE - 7, 0); finder(0, QR_SIZE - 7);
  const reserved = (x, y) => (x < 8 && y < 8) || (x >= QR_SIZE - 8 && y < 8) || (x < 8 && y >= QR_SIZE - 8);
  for (let y = 0; y < QR_SIZE; y += 1) {
    for (let x = 0; x < QR_SIZE; x += 1) {
      if (!reserved(x, y) && rnd() > 0.52) cells.push([x, y]);
    }
  }
  return cells.map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('');
}
const QR_PATH = buildQrPath();

// Digital credential: what it shows and how it is verified, with an illustrative card (sample data, labelled as such).
export default function Credential() {
  const { t } = useLanguage();
  return (
    <section className="lp-section lp-cred-section" id="credential" aria-labelledby="cred-title">
      <div className="container lp-cred-grid">
        <div className="lp-cred-copy">
          <p className="eyebrow">{t('cred.label')}</p>
          <h2 id="cred-title" className="section-title">{t('cred.title')}</h2>
          <p className="section-lead">{t('cred.text')}</p>
          <ul className="lp-checks">
            {['cred.item1', 'cred.item2', 'cred.item3'].map((k) => (
              <li key={k}>
                <span className="lp-check" aria-hidden="true"><Icon name="check" /></span>
                <span>{t(k)}</span>
              </li>
            ))}
          </ul>
          <Link className="link-arrow" href="/#trust">
            {t('cred.more')}
            <Icon name="arrow-right" />
          </Link>
        </div>

        <div className="lp-cred-stage">
          <article className="lp-cred" aria-label={`${t('cred.label')} · ${t('cred.sampleTag')}`}>
            <header className="lp-cred-top">
              <Logo href={null} size={26} className="lp-cred-brand" />
              <Badge tone="verified" icon="check">{t('cred.badge')}</Badge>
            </header>

            <div className="lp-cred-person">
              <Avatar name="Nguyen Van A" size={52} />
              <div className="lp-cred-id">
                <p className="lp-cred-name">Nguyen Van A</p>
                <p className="lp-cred-role">{t('cred.role')}</p>
              </div>
              <svg className="lp-qr" viewBox={`0 0 ${QR_SIZE} ${QR_SIZE}`} shapeRendering="crispEdges" aria-hidden="true" focusable="false">
                <path d={QR_PATH} fill="currentColor" />
              </svg>
            </div>

            <div className="lp-cred-group">
              <p className="lp-cred-group-title"><Badge tone="verified" icon="check">{t('cred.badge')}</Badge></p>
              <ul className="lp-entries">
                {['cred.v1', 'cred.v2'].map((k) => (
                  <li key={k}><Icon name="check-circle" className="lp-entry-ok" /><span>{t(k)}</span></li>
                ))}
              </ul>
            </div>

            <div className="lp-cred-group">
              <p className="lp-cred-group-title"><Badge tone="self">{t('cred.selfTitle')}</Badge></p>
              <ul className="lp-entries">
                <li><span className="lp-entry-self" aria-hidden="true" /><span>{t('cred.s1')}</span></li>
              </ul>
            </div>

            <div className="lp-cred-group">
              <p className="lp-cred-group-label">{t('cred.skillsTitle')}</p>
              <ul className="tags">
                {SAMPLE_SKILLS.map((s) => <li key={s} className="tag">{s}</li>)}
              </ul>
            </div>

            <footer className="lp-cred-foot">
              <span>{t('cred.ref')}: <b>WC-0000-0000</b></span>
              <span className="lp-cred-stamp">{t('cred.sampleTag')}</span>
            </footer>
          </article>
          <p className="lp-note"><Icon name="info" />{t('cred.sample')}</p>
        </div>
      </div>
    </section>
  );
}
