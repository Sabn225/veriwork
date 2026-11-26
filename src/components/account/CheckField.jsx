'use client';
import { useId } from 'react';

// A checkbox with its sentence and, when needed, an error message.
export default function CheckField({ name, checked, onChange, error, required = false, children }) {
  const errId = `${useId()}-e`;
  return (
    <div className="check-field">
      <label className="check">
        <input type="checkbox" name={name} checked={Boolean(checked)} onChange={onChange} aria-required={required || undefined} aria-invalid={error ? 'true' : undefined} aria-describedby={error ? errId : undefined} />
        <span>{children}</span>
      </label>
      {error ? <p id={errId} className="form-error">{error}</p> : null}
    </div>
  );
}
