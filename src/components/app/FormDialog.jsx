'use client';
import { useState } from 'react';
import Modal from '../ui/Modal';
import Alert from '../ui/Alert';
import Button from '../ui/Button';
import Field from '../Field';
import { useLanguage } from '../../lib/LanguageContext';

// A dialog that edits one record from a list of field definitions: validation, error summary, focus on the first error.
//
//   <FormDialog
//     open={open} onClose={close} title="Add experience" description="…"
//     fields={[
//       { name: 'title', label: 'Title', required: true, maxLength: 90 },
//       { name: 'period', label: 'Period', hint: '2024 – 2025' },
//       { name: 'description', label: 'Description', as: 'textarea', rows: 4, optional: true },
//       { name: 'kind', label: 'Type', as: 'select', options: [{ value: 'a', label: 'A' }] },
//       { name: 'price', label: 'Price', type: 'number', min: 0, validate: (v) => (Number(v) > 0 ? null : 'Enter a price above 0.') },
//     ]}
//     initial={{ title: 'Existing value' }}      values to start from (edit) — empty for "add"
//     submitLabel="Save"  onSubmit={(values) => …}   values are trimmed strings
//   />
// The form starts fresh every time it opens, so one FormDialog can serve both "add" and "edit".
export default function FormDialog(props) {
  return props.open ? <FormDialogBody {...props} /> : null;
}

function FormDialogBody({ onClose, title, description, fields, initial = {}, submitLabel, onSubmit, size = 'md', children }) {
  const { t } = useLanguage();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? ''])));
  const [errors, setErrors] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const setValue = (name) => (e) => {
    const next = e.target.value;
    setValues((v) => ({ ...v, [name]: next }));
    if (errors[name]) setErrors((er) => ({ ...er, [name]: undefined }));
  };

  const submit = (e) => {
    e.preventDefault();
    const trimmed = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v]));
    const found = {};
    fields.forEach((f) => {
      const value = trimmed[f.name];
      if (f.required && !value) found[f.name] = t('form.required');
      else if (f.validate && value) { const message = f.validate(value, trimmed); if (message) found[f.name] = message; }
    });
    setErrors(found);
    setSubmitted(true);
    if (Object.keys(found).length) {
      requestAnimationFrame(() => {
        const first = document.querySelector('.modal [aria-invalid="true"]');
        if (first) first.focus();
      });
      return;
    }
    onSubmit(trimmed);
    onClose();
  };

  const hasErrors = Object.values(errors).some(Boolean);

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      onSubmit={submit}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit">{submitLabel || t('common.save')}</Button>
        </>
      )}
    >
      <div className="form-grid">
        {submitted && hasErrors ? (
          <Alert tone="danger">{t('err.summary')}</Alert>
        ) : null}
        {fields.map((f, index) => {
          const { name } = f;
          const fieldProps = { ...f };
          delete fieldProps.name; // passed explicitly below
          delete fieldProps.validate; // only used by the dialog, must not reach the input
          return (
            <Field
              key={name}
              name={name}
              value={values[name]}
              onChange={setValue(name)}
              error={errors[name]}
              controlProps={index === 0 ? { 'data-autofocus': true } : undefined}
              {...fieldProps}
            />
          );
        })}
        {children}
      </div>
    </Modal>
  );
}
