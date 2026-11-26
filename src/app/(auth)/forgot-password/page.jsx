'use client';
import Link from 'next/link';
import { useState } from 'react';
import Alert from '../../../components/ui/Alert';
import Button from '../../../components/ui/Button';
import Field from '../../../components/Field';
import { AuthDone, AuthHeading, FormFailure, PreviewNote } from '../../../components/auth/AuthParts';
import { isEmail } from '../../../components/auth/authErrors';
import { useAuthForm } from '../../../components/auth/useAuthForm';
import { requestPasswordReset } from '../../../lib/auth';
import { useLanguage } from '../../../lib/LanguageContext';
import { usePageTitle } from '../../../lib/usePageTitle';

export default function ForgotPasswordPage() {
  usePageTitle('auth.forgotTitle');
  const { t } = useLanguage();
  const [sent, setSent] = useState(false);
  const form = useAuthForm({
    initial: { email: '' },
    validate: (v) => (isEmail(v.email) ? {} : { email: t('err.email') }),
    onSubmit: async (v) => {
      await requestPasswordReset({ email: v.email.trim() });
      // Same message whether or not the account exists, so this form cannot be used to find out who has an account.
      setSent(true);
    },
  });

  return (
    <>
      <AuthHeading title={t('auth.forgotTitle')} lead={sent ? null : t('auth.forgotLead')} />

      {sent ? (
        <AuthDone>
          <Alert tone="success">{t('auth.forgotDone')}</Alert>
          <Button href="/login" variant="secondary" size="lg" block>{t('auth.backToLogin')}</Button>
        </AuthDone>
      ) : (
        <>
          <form className="auth-form" noValidate onSubmit={form.submit}>
            <FormFailure failure={form.failure} />
            <Field
              type="email" name="email" size="lg" icon="mail" label={t('auth.email')} placeholder={t('auth.emailPlaceholder')}
              value={form.values.email} onChange={form.change('email')} error={form.errors.email}
              required autoComplete="email" inputMode="email"
            />
            <Button type="submit" size="lg" block loading={form.busy}>{form.busy ? t('auth.wait') : t('auth.forgotSubmit')}</Button>
          </form>
          <PreviewNote />
          <p className="auth-alt">{t('auth.forgotBack')} <Link className="text-link" href="/login">{t('auth.loginSubmit')}</Link></p>
        </>
      )}
    </>
  );
}
