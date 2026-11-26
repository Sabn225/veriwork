// The 16 languages of the site, in menu order. This is the only list: the switchers, date/number formatting, text direction
// and the extra script fonts all read it. It has no imports so that server code and tests can use it too.
//
//   code    value of <html lang> and of the saved preference
//   name    the language's own name (what the switcher shows)
//   short   the short label on the switcher button
//   locale  passed to Intl for dates and numbers
//   dir     'rtl' for right-to-left scripts
//   font    extra Google Fonts family for scripts that Source Sans 3 does not cover (see app/i18n.css)
//
// English and Vietnamese are complete. The other fourteen cover the public site, sign-up, onboarding and the app frame;
// screens they do not cover yet show English (see the header of lib/dictionary.js).
export const LANGUAGES = [
  { code: 'en', name: 'English', short: 'EN', locale: 'en-US' },
  { code: 'vi', name: 'Tiếng Việt', short: 'VI', locale: 'vi-VN' },
  { code: 'zh-CN', name: '简体中文', short: '中文', locale: 'zh-CN', font: 'Noto Sans SC' },
  { code: 'es', name: 'Español', short: 'ES', locale: 'es-ES' },
  { code: 'hi', name: 'हिन्दी', short: 'HI', locale: 'hi-IN', font: 'Noto Sans Devanagari' },
  { code: 'ar', name: 'العربية', short: 'AR', locale: 'ar-u-nu-latn', dir: 'rtl', font: 'Noto Sans Arabic' },
  { code: 'pt', name: 'Português', short: 'PT', locale: 'pt-BR' },
  { code: 'fr', name: 'Français', short: 'FR', locale: 'fr-FR' },
  { code: 'ru', name: 'Русский', short: 'RU', locale: 'ru-RU' },
  { code: 'id', name: 'Bahasa Indonesia', short: 'ID', locale: 'id-ID' },
  { code: 'de', name: 'Deutsch', short: 'DE', locale: 'de-DE' },
  { code: 'ja', name: '日本語', short: '日本', locale: 'ja-JP', font: 'Noto Sans JP' },
  { code: 'ko', name: '한국어', short: '한글', locale: 'ko-KR', font: 'Noto Sans KR' },
  { code: 'tr', name: 'Türkçe', short: 'TR', locale: 'tr-TR' },
  { code: 'it', name: 'Italiano', short: 'IT', locale: 'it-IT' },
  { code: 'th', name: 'ไทย', short: 'TH', locale: 'th-TH-u-ca-gregory', font: 'Noto Sans Thai' },
];

export const DEFAULT_LANGUAGE = 'en';
export const LANGUAGE_CODES = LANGUAGES.map((l) => l.code);

export const languageInfo = (code) => LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
export const localeOf = (code) => languageInfo(code).locale;
export const directionOf = (code) => languageInfo(code).dir || 'ltr';

export const fontHref = (family) => `https://fonts.googleapis.com/css2?family=${family.replace(/ /g, '+')}:wght@400;500;600;700&display=swap`;
