'use client';
import Field from '../../Field';
import { ChoiceCards } from '../inputs';
import { useStepForm } from '../useStepForm';
import StepFrame, { useFieldProps } from './StepFrame';
import { COMPANY_SIZES, ENTITY_TYPES, INDUSTRIES } from '../../../lib/accounts/rules';
import { useLanguage } from '../../../lib/LanguageContext';

const ICONS = { company: 'building', household: 'package', individual: 'user' };

export default function CompanyStep({ ob, onSaved, onBack }) {
  const { t } = useLanguage();
  const form = useStepForm({
    step: 'company',
    context: { country: ob.country },
    initial: { entityType: '', legalName: ob.companyName, tradeName: '', taxCode: '', address: '', city: '', website: '', industry: '', size: '', phone: '', ...ob.data.company },
    onSaved,
  });
  const field = useFieldProps(form);
  const individual = form.values.entityType === 'individual';

  return (
    <StepFrame failure={form.failure} busy={form.busy} onSubmit={form.submit} onBack={onBack}>
      <ChoiceCards
        name="entityType" legend={t('acc.co.entity')} value={form.values.entityType} onChange={(v) => form.set('entityType', v)}
        error={form.errors.entityType ? t(form.errors.entityType) : ''}
        options={ENTITY_TYPES.map((v) => ({ value: v, icon: ICONS[v], label: t(`acc.co.ent.${v}`), text: t(`acc.co.ent.${v}Text`) }))}
      />
      <Field {...field('legalName')} label={t(individual ? 'acc.co.legalNamePerson' : 'acc.co.legalName')} maxLength={160} />
      {individual ? null : (
        <div className="field-row">
          <Field {...field('taxCode')} label={t('acc.co.taxCode')} hint={t(ob.country === 'VN' ? 'acc.co.taxHintVN' : 'acc.co.taxHint')} maxLength={30} controlClassName="ltr" />
          <Field {...field('tradeName')} required={false} optional label={t('acc.co.tradeName')} maxLength={160} />
        </div>
      )}
      <Field {...field('address')} label={t(individual ? 'acc.pd.address' : 'acc.co.address')} autoComplete="street-address" maxLength={200} />
      <div className="field-row">
        <Field {...field('city')} label={t('acc.pd.city')} autoComplete="address-level2" maxLength={80} />
        <Field {...field('phone')} type="tel" inputMode="tel" label={t(individual ? 'acc.pd.phone' : 'acc.co.phone')} hint={t('acc.pd.phoneHint')} autoComplete="tel" />
      </div>
      <div className="field-row">
        <Field {...field('industry')} as="select" label={t('acc.co.industry')} options={[{ value: '', label: t('acc.select') }, ...INDUSTRIES.map((v) => ({ value: v, label: t(`acc.co.ind.${v}`) }))]} />
        {individual ? null : <Field {...field('size')} as="select" label={t('acc.co.size')} options={[{ value: '', label: t('acc.select') }, ...COMPANY_SIZES.map((v) => ({ value: v, label: v }))]} />}
      </div>
      <Field {...field('website')} required={false} optional type="url" inputMode="url" placeholder="https://" label={t('acc.co.website')} />
    </StepFrame>
  );
}
