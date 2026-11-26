'use client';
import { useState } from 'react';
import Icon from '../../ui/Icon';
import { FileUpload } from '../inputs';
import StepFrame from './StepFrame';
import { requiredFiles } from '../../../lib/accounts/rules';
import { useLanguage } from '../../../lib/LanguageContext';

const KINDS = ['business_license', 'authorization'];

export default function DocumentsStep({ ob, onUpload, onNext, onBack, goTo }) {
  const { t } = useLanguage();
  const [missing, setMissing] = useState([]);
  const ready = Boolean(ob.data.company && ob.data.identity);
  const needed = requiredFiles('business', ob.data).filter((k) => KINDS.includes(k));
  const submit = (event) => {
    event.preventDefault();
    const found = needed.filter((k) => !ob.documents[k]);
    setMissing(found);
    if (!found.length) onNext();
  };

  // which documents are needed depends on the two steps before this one
  if (!ready) {
    return (
      <StepFrame onSubmit={(e) => { e.preventDefault(); goTo(ob.data.company ? 'identity' : 'company'); }} onBack={onBack} submitLabel={t('acc.continue')}>
        <p className="ob-note"><Icon name="info" />{t('acc.docs.first')}</p>
      </StepFrame>
    );
  }

  return (
    <StepFrame lead={needed.length ? t('acc.docs.lead') : null} failure={missing.length ? { code: 'VALIDATION' } : null} onSubmit={submit} onBack={onBack} submitLabel={t('acc.continue')}>
      {needed.length ? needed.map((kind) => (
        <FileUpload
          key={kind} kind={kind} label={t(`acc.file.${kind}`)} doc={ob.documents[kind]}
          onChange={(view) => { onUpload(view); setMissing((m) => m.filter((k) => k !== kind)); }}
          error={missing.includes(kind) ? t('form.required') : ''}
        />
      )) : <p className="ob-note"><Icon name="check-circle" />{t('acc.docs.none')}</p>}
    </StepFrame>
  );
}
