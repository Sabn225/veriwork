'use client';
import { useState } from 'react';
import { SECRET_FIELDS, validateStep } from '../../lib/accounts/rules';
import { saveStep } from '../../lib/auth';

// State and saving for one registration step. The browser checks with the same rules as the server (lib/accounts/rules.js);
// only a successful save moves on. Errors are kept as dictionary keys so they follow a language change.
//
// savedSecrets: true when the secret fields already saved still apply (same document or payout method), so an empty field means "keep".
export function useStepForm({ step, initial, context, onSaved, savedSecrets, extraErrors }) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null); // { code }
  const [busy, setBusy] = useState(false);

  const set = (name, value) => {
    setValues((current) => ({ ...current, [name]: value }));
    setErrors((current) => (current[name] ? { ...current, [name]: '' } : current));
  };
  const change = (name) => (event) => set(name, event.target.type === 'checkbox' ? event.target.checked : event.target.value);

  const focusInvalid = (form) => requestAnimationFrame(() => (form.querySelector('[aria-invalid="true"]') || form.querySelector('.form-error'))?.focus?.());

  const submit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (busy) return;
    const found = validateStep(step, values, context);
    if (savedSecrets?.(values)) for (const name of SECRET_FIELDS[step] || []) if (!values[name]) delete found[name];
    Object.assign(found, extraErrors?.(values));
    setErrors(found);
    if (Object.keys(found).length) { setFailure({ code: 'VALIDATION', fieldLevel: true }); focusInvalid(form); return; }
    setFailure(null);
    setBusy(true);
    try {
      onSaved(await saveStep(step, values));
    } catch (error) {
      if (error.fields) { setErrors(error.fields); focusInvalid(form); }
      setFailure({ code: error.code || 'GENERIC', fieldLevel: Boolean(error.fields) });
      setBusy(false);
    }
  };

  const clearError = (name) => setErrors((current) => (current[name] ? { ...current, [name]: '' } : current));
  // the "please fix the marked fields" message goes away once nothing is marked any more
  const settled = failure?.fieldLevel && !Object.values(errors).some(Boolean);
  return { values, set, change, errors, failure: settled ? null : failure, busy, submit, clearError };
}
