'use client';
import Icon from '../../ui/Icon';
import Field from '../../Field';
import CheckField from '../CheckField';
import { ChoiceCards } from '../inputs';
import { useStepForm } from '../useStepForm';
import StepFrame, { useFieldProps } from './StepFrame';
import { VN_BANKS } from '../../../lib/accounts/rules';
import { useLanguage } from '../../../lib/LanguageContext';

const ICONS = { bank: 'banknote', paypal: 'send', payoneer: 'globe', btc: 'lock' };
// Vietnamese banks print account holder names in capitals without accents.
const bankStyle = (name) => name.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toUpperCase();

export default function PayoutStep({ ob, user, onSaved, onBack }) {
  const { t } = useLanguage();
  const saved = ob.data.payout;
  const vietnam = ob.country === 'VN';
  const legalName = ob.data.identity?.legalName || '';
  const form = useStepForm({
    step: 'payout',
    context: { country: ob.country, legalName, btcEnabled: ob.payoutMethods.includes('btc') },
    initial: {
      method: ob.payoutMethods[0], bankCode: '', bankName: '', swift: '', accountNumber: '', holderName: vietnam ? bankStyle(legalName) : legalName,
      paypalEmail: '', payoneerEmail: '', btcAddress: '', btcRisk: false, ...saved, masked: undefined,
    },
    savedSecrets: (v) => saved?.method === v.method,
    onSaved,
  });
  const field = useFieldProps(form);
  const { method } = form.values;
  // a saved account number or address is shown masked; leaving the field empty keeps it
  const secret = (name, extra) => {
    const masked = saved?.method === method ? saved.masked?.[name] : '';
    return { ...field(name), required: !masked, hint: masked ? t('acc.id.saved', { value: masked }) : extra?.hint, controlClassName: 'ltr', autoComplete: 'off', spellCheck: false, ...extra, ...(masked ? { hint: t('acc.id.saved', { value: masked }) } : {}) };
  };

  return (
    <StepFrame lead={t('acc.pay.lead')} failure={form.failure} busy={form.busy} onSubmit={form.submit} onBack={onBack}>
      <ChoiceCards
        name="method" legend={t('acc.pay.method')} columns={1} value={method} onChange={(v) => form.set('method', v)}
        error={form.errors.method ? t(form.errors.method) : ''}
        options={ob.payoutMethods.map((v, i) => ({ value: v, icon: ICONS[v], label: t(`acc.pay.m.${v}`), text: t(`acc.pay.m.${v}Text`), badge: i === 0 ? t('acc.pay.recommended') : null }))}
      />
      {method === 'bank' ? (
        <>
          {vietnam ? (
            <Field {...field('bankCode')} as="select" label={t('acc.pay.bank')} options={[{ value: '', label: t('acc.select') }, ...VN_BANKS.map(([value, label]) => ({ value, label }))]} />
          ) : (
            <div className="field-row">
              <Field {...field('bankName')} label={t('acc.pay.bankName')} maxLength={100} />
              <Field {...field('swift')} label={t('acc.pay.swift')} maxLength={11} controlClassName="ltr" />
            </div>
          )}
          <div className="field-row">
            <Field {...secret('accountNumber', { inputMode: vietnam ? 'numeric' : 'text', maxLength: 42 })} label={t(vietnam ? 'acc.pay.accountVN' : 'acc.pay.account')} />
            <Field {...field('holderName')} label={t('acc.pay.holder')} hint={t('acc.pay.holderHint')} maxLength={120} />
          </div>
        </>
      ) : null}
      {method === 'paypal' ? <Field {...secret('paypalEmail', { type: 'email', inputMode: 'email' })} label={t('acc.pay.paypalEmail')} /> : null}
      {method === 'payoneer' ? <Field {...secret('payoneerEmail', { type: 'email', inputMode: 'email' })} label={t('acc.pay.payoneerEmail')} /> : null}
      {method === 'btc' ? (
        <>
          <Field {...secret('btcAddress', { maxLength: 90 })} label={t('acc.pay.btcAddress')} />
          <CheckField name="btcRisk" required checked={form.values.btcRisk} onChange={form.change('btcRisk')} error={form.errors.btcRisk ? t(form.errors.btcRisk) : ''}>{t('acc.pay.btcRisk')}</CheckField>
        </>
      ) : null}
      <p className="ob-note"><Icon name="shield-check" />{t('acc.pay.noCard')}</p>
    </StepFrame>
  );
}
