'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import Button from '../../../components/ui/Button';
import Icon from '../../../components/ui/Icon';
import { AuthHeading, PreviewNote, SignedInNote } from '../../../components/auth/AuthParts';
import { ROLES } from '../../../lib/accounts/rules';
import { useLanguage } from '../../../lib/LanguageContext';
import { usePageTitle } from '../../../lib/usePageTitle';

const CARDS = { freelancer: { icon: 'user-check', key: 'freelancer', button: 'acc.join.asFreelancer' }, business: { icon: 'building', key: 'business', button: 'acc.join.asBusiness' } };

// Step one of joining: choose the account type. Each type then gets its own form and its own registration steps.
export default function JoinPage() {
  usePageTitle('acc.join.title');
  const { t } = useLanguage();
  const router = useRouter();
  const [role, setRole] = useState('');

  return (
    <>
      <AuthHeading title={t('acc.join.title')} lead={t('acc.join.lead')} />
      <SignedInNote />

      <form
        className="auth-form"
        onSubmit={(event) => { event.preventDefault(); if (role) router.push(`/signup/${role}`); }}
      >
        <fieldset className="role-cards">
          <legend className="visually-hidden">{t('acc.join.type')}</legend>
          {ROLES.map((value) => (
            <label key={value} className="role-card">
              <input type="radio" name="role" value={value} checked={role === value} onChange={() => setRole(value)} />
              <span className="role-icon" aria-hidden="true"><Icon name={CARDS[value].icon} /></span>
              <span className="role-name">{t(`acc.join.${CARDS[value].key}`)}</span>
              <span className="role-text">{t(`acc.join.${CARDS[value].key}Text`)}</span>
            </label>
          ))}
        </fieldset>
        <Button type="submit" size="lg" block disabled={!role}>{role ? t(CARDS[role].button) : t('acc.join.choose')}</Button>
      </form>

      <PreviewNote />
      <p className="auth-alt">{t('auth.haveAccount')} <Link className="text-link" href="/login">{t('auth.loginSubmit')}</Link></p>
    </>
  );
}
