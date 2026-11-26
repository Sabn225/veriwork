'use client';
// Country and language names come from the browser (Intl.DisplayNames) in the visitor's language, so no name lists have to be translated.
// The server and the browser ship different name data, so names are filled in only once the page is running in the browser.
// Rendering them on the server would make React report a hydration mismatch.
import { useMemo, useSyncExternalStore } from 'react';
import { COUNTRIES, SPOKEN_LANGUAGES } from '../../lib/accounts/rules';
import { useLanguage } from '../../lib/LanguageContext';

function namer(locale, type) {
  try {
    const names = new Intl.DisplayNames([locale, 'en'], { type });
    return (code) => names.of(code) || code;
  } catch (e) {
    return (code) => code;
  }
}

const noSubscription = () => () => {};
const useInBrowser = () => useSyncExternalStore(noSubscription, () => true, () => false);

function useOptions(codes, type) {
  const { locale } = useLanguage();
  const inBrowser = useInBrowser();
  return useMemo(() => {
    if (!inBrowser) return [];
    const name = namer(locale, type);
    const order = new Intl.Collator(locale);
    return codes.map((code) => ({ value: code, label: name(code) })).sort((a, b) => order.compare(a.label, b.label));
  }, [codes, type, locale, inBrowser]);
}

export const useCountryOptions = () => useOptions(COUNTRIES, 'region');
export const useSpokenLanguageOptions = () => useOptions(SPOKEN_LANGUAGES, 'language');

export function useNames() {
  const { locale } = useLanguage();
  return useMemo(() => ({ country: namer(locale, 'region'), language: namer(locale, 'language') }), [locale]);
}
