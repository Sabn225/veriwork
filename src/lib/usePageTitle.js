'use client';
import { useEffect } from 'react';
import { useLanguage } from './LanguageContext';

// Client pages cannot export Next metadata, so each one sets its own translated document title here.
// Next writes its default <title> again a moment after hydration (and when the route changes), which would silently undo a
// plain `document.title = …`. So the title is re-applied whenever the <title> changes while this page is still the one showing.
export function usePageTitle(key) {
  const { t } = useLanguage();
  const name = t(key);
  const title = /wellchance/i.test(name) ? name : `${name} – Wellchance`; // "Log in to Wellchance" already carries the brand
  useEffect(() => {
    const path = window.location.pathname;
    const apply = () => {
      if (window.location.pathname === path && document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
}
