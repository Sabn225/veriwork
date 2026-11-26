'use client';
import Icon from './ui/Icon';
import { useLanguage } from '../lib/LanguageContext';

// Language picker as a native select, for places where a row of sixteen buttons would not fit (footer, mobile drawer).
// A native control gets the phone's own scrolling picker and full keyboard support.
export default function LanguageSelect({ className = '' }) {
  const { language, changeLanguage, t, LANGUAGES } = useLanguage();
  return (
    <label className={`lang-select ${className}`.trim()}>
      <Icon name="globe" />
      <span className="visually-hidden">{t('nav.language')}</span>
      <select className="control control-sm" value={language} onChange={(e) => changeLanguage(e.target.value)}>
        {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>)}
      </select>
    </label>
  );
}
