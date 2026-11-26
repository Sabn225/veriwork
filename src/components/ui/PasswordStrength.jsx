'use client';
import { useLanguage } from '../../lib/LanguageContext';

// Rough strength hint for the sign-up / reset / change-password forms: length plus character variety.
// It is only guidance for the person typing, never a security check; the real rules belong on the server.
// level: 0 empty · 1 weak · 2 fair · 3 good · 4 strong
export function scorePassword(value) {
  const pw = String(value || '');
  if (!pw) return 0;
  let points = 0;
  if (pw.length >= 8) points += 1;
  if (pw.length >= 12) points += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) points += 1;
  if (/\d/.test(pw)) points += 1;
  if (/[^A-Za-z0-9]/.test(pw)) points += 1;
  if (pw.length < 8) return 1;
  return Math.min(4, points);
}

export default function PasswordStrength({ value, id }) {
  const { t } = useLanguage();
  const level = scorePassword(value);
  if (!level) return null;
  return (
    <div className="pw-meter" id={id} data-level={level}>
      <div className="pw-bars" aria-hidden="true"><i /><i /><i /><i /></div>
      <p className="pw-label">{t('ui.strength.label')}: {t(`ui.strength.${level}`)}</p>
    </div>
  );
}
