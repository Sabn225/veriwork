'use client';
import Link from 'next/link';
import Icon from '../ui/Icon';
import { useLanguage } from '../../lib/LanguageContext';
import { useSession } from '../../lib/useSession';

// Where the signed-in account stands: email not verified, registration unfinished, in review or refused. Nothing once verified.
export default function AccountBanner() {
  const { t } = useLanguage();
  const { user } = useSession();
  if (!user || (user.emailVerified && user.status === 'verified')) return null;
  const open = user.status === 'incomplete' || user.status === 'changes_requested';
  const message = user.emailVerified ? t(`acc.banner.${user.status}`) : t('acc.err.unverified');
  const action = !user.emailVerified ? t('acc.verify.submit') : t(open ? 'acc.banner.continue' : 'acc.banner.view');
  return (
    <section className="app-account" data-status={user.status} aria-label={t('app.account')}>
      <Icon name={open || !user.emailVerified ? 'alert' : 'hourglass'} />
      <p>{message}</p>
      <Link href={user.emailVerified ? '/onboarding' : '/verify-email'}>{action}</Link>
    </section>
  );
}
