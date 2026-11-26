'use client';
import { useEffect, useId, useState } from 'react';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import Field from '../Field';
import { authErrorMessage } from '../auth/authErrors';
import { FILE_KINDS, FILE_MAX_BYTES, LANGUAGE_LEVELS } from '../../lib/accounts/rules';
import { removeDocument, uploadDocument } from '../../lib/auth';
import { useLanguage } from '../../lib/LanguageContext';
import { useSpokenLanguageOptions } from './intl';

// A set of radio buttons drawn as cards.  options: [{ value, label, text, icon, badge }]
export function ChoiceCards({ name, legend, options, value, onChange, error, columns = 3 }) {
  const errId = `${useId()}-e`;
  return (
    <fieldset className="choice" aria-describedby={error ? errId : undefined}>
      <legend className="form-label">{legend}</legend>
      <div className="choice-grid" data-columns={columns}>
        {options.map((option) => (
          <label key={String(option.value)} className="choice-card">
            <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} aria-invalid={error ? 'true' : undefined} />
            {option.icon ? <span className="choice-icon" aria-hidden="true"><Icon name={option.icon} /></span> : null}
            <span className="choice-body">
              <span className="choice-label">{option.label}{option.badge ? <span className="badge badge-primary">{option.badge}</span> : null}</span>
              {option.text ? <span className="choice-text">{option.text}</span> : null}
            </span>
          </label>
        ))}
      </div>
      {error ? <p id={errId} className="form-error">{error}</p> : null}
    </fieldset>
  );
}

// Skills as removable chips. Enter or a comma adds what was typed; so does leaving the field.
export function TagInput({ label, hint, tags, onChange, error, max = 15 }) {
  const { t } = useLanguage();
  const [draft, setDraft] = useState('');
  const add = () => {
    const next = draft.split(',').map((s) => s.trim()).filter(Boolean);
    if (!next.length) return;
    const merged = [...tags];
    for (const tag of next) if (!merged.some((m) => m.toLowerCase() === tag.toLowerCase())) merged.push(tag);
    onChange(merged.slice(0, max));
    setDraft('');
  };
  return (
    <div className="tag-input">
      <Field
        name="skillDraft" label={label} hint={hint} error={error} value={draft} maxLength={80}
        onChange={(e) => setDraft(e.target.value)} onBlur={add}
        onKeyDown={(e) => {
          // while an input method is composing (Chinese, Japanese, Korean, Vietnamese telex), Enter belongs to it
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); }
        }}
        end={<button type="button" className="input-toggle" aria-label={t('acc.p.skillAdd')} onClick={add}><Icon name="plus" /></button>}
        icon="sparkles"
      />
      {tags.length ? (
        <ul className="tags">
          {tags.map((tag) => (
            <li key={tag} className="tag">
              <span dir="auto">{tag}</span>
              <button type="button" aria-label={t('acc.p.skillRemove', { skill: tag })} onClick={() => onChange(tags.filter((x) => x !== tag))}><Icon name="close" /></button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function LanguageRows({ rows, onChange, error }) {
  const { t } = useLanguage();
  const languages = useSpokenLanguageOptions();
  const errId = `${useId()}-e`;
  const update = (i, patch) => onChange(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  return (
    <fieldset className="choice" aria-describedby={error ? errId : undefined}>
      <legend className="form-label">{t('acc.p.languages')}</legend>
      {rows.map((row, i) => (
        <div className="lang-row" key={i}>
          <select className="control" aria-label={t('acc.p.language')} value={row.code} aria-invalid={error && !row.code ? 'true' : undefined} onChange={(e) => update(i, { code: e.target.value })}>
            <option value="">{t('acc.p.language')}</option>
            {languages.filter((l) => l.value === row.code || !rows.some((r) => r.code === l.value)).map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
          <select className="control" aria-label={t('acc.p.level')} value={row.level} aria-invalid={error && !row.level ? 'true' : undefined} onChange={(e) => update(i, { level: e.target.value })}>
            <option value="">{t('acc.p.level')}</option>
            {LANGUAGE_LEVELS.map((level) => <option key={level} value={level}>{t(`acc.p.lvl.${level}`)}</option>)}
          </select>
          <Button variant="ghost" iconOnly icon="trash" aria-label={t('acc.p.removeLanguage')} disabled={rows.length === 1} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      {rows.length < 6 ? <Button variant="soft" size="sm" icon="plus" className="lang-add" onClick={() => onChange([...rows, { code: '', level: '' }])}>{t('acc.p.addLanguage')}</Button> : null}
      {error ? <p id={errId} className="form-error">{error}</p> : null}
    </fieldset>
  );
}

const sizeText = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

// One document slot. The file is uploaded as soon as it is chosen. The server never sends a document back, so the
// thumbnail only shows for a file picked during this visit, from the person's own copy.
export function FileUpload({ kind, label, hint, doc, onChange, error }) {
  const { t } = useLanguage();
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [preview, setPreview] = useState('');
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const accept = FILE_KINDS[kind];
  const isDocument = accept.includes('application/pdf');
  const shown = problem ? authErrorMessage(problem, t) : error;

  const run = async (work) => {
    setProblem(null);
    setBusy(true);
    try { onChange(await work(), kind); return true; } catch (e) { setProblem(e); return false; } finally { setBusy(false); }
  };
  const pick = async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > FILE_MAX_BYTES) return setProblem({ code: 'FILE_TOO_LARGE' });
    if (file.type && !accept.includes(file.type)) return setProblem({ code: 'FILE_TYPE' });
    const url = file.type.startsWith('image/') ? URL.createObjectURL(file) : '';
    if (await run(() => uploadDocument(kind, file))) setPreview(url);
    else if (url) URL.revokeObjectURL(url);
    return undefined;
  };

  return (
    <div className="upload" data-state={doc ? 'done' : 'empty'}>
      <span className="upload-thumb" aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {doc && preview ? <img src={preview} alt="" /> : <Icon name={doc ? 'file-check' : kind === 'selfie' ? 'camera' : 'upload'} />}
      </span>
      <div className="upload-body">
        <p className="upload-label" id={`${uid}-l`}>{label}</p>
        <p className="form-hint" id={`${uid}-h`}>
          {doc ? <><bdi>{doc.name}</bdi> · <span className="ltr">{sizeText(doc.size)}</span></> : <>{hint ? `${hint} ` : ''}{t(isDocument ? 'acc.file.doc' : 'acc.file.image')}</>}
        </p>
        {shown ? <p className="form-error" id={`${uid}-e`} tabIndex={-1}>{shown}</p> : null}
      </div>
      <div className="upload-actions">
        <label className={`btn btn-sm ${doc ? 'btn-secondary' : 'btn-soft'}`} aria-disabled={busy || undefined}>
          {busy ? <span className="btn-spinner" aria-hidden="true" /> : null}
          {busy ? t('acc.file.uploading') : t(doc ? 'acc.file.replace' : 'acc.file.choose')}
          <input
            type="file" className="visually-hidden" accept={accept.join(',')} capture={kind === 'selfie' ? 'user' : undefined} disabled={busy} onChange={pick}
            aria-labelledby={`${uid}-l`} aria-describedby={`${uid}-h`} aria-invalid={shown ? 'true' : undefined}
          />
        </label>
        {doc ? <Button variant="ghost" size="sm" iconOnly icon="trash" aria-label={`${t('acc.file.remove')}: ${label}`} disabled={busy} onClick={() => run(() => removeDocument(kind)).then(() => setPreview(''))} /> : null}
      </div>
    </div>
  );
}
