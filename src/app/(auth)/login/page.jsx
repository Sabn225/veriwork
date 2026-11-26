'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Button from '../../../components/ui/Button';
import Field from '../../../components/Field';
import { AuthHeading, FormFailure, PreviewNote, SignedInNote } from '../../../components/auth/AuthParts';
import { isEmail } from '../../../components/auth/authErrors';
import { useAuthForm } from '../../../components/auth/useAuthForm';
import { signIn } from '../../../lib/auth';
import { useLanguage } from '../../../lib/LanguageContext';
import { usePageTitle } from '../../../lib/usePageTitle';

export default function LoginPage() {
  usePageTitle('auth.loginTitle');
  const { t } = useLanguage();
  const router = useRouter();
  const form = useAuthForm({
    initial: { email: '', password: '' },
    validate: (v) => ({
      ...(isEmail(v.email) ? {} : { email: t('err.email') }),
      ...(v.password ? {} : { password: t('form.required') }),
    }),
    onSubmit: async (v) => {
      // Only a real success continues: to email verification, unfinished registration or the workspace.
      const user = await signIn({ email: v.email.trim(), password: v.password });
      router.push(user.next);
    },
  });

  return (
    <>
      <AuthHeading title={t('auth.loginTitle')} lead={t('auth.loginLead')} />
      <SignedInNote />

      <form className="auth-form" noValidate onSubmit={form.submit}>
        <FormFailure failure={form.failure} />
        <Field
          type="email" name="email" size="lg" icon="mail" label={t('auth.email')} placeholder={t('auth.emailPlaceholder')}
          value={form.values.email} onChange={form.change('email')} error={form.errors.email}
          required autoComplete="email" inputMode="email"
        />
        <Field
          type="password" name="password" size="lg" icon="lock" label={t('auth.password')}
          value={form.values.password} onChange={form.change('password')} error={form.errors.password}
          required autoComplete="current-password"
        />
        <div className="auth-row"><Link className="text-link" href="/forgot-password">{t('auth.forgot')}</Link></div>
        <Button type="submit" size="lg" block loading={form.busy}>{form.busy ? t('auth.wait') : t('auth.loginSubmit')}</Button>
      </form>

      <PreviewNote />
      <p className="auth-alt">{t('auth.noAccount')} <Link className="text-link" href="/signup">{t('auth.signupLink')}</Link></p>
    </>
  );
}
