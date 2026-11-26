'use client';
import Icon from '../../ui/Icon';
import Field from '../../Field';
import { ChoiceCards } from '../inputs';
import { useStepForm } from '../useStepForm';
import StepFrame, { useFieldProps } from './StepFrame';
import { billingMethods } from '../../../lib/accounts/rules';
import { useLanguage } from '../../../lib/LanguageContext';

const ICONS = { bank: 'banknote', card: 'scan', paypal: 'send' };

export default function BillingStep({ ob, user, onSaved, onBack }) {
  const { t } = useLanguage();
  const company = ob.data.company;
  const methods = billingMethods(ob.country);
  const form = useStepForm({
    step: 'billing',
    context: { country: ob.country },
    initial: {
      method: methods[0], billingEmail: user.email, invoiceName: company?.legalName || ob.companyName,
      invoiceAddress: company ? `${company.address}, ${company.city}` : '', ...ob.data.billing,
    },
    onSaved,
  });
  const field = useFieldProps(form);

  return (
    <StepFrame lead={t('acc.bill.lead')} failure={form.failure} busy={form.busy} onSubmit={form.submit} onBack={onBack}>
      <ChoiceCards
        name="method" legend={t('acc.bill.method')} value={form.values.method} onChange={(v) => form.set('method', v)} error={form.errors.method ? t(form.errors.method) : ''}
        options={methods.map((v) => ({ value: v, icon: ICONS[v], label: t(`acc.bill.m.${v}`), text: t(`acc.bill.m.${v}Text`) }))}
      />
      <Field {...field('billingEmail')} type="email" inputMode="email" label={t('acc.bill.email')} autoComplete="email" />
      <Field {...field('invoiceName')} label={t('acc.bill.invoiceName')} maxLength={160} />
      <Field {...field('invoiceAddress')} label={t('acc.bill.invoiceAddress')} maxLength={240} />
      <p className="ob-note"><Icon name="shield-check" />{t('acc.bill.noCard')}</p>
    </StepFrame>
  );
}
