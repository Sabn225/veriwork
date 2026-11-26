'use client';
import { useCallback, useSyncExternalStore } from 'react';

// Theme handling shared by the site header, auth screens, app header and Settings → Appearance.
//
//   preference: what the person chose: 'light' | 'dark' | 'system'   (stored in localStorage under THEME_KEY; 'system' stores nothing)
//   theme:      what is actually shown: 'light' | 'dark'             (the data-theme attribute on <html>)
//
// app/layout.jsx sets data-theme before first paint, so there is no flash. This module keeps it in sync afterwards.
export const THEME_KEY = 'veriwork-theme';

const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

const systemDark = () => typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches;

export function readPreference() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch (e) {
    return 'system';
  }
}

export function applyPreference(preference) {
  const theme = preference === 'system' ? (systemDark() ? 'dark' : 'light') : preference;
  document.documentElement.setAttribute('data-theme', theme);
  try {
    if (preference === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, preference);
  } catch (e) { /* storage blocked: the choice still applies for this page view */ }
  notify();
}

const readTheme = () => (document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');

function subscribe(callback) {
  listeners.add(callback);
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  // Follow the operating system live, but only while the person has not picked a theme themselves.
  const onSystemChange = () => { if (readPreference() === 'system') applyPreference('system'); };
  media.addEventListener('change', onSystemChange);
  const onStorage = (e) => { if (e.key === THEME_KEY) { applyPreference(readPreference()); } };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(callback);
    observer.disconnect();
    media.removeEventListener('change', onSystemChange);
    window.removeEventListener('storage', onStorage);
  };
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, readTheme, () => 'light');
  const preference = useSyncExternalStore(subscribe, readPreference, () => 'system');
  const setPreference = useCallback((next) => applyPreference(next), []);
  const toggle = useCallback(() => applyPreference(readTheme() === 'dark' ? 'light' : 'dark'), []);
  return { theme, preference, setPreference, toggle };
}
