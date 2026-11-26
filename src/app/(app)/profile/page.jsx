'use client';
import Link from 'next/link';
import { useRef, useState } from 'react';
import './profile.css';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import Modal from '../../../components/ui/Modal';
import { ProgressRing } from '../../../components/ui/Progress';
import { useToast } from '../../../components/ui/Toast';
import Field from '../../../components/Field';
import FormDialog from '../../../components/app/FormDialog';
import { Avatar, Icon, PageHeader, Progress, Section, StatusBadge, fold } from '../../../components/app/Common';
import { useApp } from '../../../components/app/AppState';
import { useLanguage } from '../../../lib/LanguageContext';
import { SAMPLE_REFERENCE, loc } from '../../../lib/sampleApp';
import { usePageTitle } from '../../../lib/usePageTitle';

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_SKILLS = 20;
const LIST_ICONS = { experience: 'briefcase', education: 'graduation', portfolio: 'folder', achievements: 'award' };

// Only http(s) links are ever rendered as links (a pasted javascript: URL must never become a clickable href).
const safeUrl = (value) => {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch (e) {
    return '';
  }
};

export default function ProfilePage() {
  const { t, language } = useLanguage();
  usePageTitle('app.nav.profile');
  const toast = useToast();
  const { state, dispatch, counts, checklist, completion } = useApp();
  const { user, photoUrl } = state;

  const [dialog, setDialog] = useState(null); // { list: 'user' | 'experience' | …, item?: entry }
  const [removing, setRemoving] = useState(null); // { list, item }
  const [photoError, setPhotoError] = useState('');
  const [skill, setSkill] = useState('');
  const [skillError, setSkillError] = useState('');
  const fileInput = useRef(null);

  const done = checklist.filter((step) => step.done).length;
  const about = loc(user.about, language);

  // ---- photo -----------------------------------------------------------------------------------------------------
  const onPhoto = (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = ''; // lets the same file be chosen again later
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) { setPhotoError(t('prof.photo.errorType')); return; }
    if (file.size > MAX_PHOTO_BYTES) { setPhotoError(t('prof.photo.errorSize')); return; }
    setPhotoError('');
    dispatch({ type: 'photo', url: URL.createObjectURL(file) });
    toast.success(t('prof.photo.updated'));
  };
  const removePhoto = () => {
    dispatch({ type: 'photo', url: '' });
    setPhotoError('');
    toast.info(t('prof.photo.removed'));
  };

  // ---- skills ----------------------------------------------------------------------------------------------------
  const addSkill = (event) => {
    event.preventDefault();
    const name = skill.trim();
    if (!name) { setSkillError(t('form.required')); return; }
    if (state.skills.length >= MAX_SKILLS) { setSkillError(t('prof.skills.max')); return; }
    if (state.skills.some((s) => fold(s.name) === fold(name))) { setSkillError(t('prof.skills.duplicate')); return; }
    dispatch({ type: 'add', list: 'skills', item: { name } });
    setSkill('');
    setSkillError('');
    toast.success(t('prof.skills.added', { name }));
  };
  const removeSkill = (item) => {
    dispatch({ type: 'remove', list: 'skills', id: item.id });
    toast.info(t('prof.skills.removed', { name: item.name }));
  };

  // ---- verification (preview only: it changes the label locally and sends nothing) --------------------------------
  const requestVerification = (entry) => {
    dispatch({ type: 'update', list: 'experience', id: entry.id, patch: { status: 'pending' } });
    dispatch({
      type: 'notify',
      item: { kind: 'verification', title: t('prof.verify.notifyTitle'), text: t('prof.verify.notifyText', { title: loc(entry.title, language) }), when: t('common.justNow'), href: '/profile#experience' },
    });
    toast.info(t('prof.verify.sent'));
  };

  // ---- credential ------------------------------------------------------------------------------------------------
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(SAMPLE_REFERENCE);
      toast.success(t('prof.cred.copied'));
    } catch (e) {
      toast.error(t('prof.cred.copyFail'));
    }
  };

  // ---- add / edit dialog (one FormDialog serves the profile card and all four lists) ------------------------------
  const FIELDS = {
    user: [
      { name: 'name', label: t('form.name'), required: true, maxLength: 80, autoComplete: 'name' },
      { name: 'headline', label: t('form.headline'), optional: true, maxLength: 90 },
      { name: 'location', label: t('form.location'), optional: true, maxLength: 90 },
      { name: 'about', label: t('form.about'), as: 'textarea', rows: 5, optional: true, maxLength: 600 },
    ],
    experience: [
      { name: 'title', label: t('form.title'), required: true, maxLength: 90 },
      { name: 'org', label: t('form.organization'), required: true, maxLength: 90 },
      { name: 'period', label: t('form.period'), hint: t('form.periodHint'), optional: true, maxLength: 40 },
      { name: 'description', label: t('form.description'), as: 'textarea', rows: 4, optional: true, maxLength: 400 },
    ],
    education: [
      { name: 'school', label: t('form.school'), required: true, maxLength: 90 },
      { name: 'degree', label: t('form.degree'), required: true, maxLength: 90 },
      { name: 'period', label: t('form.period'), hint: t('form.periodHint'), optional: true, maxLength: 40 },
    ],
    portfolio: [
      { name: 'title', label: t('form.title'), required: true, maxLength: 90 },
      { name: 'description', label: t('form.description'), as: 'textarea', rows: 3, optional: true, maxLength: 300 },
      { name: 'link', label: t('form.link'), hint: t('prof.portfolio.linkHint'), optional: true, type: 'url', inputMode: 'url', maxLength: 300, validate: (v) => (safeUrl(v) ? null : t('prof.portfolio.linkError')) },
    ],
    achievements: [
      { name: 'title', label: t('form.title'), required: true, maxLength: 90 },
      { name: 'year', label: t('form.year'), optional: true, maxLength: 4, inputMode: 'numeric' },
    ],
  };

  const dialogProps = (() => {
    if (!dialog) return null;
    const { list, item } = dialog;
    const fields = FIELDS[list];
    if (list === 'user') {
      return {
        title: t('prof.edit'),
        description: t('prof.editText'),
        fields,
        initial: { name: user.name, headline: loc(user.headline, language), location: user.location, about: loc(user.about, language) },
      };
    }
    const verified = item && item.status === 'verified';
    return {
      title: item ? t(`prof.${list}.edit`) : t(`prof.${list}.add`),
      description: item ? (verified ? t(`prof.${list}.editVerified`) : t(`prof.${list}.editText`)) : t(`prof.${list}.addText`),
      fields,
      initial: item ? Object.fromEntries(fields.map((f) => [f.name, loc(item[f.name], language)])) : {},
    };
  })();

  const submitDialog = (values) => {
    const { list, item } = dialog;
    if (list === 'user') {
      dispatch({ type: 'user', patch: values });
      toast.success(t('common.saved'));
      return;
    }
    const tracked = list === 'experience' || list === 'achievements'; // entries that carry a verification status
    if (item) {
      dispatch({ type: 'update', list, id: item.id, patch: tracked && item.status === 'verified' ? { ...values, status: 'self' } : values });
      toast.success(t('prof.toast.updated'));
    } else {
      dispatch({ type: 'add', list, item: tracked ? { ...values, status: 'self' } : values });
      toast.success(t('prof.toast.added'));
    }
  };

  const confirmRemove = () => {
    dispatch({ type: 'remove', list: removing.list, id: removing.item.id });
    toast.info(t('prof.toast.removed'));
    setRemoving(null);
  };
  const removingTitle = removing ? loc(removing.item.title || removing.item.school, language) : '';

  const addButton = (list) => (
    <Button variant="outline" size="sm" icon="plus" onClick={() => setDialog({ list })} aria-label={t(`prof.${list}.add`)}>{t('common.add')}</Button>
  );

  const rowActions = (list, item, title) => (
    <div className="row-actions">
      <Button variant="ghost" size="sm" iconOnly icon="edit" onClick={() => setDialog({ list, item })} aria-label={`${t('common.edit')}: ${title}`} />
      <Button variant="ghost" size="sm" iconOnly icon="trash" onClick={() => setRemoving({ list, item })} aria-label={`${t('common.remove')}: ${title}`} />
    </div>
  );

  const emptyList = (list) => (
    <div className="prof-empty">
      <p>{t(`prof.${list}.empty`)}</p>
      <Button variant="outline" size="sm" icon="plus" onClick={() => setDialog({ list })}>{t(`prof.${list}.add`)}</Button>
    </div>
  );

  return (
    <div className="app-page">
      <PageHeader
        title={t('prof.title')}
        lead={t('prof.lead')}
        actions={<Button icon="edit" onClick={() => setDialog({ list: 'user' })}>{t('prof.edit')}</Button>}
      />

      <p className="hint-box"><Icon name="info" />{t('prof.sampleNote')}</p>

      <section className="panel prof-hero" aria-label={t('prof.title')}>
        <div className="prof-photo">
          <Avatar name={user.name} src={photoUrl} size={104} />
        </div>
        <div>
          <h2 className="prof-name">{user.name}</h2>
          {loc(user.headline, language) ? <p className="prof-headline">{loc(user.headline, language)}</p> : null}
          {user.location ? <p className="prof-meta"><Icon name="pin" />{user.location}</p> : null}
          <div className="prof-photo-actions">
            <input ref={fileInput} type="file" accept={PHOTO_TYPES.join(',')} onChange={onPhoto} hidden />
            <Button variant="outline" size="sm" icon="camera" onClick={() => fileInput.current && fileInput.current.click()}>{photoUrl ? t('prof.photo.change') : t('prof.photo.add')}</Button>
            {photoUrl ? <Button variant="ghost" size="sm" icon="trash" onClick={removePhoto}>{t('prof.photo.remove')}</Button> : null}
          </div>
          {photoError ? <p className="prof-photo-error" role="alert">{photoError}</p> : <p className="prof-photo-note">{t('prof.photo.hint')}</p>}
        </div>
        <div className="prof-ring">
          <ProgressRing value={completion} size={92} label={t('prof.completionPct', { pct: completion })} />
          <p><strong>{t('prof.completion')}</strong>{t('prof.completionSteps', { done, total: checklist.length })}</p>
        </div>
      </section>

      <div className="split">
        <div className="stack">
          <Section
            id="about"
            title={t('prof.about.title')}
            actions={<Button variant="outline" size="sm" icon="edit" onClick={() => setDialog({ list: 'user' })} aria-label={`${t('common.edit')}: ${t('prof.about.title')}`}>{t('common.edit')}</Button>}
          >
            {about ? <p className="prof-about">{about}</p> : (
              <div className="prof-empty">
                <p>{t('prof.about.empty')}</p>
                <Button variant="outline" size="sm" icon="edit" onClick={() => setDialog({ list: 'user' })}>{t('prof.about.write')}</Button>
              </div>
            )}
          </Section>

          <Section id="experience" title={t('prof.experience.title')} lead={t('prof.experience.lead')} actions={addButton('experience')}>
            {state.experience.length === 0 ? emptyList('experience') : (
              <ul className="rows">
                {state.experience.map((entry) => {
                  const title = loc(entry.title, language);
                  const meta = [loc(entry.org, language), entry.period].filter(Boolean).join(' · ');
                  return (
                    <li key={entry.id} className="row">
                      <span className="icon-tile" aria-hidden="true"><Icon name={LIST_ICONS.experience} /></span>
                      <div className="row-main">
                        <div className="row-line">
                          <p className="row-title">{title}</p>
                          <StatusBadge status={entry.status} />
                        </div>
                        {meta ? <p className="row-meta">{meta}</p> : null}
                        {entry.description ? <p className="row-text">{loc(entry.description, language)}</p> : null}
                        {entry.status === 'self' ? (
                          <div className="prof-verify">
                            <Button variant="soft" size="sm" icon="shield-check" onClick={() => requestVerification(entry)}>{t('prof.verify.request')}</Button>
                          </div>
                        ) : null}
                      </div>
                      {rowActions('experience', entry, title)}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section id="education" title={t('prof.education.title')} lead={t('prof.education.lead')} actions={addButton('education')}>
            {state.education.length === 0 ? emptyList('education') : (
              <ul className="rows">
                {state.education.map((entry) => {
                  const title = loc(entry.school, language);
                  const meta = [loc(entry.degree, language), entry.period].filter(Boolean).join(' · ');
                  return (
                    <li key={entry.id} className="row">
                      <span className="icon-tile" aria-hidden="true"><Icon name={LIST_ICONS.education} /></span>
                      <div className="row-main">
                        <p className="row-title">{title}</p>
                        {meta ? <p className="row-meta">{meta}</p> : null}
                      </div>
                      {rowActions('education', entry, title)}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section id="skills" title={t('prof.skills.title')} lead={t('prof.skills.lead')}>
            <form className="prof-skill-form" onSubmit={addSkill} noValidate>
              <Field
                className="prof-skill-field"
                label={t('form.skill')}
                name="skill"
                value={skill}
                onChange={(e) => { setSkill(e.target.value); if (skillError) setSkillError(''); }}
                error={skillError}
                placeholder={t('prof.skills.placeholder')}
                maxLength={30}
                autoComplete="off"
              />
              <Button type="submit" icon="plus">{t('prof.skills.add')}</Button>
            </form>
            {state.skills.length === 0 ? <p className="text-muted">{t('prof.skills.empty')}</p> : (
              <ul className="prof-skills">
                {state.skills.map((item) => (
                  <li key={item.id} className="prof-skill">
                    <span>{item.name}</span>
                    <button type="button" aria-label={t('prof.skills.remove', { name: item.name })} onClick={() => removeSkill(item)}><Icon name="close" /></button>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section id="portfolio" title={t('prof.portfolio.title')} lead={t('prof.portfolio.lead')} actions={addButton('portfolio')}>
            {state.portfolio.length === 0 ? emptyList('portfolio') : (
              <ul className="rows">
                {state.portfolio.map((item) => {
                  const title = loc(item.title, language);
                  const href = safeUrl(item.link);
                  return (
                    <li key={item.id} className="row">
                      <span className="icon-tile" aria-hidden="true"><Icon name={LIST_ICONS.portfolio} /></span>
                      <div className="row-main">
                        <p className="row-title">{title}</p>
                        {item.description ? <p className="row-text">{loc(item.description, language)}</p> : null}
                        {href ? (
                          <a className="prof-link" href={href} target="_blank" rel="noopener noreferrer">
                            <Icon name="link" />{t('prof.portfolio.open')}: {new URL(href).hostname}
                          </a>
                        ) : null}
                      </div>
                      {rowActions('portfolio', item, title)}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section id="achievements" title={t('prof.achievements.title')} lead={t('prof.achievements.lead')} actions={addButton('achievements')}>
            {state.achievements.length === 0 ? emptyList('achievements') : (
              <ul className="rows">
                {state.achievements.map((item) => {
                  const title = loc(item.title, language);
                  return (
                    <li key={item.id} className="row">
                      <span className="icon-tile" aria-hidden="true"><Icon name={LIST_ICONS.achievements} /></span>
                      <div className="row-main">
                        <div className="row-line">
                          <p className="row-title">{title}</p>
                          <StatusBadge status={item.status} />
                        </div>
                        {item.year ? <p className="row-meta">{item.year}</p> : null}
                      </div>
                      {rowActions('achievements', item, title)}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>
        </div>

        <div className="stack">
          <Section id="checklist" title={t('prof.checklist.title')} lead={t('prof.completionSteps', { done, total: checklist.length })}>
            <Progress value={done} max={checklist.length} label={t('prof.completionSteps', { done, total: checklist.length })} />
            <ul className="checklist" style={{ marginTop: 16 }}>
              {checklist.map((step) => (
                <li key={step.id}>
                  <Link href={step.href} className="check-row" data-done={step.done || undefined}>
                    <span className="check-mark" aria-hidden="true"><Icon name="check" /></span>
                    <span className="check-text">{t(step.label)}</span>
                    {step.done ? <span className="visually-hidden">({t('status.done')})</span> : <Icon name="chevron-right" className="icon-go" />}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section id="credentials" title={t('prof.cred.title')} lead={t('prof.cred.lead')}>
            <div className="prof-stack">
              <div>
                <p className="form-label">{t('prof.cred.code')} <Badge tone="neutral">{t('common.sample')}</Badge></p>
                <div className="prof-code-row">
                  <p className="prof-code" translate="no">{SAMPLE_REFERENCE}</p>
                  <Button variant="outline" size="sm" icon="copy" onClick={copyCode}>{t('prof.cred.copy')}</Button>
                </div>
              </div>
              <p className="row-meta">{t('prof.cred.verified', { count: counts.verified })}</p>
              <p className="prof-note"><Icon name="info" />{t('prof.cred.sample')}</p>
              <Button href="/trust" variant="soft" block>{t('prof.cred.trust')}</Button>
            </div>
          </Section>

          <Section id="visibility" title={t('prof.visibility.title')} lead={t('prof.visibility.lead')}>
            <div className="prof-stack">
              <ul className="prof-vis">
                {[['publicProfile', 'prof.visibility.public'], ['showSelfDeclared', 'prof.visibility.self'], ['showEmail', 'prof.visibility.email']].map(([key, label]) => (
                  <li key={key}>
                    <span>{t(label)}</span>
                    <Badge tone={state.prefs.privacy[key] ? 'verified' : 'neutral'} icon={state.prefs.privacy[key] ? 'check' : undefined}>
                      {state.prefs.privacy[key] ? t('prof.visibility.on') : t('prof.visibility.off')}
                    </Badge>
                  </li>
                ))}
              </ul>
              <Link href="/settings?tab=privacy" className="link-arrow">{t('prof.visibility.manage')}<Icon name="arrow-right" /></Link>
            </div>
          </Section>
        </div>
      </div>

      {dialogProps ? (
        <FormDialog
          open
          onClose={() => setDialog(null)}
          title={dialogProps.title}
          description={dialogProps.description}
          fields={dialogProps.fields}
          initial={dialogProps.initial}
          onSubmit={submitDialog}
        />
      ) : null}

      <Modal
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        role="alertdialog"
        size="sm"
        title={t('prof.remove.title')}
        description={removing ? t('prof.remove.text', { title: removingTitle }) : undefined}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setRemoving(null)} data-autofocus>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={confirmRemove}>{t('prof.remove.confirm')}</Button>
          </>
        )}
      />
    </div>
  );
}
