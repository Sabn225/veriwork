'use client';
import { useId, useState } from 'react';
import Icon from './ui/Icon';
import PasswordStrength from './ui/PasswordStrength';
import { useLanguage } from '../lib/LanguageContext';

// One labelled form control: input, textarea or select, with hint, error and (for passwords) a show/hide button.
// The label is always visible; hint, error and strength meter are tied to the control with aria-describedby.
//
//   <Field label="Email" name="email" type="email" icon="mail" value={v} onChange={…} error={err} required autoComplete="email" />
//   <Field label="Password" type="password" strength hint="At least 8 characters." … />
//   <Field as="select" options={[{ value, label }]} … />      <Field as="textarea" rows={5} … />
//
// icon: icon name shown inside the field.   end: node placed at the right edge inside the field.
// strength: show the password-strength meter (only meaningful for type="password").
// size: "sm" | "lg".   className: on the wrapper.   controlClassName / controlProps: on the input itself.
export default function TextField({
  label, name, type = 'text', as = 'input', value, onChange, error, hint,
  required = false, optional = false, options = [], rows, controlProps = {},
  icon, end, strength = false, size, className = '', controlClassName = '', ...rest
}) {
  const { t } = useLanguage();
  const uid = useId();
  const id = `${uid}-f`;
  const hintId = hint ? `${uid}-h` : undefined;
  const errId = error ? `${uid}-e` : undefined;
  const strengthId = strength && type === 'password' ? `${uid}-s` : undefined;
  const [shown, setShown] = useState(false);
  const isPassword = type === 'password';
  const withIcon = Boolean(icon) && as === 'input';
  const withEnd = (isPassword || Boolean(end)) && as === 'input';

  const common = {
    id, name, value, onChange,
    className: ['control', size && `control-${size}`, withIcon && 'has-icon', withEnd && 'has-end', controlClassName].filter(Boolean).join(' '),
    'aria-required': required || undefined,
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': [hintId, strengthId, errId].filter(Boolean).join(' ') || undefined,
    // what was typed keeps its own direction (an English bio on an Arabic page); empty fields follow the page
    dir: value && (as === 'textarea' || (as === 'input' && type === 'text')) ? 'auto' : undefined,
    ...controlProps,
    ...rest,
  };

  let control;
  if (as === 'textarea') {
    control = <textarea rows={rows || 4} {...common} />;
  } else if (as === 'select') {
    control = (
      <select {...common}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  } else {
    const input = <input type={isPassword && shown ? 'text' : type} {...common} />;
    control = (withIcon || withEnd) ? (
      <div className="control-wrap">
        {withIcon ? <Icon name={icon} className="control-icon" /> : null}
        {input}
        {isPassword ? (
          <div className="control-end">
            <button
              type="button"
              className="input-toggle"
              aria-pressed={shown}
              aria-label={shown ? t('auth.hidePassword') : t('auth.showPassword')}
              onClick={() => setShown(!shown)}
            >
              <Icon name={shown ? 'eye-off' : 'eye'} />
            </button>
          </div>
        ) : <div className="control-end">{end}</div>}
      </div>
    ) : input;
  }

  return (
    <div className={`form-field ${className}`.trim()}>
      <label className="form-label" htmlFor={id}>
        {label}
        {optional && <span className="opt"> ({t('common.optional')})</span>}
      </label>
      {control}
      {strengthId ? <PasswordStrength id={strengthId} value={value} /> : null}
      {hint && <p id={hintId} className="form-hint">{hint}</p>}
      {error && <p id={errId} className="form-error">{error}</p>}
    </div>
  );
}
