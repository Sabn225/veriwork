'use client';
import Link from 'next/link';
import { useEffect, useRef } from 'react';
import Alert from '../ui/Alert';
import Icon from '../ui/Icon';
import { useLanguage } from '../../lib/LanguageContext';
import { useSession } from '../../lib/useSession';

// Title and one-line intro at the top of every auth screen.
export function AuthHeading({ title, lead }) {
  return (
    <header className="auth-head">
      <h1 className="auth-title">{title}</h1>
      {lead ? <p className="auth-lead">{lead}</p> : null}
    </header>
  );
}

// The message above a form: the validation summary, or what lib/auth.js answered.
// "Not connected" describes this preview rather than a mistake by the person, so it is a warning, not an error.
// action: optional node shown after the message (for example a link to request a new reset link).
export function FormFailure({ failure, action }) {
  if (!failure) return null;
  const tone = failure.code === 'NOT_CONNECTED' ? 'warning' : 'danger';
  return (
    <Alert tone={tone}>
      {failure.message}
      {action ? <> {action}</> : null}
    </Alert>
  );
}

// Says plainly what this installation can and cannot do yet:
//   no account service configured → nothing will be created, offer the sample workspace instead;
//   console mailer (development)  → codes and links appear in the server terminal, not in an inbox.
export function PreviewNote() {
  const { t } = useLanguage();
  const { status, connected, devMail } = useSession();
  if (status !== 'ready' || (connected && !devMail)) return null;
  return (
    <p className="auth-note">
      <Icon name="info" />
      <span>
        {connected ? t('acc.devMail') : <>{t('auth.previewNote')} <Link href="/dashboard">{t('auth.previewLink')}</Link></>}
      </span>
    </p>
  );
}

// Someone already signed in who opens a sign-up or log-in screen is offered the way onward instead of being redirected unasked.
export function SignedInNote() {
  const { t } = useLanguage();
  const { user } = useSession();
  if (!user) return null;
  return (
    <p className="auth-note">
      <Icon name="user-check" />
      <span>{t('acc.signedInAs', { email: user.email })} <Link href={user.next}>{t('acc.continue')}</Link></span>
    </p>
  );
}

// Shown in place of a form once lib/auth.js has really succeeded. The form it replaces held the focus, so focus moves here.
export function AuthDone({ children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <div className="auth-done" ref={ref} tabIndex={-1}>{children}</div>;
}
