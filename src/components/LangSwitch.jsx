'use client';
import Dropdown, { DropdownItem } from './ui/Dropdown';
import Icon from './ui/Icon';
import { useLanguage } from '../lib/LanguageContext';

// Language picker used by the site header, auth screens and app header. Built on the shared Dropdown:
// arrow keys move between languages, Escape closes and returns focus to the button.
export default function LangSwitch({ className = '' }) {
  const { language, changeLanguage, t, LANGUAGES } = useLanguage();
  const current = LANGUAGES.find((l) => l.code === language) || LANGUAGES[0];
  return (
    <Dropdown
      align="end"
      className={className}
      panelClassName="lang-panel"
      trigger={({ props }) => (
        <button {...props} type="button" className="lang-btn" aria-label={`${t('nav.language')}: ${current.name}`}>
          <Icon name="globe" />
          <span aria-hidden="true">{current.short}</span>
          <Icon name="chevron-down" className="icon-chevron" />
        </button>
      )}
    >
      {() => LANGUAGES.map((l) => (
        <DropdownItem
          key={l.code}
          role="menuitemradio"
          checked={language === l.code}
          lang={l.code}
          title={l.name}
          onSelect={() => changeLanguage(l.code)}
        />
      ))}
    </Dropdown>
  );
}
