'use client';
import { useState } from 'react';
import Alert from '../../ui/Alert';
import Icon from '../../ui/Icon';
import Field from '../../Field';
import CheckField from '../CheckField';
import { authErrorMessage } from '../../auth/authErrors';
import { ChoiceCards, FileUpload } from '../inputs';
import { useCountryOptions } from '../intl';
import { useStepForm } from '../useStepForm';
import StepFrame, { useFieldProps } from './StepFrame';
import { docTypesFor, requiredFiles } from '../../../lib/accounts/rules';
import { giveConsent } from '../../../lib/auth';
import { useLanguage } from '../../../lib/LanguageContext';

const today = () => new Date().toISOString().slice(0, 10);

// Identity data is sensitive: nothing is asked for until the person has agreed, and the agreement is recorded by the server.
function Consent({ onSaved, onBack }) {
  const { t } = useLanguage();
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (!agreed) return setError('acc.err.consent');
    setBusy(true);
    try { onSaved(await giveConsent(), { stay: true }); } catch (e) { setFailure(e); setBusy(false); }
    return undefined;
  };
  return (
    <StepFrame busy={busy} onSubmit={submit} onBack={onBack} submitLabel={t('acc.id.consentGive')}>
      {failure ? <Alert tone="danger">{authErrorMessage(failure, t)}</Alert> : null}
      <div className="consent">
        <span className="consent-icon" aria-hidden="true"><Icon name="shield-check" /></span>
        <h3>{t('acc.id.consentTitle')}</h3>
        <p>{t('acc.id.consentText')}</p>
        <CheckField name="consent" required checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setError(''); }} error={error ? t(error) : ''}>{t('acc.id.consent')}</CheckField>
      </div>
    </StepFrame>
  );
}

// The prefilled name follows the order used on the document: family name first in Vietnam, China, Japan, Korea and Hungary.
const defaultName = (user, country) => (['VN', 'CN', 'JP', 'KR', 'TW', 'HK', 'HU'].includes(country) ? `${user.lastName} ${user.firstName}` : `${user.firstName} ${user.lastName}`);

function IdentityForm({ ob, user, onSaved, onUpload, onBack }) {
  const { t } = useLanguage();
  const countries = useCountryOptions();
  const business = ob.role === 'business';
  const saved = ob.data.identity;
  const form = useStepForm({
    step: 'identity',
    context: { role: ob.role },
    initial: {
      legalName: defaultName(user, ob.country), idCountry: ob.country, docType: docTypesFor(ob.country)[0], docNumber: '', expiry: '', noExpiry: false,
      dob: '', position: '', isLegalRep: null, ...saved, masked: undefined,
    },
    savedSecrets: (v) => Boolean(saved?.masked?.docNumber) && saved.docType === v.docType && saved.idCountry === v.idCountry,
    extraErrors: (v) => Object.fromEntries(requiredFiles('freelancer', { identity: v }).filter((kind) => !ob.documents[kind]).map((kind) => [kind, 'form.required'])),
    onSaved,
  });
  const field = useFieldProps(form);
  const error = (name) => (form.errors[name] ? t(form.errors[name]) : '');
  const types = docTypesFor(form.values.idCountry);
  const passport = form.values.docType === 'passport';
  const noExpiry = form.values.noExpiry && !passport;
  const savedHint = saved?.masked?.docNumber && saved.docType === form.values.docType ? t('acc.id.saved', { value: saved.masked.docNumber }) : undefined;

  return (
    <StepFrame lead={business ? t('acc.id.representative') : null} failure={form.failure} busy={form.busy} onSubmit={form.submit} onBack={onBack}>
      <Field {...field('legalName')} label={t('acc.id.legalName')} autoComplete="name" maxLength={120} />
      <div className="field-row">
        <Field
          {...field('idCountry')} as="select" label={t('acc.id.idCountry')} options={countries}
          onChange={(e) => { form.set('idCountry', e.target.value); form.set('docType', docTypesFor(e.target.value)[0]); }}
        />
        <Field {...field('docType')} as="select" label={t('acc.id.docType')} options={types.map((v) => ({ value: v, label: t(`acc.id.doc.${v}`) }))} />
      </div>
      <div className="field-row">
        <Field {...field('docNumber')} label={t('acc.id.docNumber')} hint={savedHint} required={!savedHint} autoComplete="off" spellCheck={false} inputMode={form.values.docType === 'vn_id' ? 'numeric' : 'text'} maxLength={24} controlClassName="ltr" />
        <div className="ob-stack">
          <Field {...field('expiry')} type="date" min={today()} label={t('acc.id.expiry')} disabled={noExpiry} required={!noExpiry} value={noExpiry ? '' : form.values.expiry} />
          {passport ? null : <CheckField name="noExpiry" checked={form.values.noExpiry} onChange={(e) => { form.set('noExpiry', e.target.checked); form.clearError('expiry'); }}>{t('acc.id.noExpiry')}</CheckField>}
        </div>
      </div>
      {business ? (
        <>
          <div className="field-row">
            <Field {...field('dob')} type="date" max={today()} label={t('acc.id.dob')} autoComplete="bday" />
            <Field {...field('position')} label={t('acc.id.position')} autoComplete="organization-title" maxLength={80} />
          </div>
          <ChoiceCards
            name="isLegalRep" legend={t('acc.id.isRep')} columns={2} value={form.values.isLegalRep} onChange={(v) => form.set('isLegalRep', v)} error={error('isLegalRep')}
            options={[{ value: true, label: t('acc.id.repYes') }, { value: false, label: t('acc.id.repNo') }]}
          />
        </>
      ) : null}

      <fieldset className="choice">
        <legend className="form-label">{t('acc.id.photos')}</legend>
        <p className="form-hint">{t('acc.id.tips')}</p>
        <FileUpload kind="id_front" label={t(passport ? 'acc.file.passport' : 'acc.file.id_front')} doc={ob.documents.id_front} onChange={(v, k) => { onUpload(v); form.clearError(k); }} error={error('id_front')} />
        {passport ? null : <FileUpload kind="id_back" label={t('acc.file.id_back')} doc={ob.documents.id_back} onChange={(v, k) => { onUpload(v); form.clearError(k); }} error={error('id_back')} />}
        <FileUpload kind="selfie" label={t('acc.file.selfie')} hint={t('acc.file.selfieHint')} doc={ob.documents.selfie} onChange={(v, k) => { onUpload(v); form.clearError(k); }} error={error('selfie')} />
      </fieldset>
      <p className="ob-note"><Icon name="user-check" />{t('acc.id.manual')}</p>
    </StepFrame>
  );
}

export default function IdentityStep(props) {
  return props.ob.consent ? <IdentityForm {...props} /> : <Consent onSaved={props.onSaved} onBack={props.onBack} />;
}
