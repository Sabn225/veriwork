'use client';
import Field from '../../Field';
import Icon from '../../ui/Icon';
import { useStepForm } from '../useStepForm';
import StepFrame, { useFieldProps } from './StepFrame';
import { useLanguage } from '../../../lib/LanguageContext';

const today = () => new Date().toISOString().slice(0, 10);

export default function PersonalStep({ ob, onSaved, onBack }) {
  const { t } = useLanguage();
  const form = useStepForm({ step: 'personal', initial: { dob: '', phone: '', address: '', city: '', postalCode: '', ...ob.data.personal }, onSaved });
  const field = useFieldProps(form);

  return (
    <StepFrame failure={form.failure} busy={form.busy} onSubmit={form.submit} onBack={onBack}>
      <p className="ob-note"><Icon name="lock" />{t('acc.pd.private')}</p>
      <div className="field-row">
        <Field {...field('dob')} type="date" max={today()} label={t('acc.pd.dob')} hint={t('acc.pd.dobHint')} autoComplete="bday" />
        <Field {...field('phone')} type="tel" inputMode="tel" label={t('acc.pd.phone')} hint={t('acc.pd.phoneHint')} autoComplete="tel" />
      </div>
      <Field {...field('address')} label={t('acc.pd.address')} autoComplete="street-address" maxLength={200} />
      <div className="field-row">
        <Field {...field('city')} label={t('acc.pd.city')} autoComplete="address-level2" maxLength={80} />
        <Field {...field('postalCode')} required={false} optional label={t('acc.pd.postal')} autoComplete="postal-code" maxLength={20} />
      </div>
    </StepFrame>
  );
}
