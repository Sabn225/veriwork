'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { TRANSLATIONS, loadLanguage } from './dictionary';
import { DEFAULT_LANGUAGE as DEFAULT, LANGUAGES, LANGUAGE_CODES as CODES, directionOf, fontHref, languageInfo, localeOf } from './languages';

// Language state for the whole site (16 languages, listed in lib/languages.js).
//   const { t, language, changeLanguage, LANGUAGES } = useLanguage();
//   t('auth.loginTitle')                    plain text
//   t('dash.title', { name: 'Linh' })       "Welcome back, {name}" → "Welcome back, Linh"
// The choice is saved in localStorage ('veriwork-lang'). Server render and first client render are English, then the saved
// language is applied right after hydration; that is what keeps the markup identical on both sides (no hydration mismatch).
// English and Vietnamese ship with the page; every other language is downloaded the first time it is chosen, and English
// shows for the moment that takes.
const KEY = 'veriwork-lang';

const listeners = new Set();
const read = () => {
  try {
    const saved = localStorage.getItem(KEY);
    return CODES.includes(saved) ? saved : DEFAULT;
  } catch (e) {
    return DEFAULT;
  }
};
// Without storage (private mode, blocked cookies) the choice lives only for this page view.
let memory = null;
const snapshot = () => memory || read();
const subscribe = (callback) => {
  listeners.add(callback);
  const onStorage = (e) => { if (e.key === KEY) { memory = null; callback(); } };
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(callback); window.removeEventListener('storage', onStorage); };
};

const warned = new Set();
const translate = (language, key, vars) => {
  let text = TRANSLATIONS[language]?.[key];
  let borrowed = false;
  if (text === undefined) {
    text = TRANSLATIONS[DEFAULT][key];
    borrowed = language !== DEFAULT;
    if (text === undefined) {
      if (process.env.NODE_ENV !== 'production' && !warned.has(key)) { warned.add(key); console.warn(`[i18n] missing translation key "${key}"`); }
      return key;
    }
  }
  if (vars) text = text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
  // English shown on a right-to-left page is wrapped in direction isolates (U+2066 … U+2069),
  // otherwise its full stops and numbers jump to the wrong end of the line.
  return borrowed && directionOf(language) === 'rtl' ? `\u2066${text}\u2069` : text;
};

const loadScriptFont = (code) => {
  const { font } = languageInfo(code);
  if (!font || document.querySelector(`link[data-script-font="${code}"]`)) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = fontHref(font);
  link.setAttribute('data-script-font', code);
  document.head.appendChild(link);
};

const LanguageContext = createContext(null);

export function LanguageProvider({ children }) {
  const language = useSyncExternalStore(subscribe, snapshot, () => DEFAULT);
  // Goes up when a downloaded language arrives, so that every t() call is evaluated again.
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = directionOf(language);
    loadScriptFont(language);
    if (TRANSLATIONS[language]) return undefined;
    let current = true;
    // A failed download (offline) leaves English on screen; choosing the language again retries.
    loadLanguage(language).then(() => { if (current) setRevision((n) => n + 1); }).catch(() => {});
    return () => { current = false; };
  }, [language]);

  const changeLanguage = useCallback((code) => {
    if (!CODES.includes(code)) return;
    memory = code;
    try { localStorage.setItem(KEY, code); } catch (e) { /* kept in memory for this page view */ }
    listeners.forEach((fn) => fn());
    if (!TRANSLATIONS[code]) loadLanguage(code).then(() => setRevision((n) => n + 1)).catch(() => {});
  }, []);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t = useCallback((key, vars) => translate(language, key, vars), [language, revision]);
  const value = useMemo(() => ({ language, locale: localeOf(language), changeLanguage, t, LANGUAGES }), [language, changeLanguage, t]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (ctx) return ctx;
  // Outside the provider (an isolated test or story) fall back to English instead of crashing.
  return { language: DEFAULT, locale: localeOf(DEFAULT), changeLanguage: () => {}, t: (key, vars) => translate(DEFAULT, key, vars), LANGUAGES };
}
