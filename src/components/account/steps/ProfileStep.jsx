'use client';
import { useEffect } from 'react';
import Field from '../../Field';
import { ChoiceCards, LanguageRows, TagInput } from '../inputs';
import { useStepForm } from '../useStepForm';
import StepFrame, { useFieldProps } from './StepFrame';
import { CATEGORIES, EXPERIENCE_LEVELS } from '../../../lib/accounts/rules';
import { useLanguage } from '../../../lib/LanguageContext';

export default function ProfileStep({ ob, onSaved, onBack, onDraft }) {
  const { t } = useLanguage();
  const saved = ob.data.profile || {};
  const form = useStepForm({
    step: 'profile',
    initial: { title: '', category: '', experience: '', skills: [], bio: '', rate: '', portfolio: '', ...saved, languages: saved.languages?.length ? saved.languages : [{ code: '', level: '' }] },
    onSaved,
  });
  const field = useFieldProps(form);
  const error = (name) => (form.errors[name] ? t(form.errors[name]) : '');
  useEffect(() => { onDraft?.(form.values); }, [form.values, onDraft]);

  return (
    <StepFrame failure={form.failure} busy={form.busy} onSubmit={form.submit} onBack={onBack}>
      <Field {...field('title')} label={t('acc.p.title')} hint={t('acc.p.titleHint')} maxLength={80} />
      <Field {...field('category')} as="select" label={t('acc.p.category')} options={[{ value: '', label: t('acc.select') }, ...CATEGORIES.map((c) => ({ value: c, label: t(`cat.${c}`) }))]} />
      <ChoiceCards
        name="experience" legend={t('acc.p.experience')} value={form.values.experience} onChange={(v) => form.set('experience', v)} error={error('experience')}
        options={EXPERIENCE_LEVELS.map((v) => ({ value: v, label: t(`acc.p.exp.${v}`), text: t(`acc.p.exp.${v}Text`) }))}
      />
      <TagInput label={t('acc.p.skills')} hint={t('acc.p.skillsHint')} tags={form.values.skills} onChange={(v) => form.set('skills', v)} error={error('skills')} />
      <LanguageRows rows={form.values.languages} onChange={(v) => form.set('languages', v)} error={error('languages')} />
      <Field {...field('bio')} as="textarea" rows={5} label={t('acc.p.bio')} hint={t('acc.p.bioHint')} maxLength={2000} />
      <div className="field-row">
        <Field {...field('rate')} required={false} optional type="number" min="1" max="1000" step="1" inputMode="decimal" label={t('acc.p.rate')} />
        <Field {...field('portfolio')} required={false} optional type="url" inputMode="url" placeholder="https://" label={t('acc.p.portfolio')} />
      </div>
    </StepFrame>
  );
}
