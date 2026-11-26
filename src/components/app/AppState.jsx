'use client';
import { createContext, useCallback, useContext, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { INITIAL_STATE, NOTIFICATIONS, loc } from '../../lib/sampleApp';
import { useLanguage } from '../../lib/LanguageContext';
import { useTheme } from '../../lib/theme';

// ---------------------------------------------------------------------------------------------------------------------
// Workspace state for every signed-in page. Everything here is SAMPLE DATA held in memory (lib/sampleApp.js):
// edits survive navigation between workspace pages but not a reload, and nothing is sent to a server.
// When a backend exists, replace INITIAL_STATE with fetched data and have `dispatch` call your API first.
//
//   const { state, dispatch, completion, counts, checklist, sidebar, mobileNav, theme, language } = useApp();
//
// dispatch actions
//   { type: 'user', patch }                      merge into state.user (name, headline, location, about)
//   { type: 'photo', url }                       profile photo (an object URL; the previous one is released)
//   { type: 'add', list, item }                  list: experience | education | skills | portfolio | achievements | services  (id is generated)
//   { type: 'update', list, id, patch }          { type: 'remove', list, id }
//   { type: 'toggleSaved', id }                  save / unsave a project (state.saved holds project ids)
//   { type: 'apply', projectId, when, note }     adds an application with status "submitted"
//   { type: 'withdraw', id }                     application → "withdrawn"
//   { type: 'pref', group, key, value }          privacy / notifications switches
//   { type: 'notify', item } · { type: 'notifRead', id } · { type: 'notifReadAll' } · { type: 'notifClear' }
//   { type: 'reset' }                            back to the sample data
// ---------------------------------------------------------------------------------------------------------------------

const AppContext = createContext(null);

const LISTS = ['experience', 'education', 'skills', 'portfolio', 'achievements', 'services'];
// Newest first, except skills (chips read better in the order they were added).
const APPEND = new Set(['skills']);

const init = () => ({ ...INITIAL_STATE, notifications: NOTIFICATIONS });

function reducer(state, action) {
  switch (action.type) {
    case 'user':
      return { ...state, user: { ...state.user, ...action.patch } };
    case 'photo':
      return { ...state, photoUrl: action.url || '' };
    case 'add': {
      if (!LISTS.includes(action.list)) return state;
      const next = APPEND.has(action.list) ? [...state[action.list], action.item] : [action.item, ...state[action.list]];
      return { ...state, [action.list]: next };
    }
    case 'update':
      if (!LISTS.includes(action.list)) return state;
      return { ...state, [action.list]: state[action.list].map((it) => (it.id === action.id ? { ...it, ...action.patch } : it)) };
    case 'remove':
      if (!LISTS.includes(action.list)) return state;
      return { ...state, [action.list]: state[action.list].filter((it) => it.id !== action.id) };
    case 'toggleSaved':
      return { ...state, saved: state.saved.includes(action.id) ? state.saved.filter((id) => id !== action.id) : [...state.saved, action.id] };
    case 'apply':
      return { ...state, applications: [{ id: action.id, projectId: action.projectId, status: 'submitted', when: action.when, note: action.note || '' }, ...state.applications] };
    case 'withdraw':
      return { ...state, applications: state.applications.map((a) => (a.id === action.id ? { ...a, status: 'withdrawn' } : a)) };
    case 'pref':
      return { ...state, prefs: { ...state.prefs, [action.group]: { ...state.prefs[action.group], [action.key]: action.value } } };
    case 'notify':
      return { ...state, notifications: [{ read: false, kind: 'tip', ...action.item }, ...state.notifications].slice(0, 20) };
    case 'notifRead':
      return { ...state, notifications: state.notifications.map((n) => (n.id === action.id ? { ...n, read: true } : n)) };
    case 'notifReadAll':
      return { ...state, notifications: state.notifications.map((n) => ({ ...n, read: true })) };
    case 'notifClear':
      return { ...state, notifications: [] };
    case 'reset':
      return init();
    default:
      return state;
  }
}

// YYYY-MM-DD in the visitor's own time zone (applications and sample dates are stored as plain dates).
export function todayISO() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---- sidebar: collapsed state is remembered per browser (a convenience, not part of the sample data) ----
const SIDEBAR_KEY = 'veriwork-sidebar';
const sidebarListeners = new Set();
let collapsedMemory = null;
const readCollapsed = () => {
  if (collapsedMemory !== null) return collapsedMemory;
  try { return localStorage.getItem(SIDEBAR_KEY) === 'collapsed'; } catch (e) { return false; }
};
const subscribeSidebar = (callback) => {
  sidebarListeners.add(callback);
  const onStorage = (e) => { if (e.key === SIDEBAR_KEY) { collapsedMemory = null; callback(); } };
  window.addEventListener('storage', onStorage);
  return () => { sidebarListeners.delete(callback); window.removeEventListener('storage', onStorage); };
};
const writeCollapsed = (value) => {
  collapsedMemory = value;
  try { localStorage.setItem(SIDEBAR_KEY, value ? 'collapsed' : 'expanded'); } catch (e) { /* kept for this page view only */ }
  sidebarListeners.forEach((fn) => fn());
};

export function AppStateProvider({ children }) {
  const [state, rawDispatch] = useReducer(reducer, undefined, init);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [previewDismissed, setPreviewDismissed] = useState(false);
  const collapsed = useSyncExternalStore(subscribeSidebar, readCollapsed, () => false);
  const { theme, preference, setPreference } = useTheme();
  const { language, changeLanguage } = useLanguage();
  const photoRef = useRef('');
  const counter = useRef(0);

  // Ids and object-URL clean-up are handled here, outside the pure reducer.
  const dispatch = useCallback((action) => {
    let next = action;
    const makeId = (prefix) => { counter.current += 1; return `${prefix}${Date.now().toString(36)}${counter.current}`; };
    if (action.type === 'add' && action.item && !action.item.id) next = { ...action, item: { ...action.item, id: makeId(action.list.slice(0, 2)) } };
    else if (action.type === 'apply' && !action.id) next = { ...action, id: makeId('ap') };
    else if (action.type === 'notify' && action.item && !action.item.id) next = { ...action, item: { ...action.item, id: makeId('n') } };
    else if (action.type === 'photo') {
      if (photoRef.current.startsWith('blob:')) URL.revokeObjectURL(photoRef.current);
      photoRef.current = action.url || '';
    }
    rawDispatch(next);
  }, []);

  const derived = useMemo(() => {
    const { experience, education, skills, portfolio, achievements, applications, saved, services, notifications, user, photoUrl } = state;
    const entries = [...experience, ...achievements];
    const counts = {
      verified: entries.filter((e) => e.status === 'verified').length,
      self: entries.filter((e) => e.status === 'self').length,
      pending: entries.filter((e) => e.status === 'pending').length,
      applications: applications.filter((a) => a.status !== 'withdrawn').length,
      saved: saved.length,
      services: services.filter((s) => s.status === 'active').length,
      unread: notifications.filter((n) => !n.read).length,
    };
    const aboutLength = loc(user.about, 'en').trim().length;
    const hasSelf = experience.some((e) => e.status === 'self');
    const checklist = [
      { id: 'photo', label: 'step.photo', done: Boolean(photoUrl), href: '/profile' },
      { id: 'about', label: 'step.about', done: aboutLength >= 40, href: '/profile#about' },
      { id: 'experience', label: 'step.experience', done: experience.length > 0, href: '/profile#experience' },
      { id: 'education', label: 'step.education', done: education.length > 0, href: '/profile#education' },
      { id: 'skills', label: 'step.skills', done: skills.length >= 3, href: '/profile#skills' },
      { id: 'portfolio', label: 'step.portfolio', done: portfolio.length > 0, href: '/profile#portfolio' },
      { id: 'verify', label: hasSelf ? 'step.verify' : 'step.verifyAny', done: counts.verified > 0, href: '/profile#experience' },
    ];
    const completion = Math.round((checklist.filter((c) => c.done).length / checklist.length) * 100);
    return { counts, checklist, completion };
  }, [state]);

  const sidebar = useMemo(() => ({
    collapsed,
    setCollapsed: writeCollapsed,
    toggleCollapsed: () => writeCollapsed(!readCollapsed()),
  }), [collapsed]);
  const mobileNav = useMemo(() => ({ open: mobileOpen, setOpen: setMobileOpen }), [mobileOpen]);
  const preview = useMemo(() => ({ dismissed: previewDismissed, dismiss: () => setPreviewDismissed(true) }), [previewDismissed]);

  const value = useMemo(() => ({
    state, dispatch, ...derived, sidebar, mobileNav, preview,
    theme, themePreference: preference, setThemePreference: setPreference,
    language, setLanguage: changeLanguage,
  }), [state, dispatch, derived, sidebar, mobileNav, preview, theme, preference, setPreference, language, changeLanguage]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp() must be used inside <AppStateProvider> (see app/(app)/layout.jsx).');
  return ctx;
}
