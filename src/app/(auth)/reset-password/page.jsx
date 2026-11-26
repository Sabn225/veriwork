'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import Alert from '../../../components/ui/Alert';
import Button from '../../../components/ui/Button';
import Field from '../../../components/Field';
import { AuthDone, AuthHeading, FormFailure, PreviewNote } from '../../../components/auth/AuthParts';
import { PASSWORD_MIN } from '../../../components/auth/authErrors';
import { useAuthForm } from '../../../components/auth/useAuthForm';
import { resetPassword } from '../../../lib/auth';
import { useLanguage } from '../../../lib/LanguageContext';
import { usePageTitle } from '../../../lib/usePageTitle';

// The emailed link carries the token as /reset-password?token=…  Without one there is nothing to reset.
function ResetView() {
  usePageTitle('auth.resetTitle');
  const { t } = useLanguage();
  const token = useSearchParams().get('token') || '';
  const [done, setDone] = useState(false);
  const form = useAuthForm({
    initial: { password: '', confirm: '' },
    validate: (v) => ({
      ...(v.password.length >= PASSWORD_MIN ? {} : { password: t('err.passwordShort') }),
      ...(!v.confirm ? { confirm: t('form.required') } : v.confirm !== v.password ? { confirm: t('err.passwordMatch') } : {}),
    }),
    onSubmit: async (v) => {
      await resetPassword({ token, password: v.password });
      setDone(true);
    },
  });

  if (!token) {
    return (
      <>
        <AuthHeading title={t('auth.resetTitle')} />
        <div className="auth-form">
          <Alert tone="warning">{t('auth.resetNoToken')}</Alert>
          <Button href="/forgot-password" size="lg" block>{t('auth.requestNew')}</Button>
        </div>
      </>
    );
  }

  if (done) {
    return (
      <>
        <AuthHeading title={t('auth.resetTitle')} />
        <AuthDone>
          <Alert tone="success">{t('auth.resetDone')}</Alert>
          <Button href="/login" size="lg" block>{t('auth.loginSubmit')}</Button>
        </AuthDone>
      </>
    );
  }

  return (
    <>
      <AuthHeading title={t('auth.resetTitle')} lead={t('auth.resetLead')} />
      <form className="auth-form" noValidate onSubmit={form.submit}>
        <FormFailure
          failure={form.failure}
          action={form.failure && form.failure.code === 'INVALID_TOKEN' ? <Link className="text-link" href="/forgot-password">{t('auth.requestNew')}</Link> : null}
        />
        <Field
          type="password" name="password" size="lg" icon="lock" label={t('auth.newPassword')} hint={t('auth.passwordHint')} strength
          value={form.values.password} onChange={form.change('password')} error={form.errors.password}
          required autoComplete="new-password"
        />
        <Field
          type="password" name="confirm" size="lg" icon="lock" label={t('auth.confirmPassword')}
          value={form.values.confirm} onChange={form.change('confirm')} error={form.errors.confirm}
          required autoComplete="new-password"
        />
        <Button type="submit" size="lg" block loading={form.busy}>{form.busy ? t('auth.wait') : t('auth.resetSubmit')}</Button>
      </form>
      <PreviewNote />
      <p className="auth-alt"><Link className="text-link" href="/login">{t('auth.backToLogin')}</Link></p>
    </>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={null}>
      <ResetView />
    </Suspense>
  );
}
