'use client';
import { useRouter } from 'next/navigation';
import Avatar from '../ui/Avatar';
import Dropdown, { DropdownItem, DropdownSeparator } from '../ui/Dropdown';
import Icon from '../ui/Icon';
import { useToast } from '../ui/Toast';
import { signOut } from '../../lib/auth';
import { useLanguage } from '../../lib/LanguageContext';
import { loc } from '../../lib/sampleApp';
import { useApp } from './AppState';
import { useSession } from '../../lib/useSession';

// Account menu in the header. A signed-in person sees their own name and the screens of their account type; a visitor of the
// sample workspace sees the sample person and a way to log in.
export default function UserMenu() {
  const { t, language } = useLanguage();
  const { state } = useApp();
  const router = useRouter();
  const toast = useToast();
  const { user, status } = useSession();
  const name = user ? user.name : state.user.name;
  const email = user ? user.email : state.user.email;
  const detail = user ? (user.companyName || t(`acc.role.${user.role}`)) : loc(state.user.headline, language);
  const photo = user ? '' : state.photoUrl;
  const business = user?.role === 'business';

  const logout = async () => {
    try {
      await signOut();
      router.push('/login');
    } catch (e) {
      toast.error(t('err.generic'));
    }
  };

  return (
    <Dropdown
      align="end"
      panelClassName="user-panel"
      trigger={({ props }) => (
        <button {...props} type="button" className="user-btn" aria-label={`${t('app.account')}: ${name}`}>
          <Avatar name={name} src={photo} size={36} />
          <span className="user-btn-name">{name}</span>
          <Icon name="chevron-down" className="user-btn-chevron" />
        </button>
      )}
    >
      {() => (
        <>
          <div className="user-card">
            <Avatar name={name} src={photo} size={44} />
            <div className="user-card-copy">
              <p className="user-card-name">{name}</p>
              <p className="user-card-mail">{email}</p>
              <p className="user-card-role">{detail}</p>
            </div>
          </div>
          <DropdownSeparator />
          {business ? null : <DropdownItem href="/profile" icon="user" title={t('app.nav.profile')} />}
          {business ? null : <DropdownItem href="/trust" icon="shield-check" title={t('app.nav.trust')} />}
          <DropdownItem href="/settings" icon="settings" title={t('app.nav.settings')} />
          <DropdownSeparator />
          <DropdownItem href="/" icon="globe" title={t('app.nav.website')} />
          {status === 'ready' && !user
            ? <DropdownItem href="/login" icon="log-in" title={t('auth.login')} />
            : <DropdownItem icon="logout" tone="danger" title={t('app.logout')} onSelect={logout} />}
        </>
      )}
    </Dropdown>
  );
}
