'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import Alert from '../ui/Alert';
import Button from '../ui/Button';
import { authErrorMessage } from '../auth/authErrors';
import { BusinessLayout, FreelancerLayout, ObShell, ProfilePreview, StatusCard } from './layouts';
import BillingStep from './steps/BillingStep';
import CompanyStep from './steps/CompanyStep';
import DocumentsStep from './steps/DocumentsStep';
import IdentityStep from './steps/IdentityStep';
import PayoutStep from './steps/PayoutStep';
import PersonalStep from './steps/PersonalStep';
import ProfileStep from './steps/ProfileStep';
import ReviewStep from './steps/ReviewStep';
import { STEPS } from '../../lib/accounts/rules';
import { getOnboarding } from '../../lib/auth';
import { useLanguage } from '../../lib/LanguageContext';
import { usePageTitle } from '../../lib/usePageTitle';
import { refreshSession, useSession } from '../../lib/useSession';

const VIEWS = { profile: ProfileStep, personal: PersonalStep, company: CompanyStep, identity: IdentityStep, documents: DocumentsStep, payout: PayoutStep, billing: BillingStep, review: ReviewStep };
const EDITABLE = ['incomplete', 'changes_requested'];
const firstOpen = (view) => STEPS[view.role].find((s) => s !== 'review' && !view.done.includes(s)) || 'review';

export default function OnboardingFlow() {
  usePageTitle('acc.ob.title');
  const { t } = useLanguage();
  const router = useRouter();
  const { status, user, connected } = useSession();
  const [ob, setOb] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [step, setStep] = useState('');
  const [draft, setDraft] = useState(null); // what is being typed into the profile, for the live preview
  const headingRef = useRef(null);
  const moved = useRef(false);
  const ready = status === 'ready';
  const allowed = Boolean(user?.emailVerified);

  useEffect(() => {
    if (!ready || !connected) return;
    if (!user) router.replace('/login');
    else if (!user.emailVerified) router.replace('/verify-email');
  }, [ready, connected, user, router]);

  const load = useCallback(() => {
    setLoadError(null);
    getOnboarding().then(
      (view) => { setOb(view); setStep(firstOpen(view)); },
      (error) => { if (error.code === 'UNAUTHENTICATED') refreshSession(); setLoadError(error); },
    );
  }, []);
  useEffect(() => { if (allowed) load(); }, [allowed, user?.id, load]);

  const goTo = useCallback((next) => { moved.current = true; setDraft(null); setStep(next); }, []);
  // after moving between steps, start reading at the new heading
  useEffect(() => {
    if (!moved.current) return;
    window.scrollTo(0, 0);
    headingRef.current?.focus({ preventScroll: true });
  }, [step]);

  if (ready && !connected) {
    return (
      <ObShell>
        <StatusCard icon="info" title={t('acc.ob.title')} text={t('err.notConnected')}><Button href="/dashboard">{t('auth.previewLink')}</Button></StatusCard>
      </ObShell>
    );
  }
  if (!allowed || !ob || ob.role !== user.role) {
    return (
      <ObShell role={user?.role}>
        <StatusCard icon="hourglass" title={t('acc.ob.title')} text={loadError ? authErrorMessage(loadError, t) : t('acc.ob.loading')}>
          {loadError ? <Button onClick={load}>{t('acc.ob.retry')}</Button> : null}
        </StatusCard>
      </ObShell>
    );
  }

  if (!EDITABLE.includes(ob.status)) {
    const icons = { pending_review: 'hourglass', verified: 'check-circle', rejected: 'x-circle' };
    return (
      <ObShell role={ob.role} signedIn later={false}>
        <StatusCard icon={icons[ob.status]} tone={ob.status} title={t(`acc.st.${ob.status}.title`)} text={t(`acc.st.${ob.status}.text`)} note={ob.reviewNote}>
          <Button href={user.role === 'business' ? '/employer' : '/dashboard'} iconEnd="arrow-right">{t('acc.st.workspace')}</Button>
        </StatusCard>
      </ObShell>
    );
  }

  const steps = STEPS[ob.role];
  const index = Math.max(0, steps.indexOf(step));
  const current = steps[index];
  const View = VIEWS[current];
  const onSaved = (view, { stay, submitted } = {}) => {
    setOb(view);
    if (submitted) { window.scrollTo(0, 0); refreshSession(); } else if (!stay) goTo(steps[index + 1]);
  };
  const Layout = ob.role === 'business' ? BusinessLayout : FreelancerLayout;

  return (
    <ObShell role={ob.role} signedIn>
      <Layout
        steps={steps} current={current} done={ob.done} goTo={goTo}
        preview={<ProfilePreview user={user} ob={ob} profile={current === 'profile' && draft ? draft : ob.data.profile} />}
      >
        {ob.status === 'changes_requested' ? (
          <Alert tone="warning"><strong>{t('acc.st.changes')}.</strong> {ob.reviewNote ? <>{t('acc.st.note')}: <bdi>{ob.reviewNote}</bdi></> : null}</Alert>
        ) : null}
        <section className="ob-card" aria-labelledby="ob-heading">
          <header className="ob-head">
            <p className="ob-count">{t('acc.ob.stepOf', { n: index + 1, total: steps.length })}</p>
            <h2 id="ob-heading" ref={headingRef} tabIndex={-1}>{t(`acc.ob.step.${current}`)}</h2>
          </header>
          <View
            key={current} ob={ob} user={user} onSaved={onSaved} onUpload={setOb} onDraft={setDraft} goTo={goTo}
            onNext={() => goTo(steps[index + 1])} onBack={index > 0 ? () => goTo(steps[index - 1]) : undefined}
          />
        </section>
      </Layout>
    </ObShell>
  );
}
