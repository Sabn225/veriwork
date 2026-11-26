'use client';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import Icon from './Icon';
import { useLanguage } from '../../lib/LanguageContext';

// One search input in three sizes.
//   variant="field"  compact, for the app header and toolbars (.search-field)
//   variant="pill"   rounded blue-grey pill, for the site navigation (.search-field-pill)
//   variant="bar"    large pill with a trailing Search button, for the hero (.search-bar)
//
// Default behaviour: submitting goes to `${action}?${paramName}=<query>` so the query lives in the URL (shareable, back-button safe).
// An empty query goes to `action` with no parameter, which is the full, unfiltered list.
// Pass `onSubmit(query)` to handle the search on the same page instead; pass `value` + `onChange` to control the text.
export default function SearchBox({
  variant = 'field', action = '/projects', paramName = 'q', defaultValue = '', value, onChange, onSubmit,
  placeholder, label, submitLabel, className = '', autoFocus = false, onNavigate,
}) {
  const { t } = useLanguage();
  const router = useRouter();
  const uid = useId();
  const controlled = value !== undefined;
  const [inner, setInner] = useState(defaultValue);
  const text = controlled ? value : inner;

  const submit = (e) => {
    e.preventDefault();
    const query = text.trim();
    if (onSubmit) { onSubmit(query); return; }
    const params = new URLSearchParams();
    if (query) params.set(paramName, query);
    const qs = params.toString();
    router.push(qs ? `${action}?${qs}` : action);
    if (onNavigate) onNavigate();
  };

  const input = (
    <input
      id={`${uid}-q`}
      type="search"
      name={paramName}
      value={text}
      onChange={(e) => { if (!controlled) setInner(e.target.value); if (onChange) onChange(e.target.value); }}
      placeholder={placeholder || t('ui.search')}
      aria-label={label || placeholder || t('ui.search')}
      autoComplete="off"
      autoFocus={autoFocus}
      enterKeyHint="search"
    />
  );

  if (variant === 'bar') {
    return (
      <form role="search" className={`search-bar ${className}`.trim()} onSubmit={submit}>
        <Icon name="search" />
        {input}
        <button type="submit" className="btn btn-primary btn-lg btn-pill">{submitLabel || t('ui.search')}</button>
      </form>
    );
  }
  return (
    <form role="search" className={`search-field ${variant === 'pill' ? 'search-field-pill' : ''} ${className}`.trim()} onSubmit={submit}>
      <Icon name="search" />
      {input}
    </form>
  );
}
