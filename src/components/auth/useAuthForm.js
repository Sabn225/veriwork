'use client';
import { useState } from 'react';
import { useLanguage } from '../../lib/LanguageContext';
import { authErrorMessage } from './authErrors';

// State and submit handling shared by the four auth forms.
//
//   const form = useAuthForm({
//     initial: { email: '' },
//     validate: (values) => (isEmail(values.email) ? {} : { email: 'Enter a valid email address.' }),   // field → message
//     onSubmit: async (values) => { await signIn(values); … },                                         // may throw
//   });
//   <form noValidate onSubmit={form.submit}> … <Field value={form.values.email} onChange={form.change('email')} error={form.errors.email} />
//
// A failed validation shows a summary and moves focus to the first invalid field. A thrown error shows its translated message
// (see authErrors.js). Nothing here ever reports success: that is up to onSubmit, after lib/auth.js has really answered.
export function useAuthForm({ initial, validate, onSubmit }) {
  const { t } = useLanguage();
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null); // { message, code } shown above the form
  const [busy, setBusy] = useState(false);

  const change = (name) => (event) => {
    const { type, checked } = event.target;
    const value = type === 'checkbox' ? checked : event.target.value;
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => (current[name] ? { ...current, [name]: '' } : current));
  };

  const submit = async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget; // read now: it is cleared once the handler yields
    if (busy) return;
    const found = validate(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFailure({ message: t('err.summary'), code: 'VALIDATION', fieldLevel: true });
      // wait one frame so the messages are in the page, then move to the first invalid field
      requestAnimationFrame(() => formElement.querySelector('[aria-invalid="true"]')?.focus());
      return;
    }
    setFailure(null);
    setBusy(true);
    try {
      await onSubmit(values);
    } catch (error) {
      // the server runs the same checks again; show its answers next to the fields
      if (error && error.fields) {
        setErrors(Object.fromEntries(Object.entries(error.fields).map(([field, key]) => [field, t(key)])));
        requestAnimationFrame(() => formElement.querySelector('[aria-invalid="true"]')?.focus());
      }
      setFailure({ message: authErrorMessage(error, t), code: (error && error.code) || 'GENERIC', fieldLevel: Boolean(error?.fields) });
    } finally {
      setBusy(false);
    }
  };

  // the "please fix the marked fields" message goes away once nothing is marked any more
  const settled = failure?.fieldLevel && !Object.values(errors).some(Boolean);
  return { values, errors, failure: settled ? null : failure, busy, change, submit };
}
