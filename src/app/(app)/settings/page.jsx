'use client';
import { Suspense, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import './settings.css';
import Alert from '../../../components/ui/Alert';
import Button from '../../../components/ui/Button';
import Modal from '../../../components/ui/Modal';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import Switch from '../../../components/ui/Switch';
import Tabs, { panelId, tabId } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/Toast';
import Field from '../../../components/Field';
import { Icon, PageHeader, Section } from '../../../components/app/Common';
import { useApp } from '../../../components/app/AppState';
import { useUrlParams } from '../../../components/app/useUrlParams';
import { authErrorMessage } from '../../../components/auth/authErrors';
import { useNames } from '../../../components/account/intl';
import { changePassword, deleteAccount } from '../../../lib/auth';
import { useSession } from '../../../lib/useSession';
import { useLanguage } from '../../../lib/LanguageContext';
import { loc } from '../../../lib/sampleApp';
import { usePageTitle } from '../../../lib/usePageTitle';

const TABS = [
  { id: 'account', icon: 'user' },
  { id: 'appearance', icon: 'palette' },
  { id: 'notifications', icon: 'bell' },
  { id: 'privacy', icon: 'lock' },
  { id: 'security', icon: 'shield' },
];
const NOTIFICATION_KEYS = ['matches', 'applications', 'verification', 'news'];
const PRIVACY_KEYS = ['publicProfile', 'showSelfDeclared', 'showEmail'];

// What went wrong when changing the password or deleting the account.
const accountError = (error, t, notConnectedKey) => {
  if (error?.code === 'NOT_CONNECTED') return t(notConnectedKey);
  if (error?.code === 'INVALID_CREDENTIALS') return t('acc.err.password');
  return authErrorMessage(error, t);
};

export default function SettingsPage() {
  return (
    <Suspense fallback={<SettingsSkeleton />}>
      <SettingsView />
    </Suspense>
  );
}

function SettingsSkeleton() {
  const { t } = useLanguage();
  return (
    <div className="app-page" aria-busy="true">
      <PageHeader title={t('set.title')} lead={t('set.lead')} />
      <SkeletonCard lines={4} />
    </div>
  );
}

function SettingsView() {
  const { t } = useLanguage();
  usePageTitle('app.nav.settings');
  const signedIn = Boolean(useSession().user);
  const [params, setParams] = useUrlParams();
  const requested = params.get('tab');
  const tab = TABS.some((item) => item.id === requested) ? requested : 'account';
  const tabs = TABS.map((item) => ({ ...item, label: t(`set.tab.${item.id}`) }));

  return (
    <div className="app-page">
      <PageHeader title={t('set.title')} lead={t('set.lead')} />
      <p className="hint-box"><Icon name="info" />{t(signedIn ? 'acc.set.note' : 'set.sampleNote')}</p>

      <div className="set-layout">
        <Tabs idPrefix="set" label={t('set.tabs')} tabs={tabs} value={tab} onChange={(id) => setParams({ tab: id === 'account' ? '' : id })} vertical className="set-tabs" />
        <div role="tabpanel" id={panelId('set', tab)} aria-labelledby={tabId('set', tab)} tabIndex={-1} className="set-panel">
          {tab === 'account' ? <AccountTab /> : null}
          {tab === 'appearance' ? <AppearanceTab /> : null}
          {tab === 'notifications' ? <SwitchTab id="notifications" group="notifications" keys={NOTIFICATION_KEYS} keyPrefix="set.notify" note="set.notifications.note" /> : null}
          {tab === 'privacy' ? <SwitchTab id="privacy" group="privacy" keys={PRIVACY_KEYS} keyPrefix="set.privacy" note="set.privacy.note" /> : null}
          {tab === 'security' ? <SecurityTab /> : null}
        </div>
      </div>
    </div>
  );
}

// ---- Account ----------------------------------------------------------------------------------------------------

function AccountTab() {
  const { t, language } = useLanguage();
  const toast = useToast();
  const { state, dispatch } = useApp();
  const { user } = state;
  const account = useSession().user;
  const names = useNames();
  const [dialog, setDialog] = useState(null); // 'reset' | 'delete' | null

  const reset = () => {
    dispatch({ type: 'reset' });
    setDialog(null);
    toast.success(t('set.reset.done'));
  };

  return (
    <>
      {account ? (
        <Section
          id="account"
          title={t('set.account.title')}
          actions={<Button href="/onboarding" variant="outline" size="sm" icon="id-card">{t('acc.set.registration')}</Button>}
        >
          <dl className="set-facts">
            <div><dt>{t('set.account.name')}</dt><dd dir="auto">{account.name}</dd></div>
            <div><dt>{t('set.account.email')}</dt><dd className="ltr">{account.email}</dd></div>
            {account.companyName ? <div><dt>{t('acc.companyName')}</dt><dd dir="auto">{account.companyName}</dd></div> : null}
            <div><dt>{t('acc.join.type')}</dt><dd>{t(`acc.role.${account.role}`)}</dd></div>
            <div><dt>{t(account.role === 'business' ? 'acc.countryBusiness' : 'acc.country')}</dt><dd>{names.country(account.country)}</dd></div>
            <div><dt>{t('acc.set.verification')}</dt><dd>{t(`acc.status.${account.status}`)}</dd></div>
          </dl>
        </Section>
      ) : (
        <Section
          id="account"
          title={t('set.account.title')}
          lead={t('set.account.lead')}
          actions={<Button href="/profile" variant="outline" size="sm" icon="edit">{t('set.account.edit')}</Button>}
        >
          <dl className="set-facts">
            <div><dt>{t('set.account.name')}</dt><dd>{user.name}</dd></div>
            <div><dt>{t('set.account.email')}</dt><dd>{user.email}</dd></div>
            <div><dt>{t('set.account.location')}</dt><dd>{loc(user.location, language) || '—'}</dd></div>
          </dl>
          <p className="set-note"><Icon name="info" />{t('set.account.emailNote')}</p>
        </Section>
      )}

      <Section id="danger" title={t('set.danger.title')} lead={t('set.danger.lead')} className="set-danger">
        <ul className="set-rows">
          <li className="set-row set-row-stack">
            <div className="set-row-copy">
              <p className="set-row-title">{t('set.reset.title')}</p>
              <p className="set-row-text">{t('set.reset.text')}</p>
            </div>
            <Button variant="outline" icon="refresh" onClick={() => setDialog('reset')}>{t('set.reset.button')}</Button>
          </li>
          <li className="set-row set-row-stack">
            <div className="set-row-copy">
              <p className="set-row-title">{t('set.delete.title')}</p>
              <p className="set-row-text">{t('set.delete.text')}</p>
            </div>
            <Button variant="danger-outline" icon="trash" onClick={() => setDialog('delete')}>{t('set.delete.button')}</Button>
          </li>
        </ul>
      </Section>

      <Modal
        open={dialog === 'reset'}
        onClose={() => setDialog(null)}
        role="alertdialog"
        size="sm"
        title={t('set.reset.confirmTitle')}
        description={t('set.reset.confirmText')}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setDialog(null)} data-autofocus>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={reset}>{t('set.reset.confirm')}</Button>
          </>
        )}
      />
      {dialog === 'delete' ? <DeleteAccountDialog onClose={() => setDialog(null)} /> : null}
    </>
  );
}

// Mounted only while open, so the password and any error start clean each time.
function DeleteAccountDialog({ onClose }) {
  const { t } = useLanguage();
  const toast = useToast();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!password) { setFieldError(t('form.required')); return; }
    setFieldError('');
    setFailure('');
    setBusy(true);
    try {
      await deleteAccount({ password });
      toast.success(t('set.delete.done'));
      onClose();
      router.replace('/');
    } catch (error) {
      setFailure(accountError(error, t, 'set.delete.notConnected'));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={t('set.delete.confirmTitle')}
      description={t('set.delete.confirmText')}
      onSubmit={submit}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="danger" loading={busy}>{t('set.delete.confirm')}</Button>
        </>
      )}
    >
      <div className="stack-sm">
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <Field
          label={t('set.delete.password')}
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); if (fieldError) setFieldError(''); }}
          error={fieldError}
          required
          controlProps={{ 'data-autofocus': true }}
        />
      </div>
    </Modal>
  );
}

// ---- Appearance -------------------------------------------------------------------------------------------------

function OptionGroup({ name, label, value, onChange, options }) {
  return (
    <div className="options" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <label key={option.value} className="option">
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span className="set-option-copy">
            <span className="set-option-title" lang={option.lang}>{option.label}</span>
            {option.text ? <span className="set-option-text">{option.text}</span> : null}
          </span>
        </label>
      ))}
    </div>
  );
}

function AppearanceTab() {
  const { t, LANGUAGES } = useLanguage();
  const { themePreference, setThemePreference, language, setLanguage, sidebar } = useApp();
  const themeOptions = ['light', 'dark', 'system'].map((id) => ({ value: id, label: t(`set.theme.${id}`), text: t(`set.theme.${id}Text`) }));
  const languageOptions = LANGUAGES.map((l) => ({ value: l.code, label: l.name, lang: l.code }));
  const sidebarOptions = ['expanded', 'collapsed'].map((id) => ({ value: id, label: t(`set.sidebar.${id}`), text: t(`set.sidebar.${id}Text`) }));

  return (
    <Section id="appearance" title={t('set.appearance.title')} lead={t('set.appearance.lead')}>
      <div className="set-group">
        <h3 className="set-group-title">{t('set.theme.title')}</h3>
        <OptionGroup name="theme" label={t('set.theme.title')} value={themePreference} onChange={setThemePreference} options={themeOptions} />
      </div>
      <div className="set-group">
        <h3 className="set-group-title">{t('set.language.title')}</h3>
        <p className="set-group-lead">{t('set.language.lead')}</p>
        <OptionGroup name="language" label={t('set.language.title')} value={language} onChange={setLanguage} options={languageOptions} />
      </div>
      <div className="set-group">
        <h3 className="set-group-title">{t('set.sidebar.title')}</h3>
        <p className="set-group-lead">{t('set.sidebar.lead')}</p>
        <OptionGroup
          name="sidebar"
          label={t('set.sidebar.title')}
          value={sidebar.collapsed ? 'collapsed' : 'expanded'}
          onChange={(id) => sidebar.setCollapsed(id === 'collapsed')}
          options={sidebarOptions}
        />
      </div>
    </Section>
  );
}

// ---- Notifications and Privacy (a list of switches kept in AppState) --------------------------------------------

function SwitchTab({ id, group, keys, keyPrefix, note }) {
  const { t } = useLanguage();
  const { state, dispatch } = useApp();
  return (
    <Section id={id} title={t(`set.${id}.title`)} lead={t(`set.${id}.lead`)}>
      <p className="hint-box" style={{ marginBottom: 20 }}><Icon name="info" />{t(note)}</p>
      <ul className="set-rows">
        {keys.map((key) => {
          const labelId = `set-${group}-${key}`;
          return (
            <li key={key} className="set-row">
              <div className="set-row-copy">
                <p id={labelId} className="set-row-title">{t(`${keyPrefix}.${key}`)}</p>
                <p id={`${labelId}-text`} className="set-row-text">{t(`${keyPrefix}.${key}Text`)}</p>
              </div>
              <Switch
                checked={Boolean(state.prefs[group][key])}
                onChange={(value) => dispatch({ type: 'pref', group, key, value })}
                labelledBy={labelId}
                describedBy={`${labelId}-text`}
              />
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

// ---- Security ---------------------------------------------------------------------------------------------------

function SecurityTab() {
  const { t } = useLanguage();
  const toast = useToast();
  const form = useRef(null);
  const [values, setValues] = useState({ current: '', next: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);

  const set = (name) => (event) => {
    setValues((prev) => ({ ...prev, [name]: event.target.value }));
    if (errors[name]) setErrors((prev) => ({ ...prev, [name]: '' }));
  };

  const submit = async (event) => {
    event.preventDefault();
    const next = {};
    if (!values.current) next.current = t('form.required');
    if (values.next.length < 8) next.next = t('err.passwordShort');
    if (values.confirm !== values.next || !values.confirm) next.confirm = t('err.passwordMatch');
    setFailure('');
    setErrors(next);
    if (Object.keys(next).length) {
      requestAnimationFrame(() => { const bad = form.current && form.current.querySelector('[aria-invalid="true"]'); if (bad) bad.focus(); });
      return;
    }
    setBusy(true);
    try {
      await changePassword({ currentPassword: values.current, newPassword: values.next });
      setValues({ current: '', next: '', confirm: '' });
      toast.success(t('set.password.done'));
    } catch (error) {
      setFailure(accountError(error, t, 'set.password.notConnected'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section id="security" title={t('set.security.title')} lead={t('set.security.lead')}>
      <form ref={form} className="set-form" onSubmit={submit} noValidate>
        {failure ? <Alert tone="danger">{failure}</Alert> : null}
        <Field label={t('set.password.current')} name="currentPassword" type="password" autoComplete="current-password" value={values.current} onChange={set('current')} error={errors.current} required />
        <Field label={t('set.password.new')} name="newPassword" type="password" autoComplete="new-password" value={values.next} onChange={set('next')} error={errors.next} hint={t('set.password.hint')} strength required />
        <Field label={t('set.password.confirm')} name="confirmPassword" type="password" autoComplete="new-password" value={values.confirm} onChange={set('confirm')} error={errors.confirm} required />
        <div className="set-actions">
          <Button type="submit" loading={busy}>{t('set.password.submit')}</Button>
        </div>
      </form>
    </Section>
  );
}
