'use client';
import Icon from './ui/Icon';
import { useLanguage } from '../lib/LanguageContext';
import { useTheme } from '../lib/theme';

// Round light/dark button for the site header, auth screens and app header. Shows the moon in light mode and the sun in dark mode (see .theme-toggle in ui.css).
export default function ThemeToggle({ className = '' }) {
  const { t } = useLanguage();
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      className={`icon-btn theme-toggle ${className}`.trim()}
      aria-label={t('nav.theme')}
      aria-pressed={theme === 'dark'}
      onClick={toggle}
    >
      <Icon name="moon" className="icon-moon" />
      <Icon name="sun" className="icon-sun" />
    </button>
  );
}
