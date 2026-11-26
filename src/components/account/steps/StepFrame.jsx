'use client';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import { authErrorMessage } from '../../auth/authErrors';
import { useLanguage } from '../../../lib/LanguageContext';

// The form of one step: the error message on top, the fields, then Back and Save.
export default function StepFrame({ lead, failure, busy, onSubmit, onBack, submitLabel, submitDisabled = false, children }) {
  const { t } = useLanguage();
  return (
    <form className="ob-form" noValidate onSubmit={onSubmit}>
      {lead ? <p className="ob-lead">{lead}</p> : null}
      {failure ? <Alert tone="danger">{authErrorMessage(failure, t)}</Alert> : null}
      {children}
      <div className="ob-actions">
        {onBack ? <Button variant="secondary" icon="arrow-left" onClick={onBack}>{t('acc.ob.back')}</Button> : <span />}
        <Button type="submit" loading={busy} disabled={submitDisabled}>{busy ? t('auth.wait') : submitLabel || t('acc.ob.save')}</Button>
      </div>
    </form>
  );
}

// helpers shared by the steps
export const useFieldProps = (form) => {
  const { t } = useLanguage();
  return (name, extra) => ({
    name, value: form.values[name] ?? '', onChange: form.change(name), error: form.errors[name] ? t(form.errors[name]) : '', required: true, ...extra,
  });
};
