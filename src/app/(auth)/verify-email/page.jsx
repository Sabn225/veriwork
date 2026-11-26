'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import Alert from '../../../components/ui/Alert';
import Button from '../../../components/ui/Button';
import Field from '../../../components/Field';
import { AuthHeading, FormFailure, PreviewNote } from '../../../components/auth/AuthParts';
import { authErrorMessage } from '../../../components/auth/authErrors';
import { useAuthForm } from '../../../components/auth/useAuthForm';
import { resendCode, signOut, verifyEmail } from '../../../lib/auth';
import { useLanguage } from '../../../lib/LanguageContext';
import { usePageTitle } from '../../../lib/usePageTitle';
import { useSession } from '../../../lib/useSession';

// The second step of joining: the 6-digit code sent to the address. Onboarding stays closed until it is entered.
export default function VerifyEmailPage() {
  usePageTitle('acc.verify.title');
  const { t } = useLanguage();
  const router = useRouter();
  const { status, user } = useSession();
  const [note, setNote] = useState(null); // { tone, text } after "send a new code"
  const form = useAuthForm({
    initial: { code: '' },
    validate: (v) => (/^\d{6}$/.test(v.code.trim()) ? {} : { code: t('acc.err.code') }),
    onSubmit: async (v) => {
      const next = await verifyEmail({ code: v.code.trim() });
      router.push(next.next);
    },
  });

  useEffect(() => {
    if (status !== 'ready') return;
    if (!user) router.replace('/login');
    else if (user.emailVerified) router.replace(user.next);
  }, [status, user, router]);

  const resend = () => {
    setNote(null);
    resendCode().then(
      () => setNote({ tone: 'success', text: t('acc.verify.resent') }),
      (error) => setNote({ tone: 'danger', text: authErrorMessage(error, t) }),
    );
  };

  if (!user || user.emailVerified) return <AuthHeading title={t('acc.verify.title')} />;

  return (
    <>
      <AuthHeading title={t('acc.verify.title')} lead={t('acc.verify.lead', { email: user.email })} />
      <form className="auth-form" noValidate onSubmit={form.submit}>
        <FormFailure failure={form.failure} />
        {note ? <Alert tone={note.tone}>{note.text}</Alert> : null}
        <Field
          name="code" size="lg" label={t('acc.verify.code')} value={form.values.code} onChange={form.change('code')} error={form.errors.code}
          required autoComplete="one-time-code" inputMode="numeric" maxLength={6} controlClassName="code-input"
        />
        <Button type="submit" size="lg" block loading={form.busy}>{form.busy ? t('auth.wait') : t('acc.verify.submit')}</Button>
        <Button variant="ghost" block onClick={resend}>{t('acc.verify.resend')}</Button>
      </form>
      <PreviewNote />
      <p className="auth-alt">
        <button type="button" className="text-link link-button" onClick={() => signOut().then(() => router.push('/signup'), () => {})}>{t('acc.verify.other')}</button>
      </p>
    </>
  );
}
