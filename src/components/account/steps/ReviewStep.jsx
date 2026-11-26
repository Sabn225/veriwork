'use client';
import { useState } from 'react';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import CheckField from '../CheckField';
import { authErrorMessage } from '../../auth/authErrors';
import { useNames } from '../intl';
import StepFrame from './StepFrame';
import { STEPS, VN_BANKS } from '../../../lib/accounts/rules';
import { submitOnboarding } from '../../../lib/auth';
import { useLanguage } from '../../../lib/LanguageContext';

// [label, value] rows for what is saved in one step. Secret values arrive from the server already masked.
function useRows() {
  const { t, locale } = useLanguage();
  const names = useNames();
  const date = (iso) => (iso ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`)) : '');
  return (step, ob) => {
    const d = ob.data[step];
    if (step === 'documents') return Object.entries(ob.documents).filter(([k]) => k === 'business_license' || k === 'authorization').map(([k, doc]) => [t(`acc.file.${k}`), doc.name]);
    if (!d) return [];
    const m = d.masked || {};
    const rows = {
      profile: () => [
        [t('acc.p.title'), d.title], [t('acc.p.category'), t(`cat.${d.category}`)], [t('acc.p.experience'), t(`acc.p.exp.${d.experience}`)],
        [t('acc.p.skills'), d.skills.join(', ')], [t('acc.p.languages'), d.languages.map((l) => `${names.language(l.code)} (${t(`acc.p.lvl.${l.level}`)})`).join(', ')],
        [t('acc.p.bio'), d.bio], [t('acc.p.rate'), d.rate], [t('acc.p.portfolio'), d.portfolio],
      ],
      personal: () => [[t('acc.pd.dob'), date(d.dob)], [t('acc.pd.phone'), d.phone], [t('acc.pd.address'), [d.address, d.city, d.postalCode].filter(Boolean).join(', ')]],
      company: () => [
        [t('acc.co.entity'), t(`acc.co.ent.${d.entityType}`)], [t('acc.co.legalName'), d.legalName], [t('acc.co.tradeName'), d.entityType === 'individual' ? '' : d.tradeName],
        [t('acc.co.taxCode'), d.entityType === 'individual' ? '' : d.taxCode], [t('acc.co.address'), [d.address, d.city].filter(Boolean).join(', ')],
        [t('acc.co.industry'), t(`acc.co.ind.${d.industry}`)], [t('acc.co.size'), d.entityType === 'individual' ? '' : d.size], [t('acc.co.phone'), d.phone], [t('acc.co.website'), d.website],
      ],
      identity: () => [
        [t('acc.id.legalName'), d.legalName], [t('acc.id.docType'), `${t(`acc.id.doc.${d.docType}`)} · ${names.country(d.idCountry)}`], [t('acc.id.docNumber'), m.docNumber],
        [t('acc.id.expiry'), d.noExpiry && d.docType !== 'passport' ? t('acc.id.noExpiry') : date(d.expiry)],
        [t('acc.id.position'), ob.role === 'business' ? d.position : ''],
        [t('acc.rv.documents'), ['id_front', 'id_back', 'selfie'].filter((k) => ob.documents[k]).map((k) => t(k === 'id_front' && d.docType === 'passport' ? 'acc.file.passport' : `acc.file.${k}`)).join(', ')],
      ],
      payout: () => [
        [t('acc.pay.method'), t(`acc.pay.m.${d.method}`)],
        ...(d.method === 'bank' ? [[t('acc.pay.bank'), VN_BANKS.find(([c]) => c === d.bankCode)?.[1] || d.bankName], [t('acc.pay.swift'), d.swift], [t('acc.pay.account'), m.accountNumber], [t('acc.pay.holder'), d.holderName]] : []),
        [t('acc.pay.paypalEmail'), d.method === 'paypal' ? m.paypalEmail : ''], [t('acc.pay.payoneerEmail'), d.method === 'payoneer' ? m.payoneerEmail : ''], [t('acc.pay.btcAddress'), d.method === 'btc' ? m.btcAddress : ''],
      ],
      billing: () => [[t('acc.bill.method'), t(`acc.bill.m.${d.method}`)], [t('acc.bill.email'), d.billingEmail], [t('acc.bill.invoiceName'), d.invoiceName], [t('acc.bill.invoiceAddress'), d.invoiceAddress]],
    }[step]();
    return rows.filter(([, value]) => value);
  };
}

export default function ReviewStep({ ob, onSaved, onBack, goTo }) {
  const { t } = useLanguage();
  const rows = useRows();
  const steps = STEPS[ob.role].filter((s) => s !== 'review');
  const missing = steps.filter((s) => !ob.done.includes(s));
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (missing.length || busy) return;
    if (!confirmed) { setError('acc.rv.confirmNeeded'); return; }
    setBusy(true);
    try { onSaved(await submitOnboarding(), { submitted: true }); } catch (e) { setFailure(e); setBusy(false); }
  };

  return (
    <StepFrame lead={t('acc.rv.lead')} busy={busy} onSubmit={submit} onBack={onBack} submitLabel={t('acc.rv.submit')} submitDisabled={missing.length > 0}>
      {failure ? <Alert tone="danger">{authErrorMessage(failure, t)}</Alert> : null}
      {missing.length ? (
        <Alert tone="warning">
          {t('acc.rv.missing')}{' '}
          {missing.map((s) => <button key={s} type="button" className="text-link link-button ob-missing" onClick={() => goTo(s)}>{t(`acc.ob.step.${s}`)}</button>)}
        </Alert>
      ) : null}
      {steps.map((step) => {
        const list = rows(step, ob);
        return (
          <section className="review" key={step}>
            <header>
              <h3>{t(`acc.ob.step.${step}`)}</h3>
              <Button variant="ghost" size="sm" icon="edit" aria-label={`${t('acc.rv.edit')}: ${t(`acc.ob.step.${step}`)}`} onClick={() => goTo(step)}>{t('acc.rv.edit')}</Button>
            </header>
            {list.length ? (
              <dl>{list.map(([label, value]) => <div key={label}><dt>{label}</dt><dd dir="auto">{value}</dd></div>)}</dl>
            ) : <p className="form-hint">{step === 'documents' && ob.done.includes('documents') ? t('acc.docs.none') : t('acc.rv.empty')}</p>}
          </section>
        );
      })}
      <CheckField name="confirm" required checked={confirmed} onChange={(e) => { setConfirmed(e.target.checked); setError(''); }} error={error ? t(error) : ''}>{t('acc.rv.confirm')}</CheckField>
    </StepFrame>
  );
}
