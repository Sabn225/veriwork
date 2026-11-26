'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Field from '../Field';
import CheckField from '../account/CheckField';
import { AuthHeading, FormFailure, PreviewNote, SignedInNote } from './AuthParts';
import { useAuthForm } from './useAuthForm';
import { useCountryOptions } from '../account/intl';
import { validateSignup } from '../../lib/accounts/rules';
import { signUp } from '../../lib/auth';
import { useLanguage } from '../../lib/LanguageContext';
import { usePageTitle } from '../../lib/usePageTitle';

// Account creation. Freelancers give their own name; businesses also name the company and are asked for a work email.
// The server (lib/server/accounts.js) runs the same validateSignup before anything is created.
export default function SignupForm({ role }) {
  const business = role === 'business';
  const titleKey = business ? 'acc.signup.businessTitle' : 'acc.signup.freelancerTitle';
  usePageTitle(titleKey);
  const { t } = useLanguage();
  const router = useRouter();
  const countries = useCountryOptions();
  const form = useAuthForm({
    initial: { firstName: '', lastName: '', companyName: '', email: '', password: '', country: '', acceptTerms: false, marketing: false },
    validate: (v) => Object.fromEntries(Object.entries(validateSignup(role, v)).map(([field, key]) => [field, t(key)])),
    onSubmit: async (v) => {
      const user = await signUp({ ...v, role, email: v.email.trim() });
      router.push(user.next);
    },
  });
  const field = (name, extra) => ({ name, size: 'lg', value: form.values[name], onChange: form.change(name), error: form.errors[name], required: true, ...extra });

  return (
    <>
      <AuthHeading title={t(titleKey)} lead={t(business ? 'acc.signup.businessLead' : 'acc.signup.freelancerLead')} />
      <p className="auth-switch"><Link className="text-link" href="/signup"><Icon name="arrow-left" />{t('acc.join.change')}</Link></p>
      <SignedInNote />

      <form className="auth-form" noValidate onSubmit={form.submit}>
        <FormFailure failure={form.failure} />
        {business ? <Field {...field('companyName')} icon="building" label={t('acc.companyName')} autoComplete="organization" /> : null}
        <div className="field-row">
          <Field {...field('firstName')} label={t('acc.firstName')} autoComplete="given-name" />
          <Field {...field('lastName')} label={t('acc.lastName')} autoComplete="family-name" />
        </div>
        <Field {...field('email')} type="email" icon="mail" label={t(business ? 'acc.workEmail' : 'auth.email')} placeholder={t('auth.emailPlaceholder')} autoComplete="email" inputMode="email" />
        <Field {...field('password')} type="password" icon="lock" label={t('auth.password')} hint={t('auth.passwordHint')} strength autoComplete="new-password" />
        <Field {...field('country')} as="select" label={t(business ? 'acc.countryBusiness' : 'acc.country')} options={[{ value: '', label: t('acc.select') }, ...countries]} autoComplete="country" />
        <div className="checks">
          <CheckField name="acceptTerms" checked={form.values.acceptTerms} onChange={form.change('acceptTerms')} error={form.errors.acceptTerms} required>{t('acc.acceptTerms')}</CheckField>
          <CheckField name="marketing" checked={form.values.marketing} onChange={form.change('marketing')}>{t('acc.marketing')}</CheckField>
        </div>
        <Button type="submit" size="lg" block loading={form.busy}>{form.busy ? t('auth.wait') : t('auth.signupSubmit')}</Button>
      </form>

      <PreviewNote />
      <p className="auth-alt">{t('auth.haveAccount')} <Link className="text-link" href="/login">{t('auth.loginSubmit')}</Link></p>
    </>
  );
}
