'use client';
import { useRouter } from 'next/navigation';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Logo from '../ui/Logo';
import SkipLink from '../ui/SkipLink';
import LangSwitch from '../LangSwitch';
import ThemeToggle from '../ThemeToggle';
import { useNames } from './intl';
import { signOut } from '../../lib/auth';
import { useLanguage } from '../../lib/LanguageContext';

// later: offer "finish later" (pointless once the application has been sent)
export function ObShell({ role, signedIn = false, later = true, children }) {
  const { t } = useLanguage();
  const router = useRouter();
  const business = role === 'business';
  return (
    <div className="ob" data-audience={business ? 'business' : 'freelancer'}>
      <SkipLink />
      <header className="ob-top">
        <Logo />
        <div className="ob-tools">
          {signedIn ? (
            <>
              {later ? <Button href={business ? '/employer' : '/dashboard'} variant="ghost" size="sm" className="ob-later">{t('acc.ob.later')}</Button> : null}
              <Button variant="ghost" size="sm" icon="logout" className="ob-signout" aria-label={t('acc.ob.signOut')} onClick={() => signOut().then(() => router.push('/login'), () => {})}><span>{t('acc.ob.signOut')}</span></Button>
            </>
          ) : null}
          <LangSwitch />
          <ThemeToggle />
        </div>
      </header>
      <main id="main" className="ob-main" tabIndex={-1}>
        <h1 className="visually-hidden">{t('acc.ob.title')}</h1>
        {children}
      </main>
    </div>
  );
}

// The list of steps. Any step can be opened; finished ones carry a check mark.
function Steps({ steps, current, done, goTo, className }) {
  const { t } = useLanguage();
  return (
    <nav className={className} aria-label={t('acc.ob.steps')}>
      <ol>
        {steps.map((step, i) => {
          const finished = done.includes(step);
          return (
            <li key={step} data-state={step === current ? 'current' : finished ? 'done' : 'todo'}>
              <button type="button" aria-current={step === current ? 'step' : undefined} onClick={() => goTo(step)}>
                <span className="ob-dot" aria-hidden="true">{finished && step !== current ? <Icon name="check" /> : i + 1}</span>
                <span className="ob-step-name">{t(`acc.ob.step.${step}`)}</span>
                {finished ? <span className="visually-hidden"> ({t('acc.ob.done')})</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

// Narrow screens get a progress bar in place of the step list.
const MiniProgress = ({ steps, current }) => (
  <div className="ob-mini" aria-hidden="true">
    <span style={{ width: `${((steps.indexOf(current) + 1) / steps.length) * 100}%` }} />
  </div>
);

// Freelancers: steps down the side, the form in the middle, and the profile taking shape next to it.
export function FreelancerLayout({ preview, children, ...nav }) {
  const { t } = useLanguage();
  return (
    <div className="ob-free">
      <div className="ob-rail">
        <p className="ob-rail-lead">{t('acc.ob.leadFreelancer')}</p>
        <Steps {...nav} className="ob-vsteps" />
        <MiniProgress {...nav} />
      </div>
      <div className="ob-column">{children}</div>
      <aside className="ob-aside" aria-label={t('acc.p.preview')}>{preview}</aside>
    </div>
  );
}

// Businesses: a navy band with the steps across the top, and what happens to the submission beside the form.
export function BusinessLayout({ preview, children, ...nav }) {
  const { t } = useLanguage();
  return (
    <>
      <div className="ob-band">
        <p>{t('acc.ob.leadBusiness')}</p>
        <Steps {...nav} className="ob-hsteps" />
        <MiniProgress {...nav} />
      </div>
      <div className="ob-biz">
        <div className="ob-column">{children}</div>
        <aside className="ob-aside">
          <div className="ob-info">
            <h2>{t('acc.ob.next.title')}</h2>
            <ol className="ob-next">
              <li>{t('acc.ob.next.1')}</li>
              <li>{t('acc.ob.next.2')}</li>
              <li>{t('acc.ob.next.3')}</li>
            </ol>
          </div>
          <div className="ob-info">
            <h2><Icon name="lock" />{t('acc.ob.privacyTitle')}</h2>
            <p>{t('acc.ob.privacyText')}</p>
          </div>
        </aside>
      </div>
    </>
  );
}

export function ProfilePreview({ user, ob, profile }) {
  const { t, locale } = useLanguage();
  const names = useNames();
  const p = profile || {};
  const skills = p.skills || [];
  const spoken = (p.languages || []).filter((l) => l.code);
  const rate = Number(p.rate) > 0 ? new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Number(p.rate)) : '';
  return (
    <div className="preview">
      <p className="preview-label">{t('acc.p.preview')}</p>
      <div className="preview-who">
        <span className="preview-avatar" aria-hidden="true">{[user.firstName, user.lastName].map((n) => Array.from(n || '')[0] || '').join('').toUpperCase()}</span>
        <div>
          <p className="preview-name" dir="auto">{user.name}</p>
          <p className="preview-place">{names.country(ob.country)}</p>
        </div>
      </div>
      <p className={p.title ? 'preview-title' : 'preview-title is-empty'} dir="auto">{p.title || t('acc.p.previewTitle')}</p>
      <div className="preview-meta">
        {p.category ? <span className="badge badge-primary">{t(`cat.${p.category}`)}</span> : null}
        {p.experience ? <span className="badge badge-neutral">{t(`acc.p.exp.${p.experience}`)}</span> : null}
        {rate ? <span className="preview-rate"><strong>{rate}</strong> {t('acc.p.perHour')}</span> : null}
      </div>
      {p.bio ? <p className="preview-bio" dir="auto">{p.bio}</p> : null}
      {skills.length ? <ul className="tags">{skills.map((s) => <li className="tag" key={s} dir="auto">{s}</li>)}</ul> : null}
      {spoken.length ? <p className="preview-place">{spoken.map((l) => names.language(l.code)).join(' · ')}</p> : null}
      <p className="preview-status"><span className="badge badge-self">{t('acc.p.notVerified')}</span></p>
    </div>
  );
}

export function StatusCard({ icon, tone, title, text, note, children }) {
  const { t } = useLanguage();
  return (
    <section className="ob-status" data-tone={tone}>
      <span className="ob-status-icon" aria-hidden="true"><Icon name={icon} /></span>
      <h2>{title}</h2>
      <p role="status">{text}</p>
      {note ? <p className="ob-status-note"><strong>{t('acc.st.note')}:</strong> <bdi>{note}</bdi></p> : null}
      {children}
    </section>
  );
}
