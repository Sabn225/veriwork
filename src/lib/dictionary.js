// All site copy. English and Vietnamese are complete and live in one file per area so that people (and tools) working
// on one page never touch another page's wording:
//
//   dictionary.site.js         public website (navigation, footer, hero, sections, explorer)
//   dictionary.auth.js         login, sign up, forgot / reset password, form errors
//   dictionary.ui.js           shared UI kit (dialogs, toasts, search, password meter)
//   dictionary.app.js          workspace shell + pieces shared by its pages (nav, common actions, statuses, form labels)
//   dictionary.dashboard.js    ┐
//   dictionary.profile.js      │
//   dictionary.trustscore.js   │ one file per workspace page
//   dictionary.projects.js     │
//   dictionary.services.js     │
//   dictionary.settings.js     ┘
//   dictionary.account.js      account choice, sign-up, email check, onboarding / KYC, payout and billing details
//   dictionary.finance*.js     the money screens (payout engine demo): shared words and statuses, then one file per area
//
// The other 14 languages (lib/languages.js) have one generated file each in lib/locales/, downloaded when first chosen.
// They cover the public site, sign-in, the shared UI kit, the workspace frame and registration (the site, auth, ui, app
// and account files above, plus the fin.nav.* menu labels). The workspace pages themselves and the money screens show
// English in those languages.
//
// Add a key to BOTH the _EN and _VI object of its file; add it to lib/locales/ as well if it belongs to a covered area.
// Look-ups go through t() in LanguageContext.jsx; a key missing in a language falls back to English, and a key missing
// everywhere shows the key itself (and warns in development).
import { SITE_EN, SITE_VI } from './dictionary.site.js';
import { AUTH_EN, AUTH_VI } from './dictionary.auth.js';
import { UI_EN, UI_VI } from './dictionary.ui.js';
import { APP_EN, APP_VI } from './dictionary.app.js';
import { DASHBOARD_EN, DASHBOARD_VI } from './dictionary.dashboard.js';
import { PROFILE_EN, PROFILE_VI } from './dictionary.profile.js';
import { TRUSTSCORE_EN, TRUSTSCORE_VI } from './dictionary.trustscore.js';
import { PROJECTS_EN, PROJECTS_VI } from './dictionary.projects.js';
import { SERVICES_EN, SERVICES_VI } from './dictionary.services.js';
import { SETTINGS_EN, SETTINGS_VI } from './dictionary.settings.js';
import { ACCOUNT_EN, ACCOUNT_VI } from './dictionary.account.js';
import { FINANCE_EN, FINANCE_VI } from './dictionary.finance.js';
import { FINANCE_EMPLOYER_EN, FINANCE_EMPLOYER_VI } from './dictionary.finance.employer.js';
import { FINANCE_WORKER_EN, FINANCE_WORKER_VI } from './dictionary.finance.worker.js';
import { FINANCE_ADMIN_EN, FINANCE_ADMIN_VI } from './dictionary.finance.admin.js';
import { FINANCE_FOUNDER_EN, FINANCE_FOUNDER_VI } from './dictionary.finance.founder.js';

export const TRANSLATIONS = {
  en: {
    ...SITE_EN, ...AUTH_EN, ...UI_EN, ...APP_EN,
    ...DASHBOARD_EN, ...PROFILE_EN, ...TRUSTSCORE_EN, ...PROJECTS_EN, ...SERVICES_EN, ...SETTINGS_EN,
    ...ACCOUNT_EN,
    ...FINANCE_EN, ...FINANCE_EMPLOYER_EN, ...FINANCE_WORKER_EN, ...FINANCE_ADMIN_EN, ...FINANCE_FOUNDER_EN,
  },
  vi: {
    ...SITE_VI, ...AUTH_VI, ...UI_VI, ...APP_VI,
    ...DASHBOARD_VI, ...PROFILE_VI, ...TRUSTSCORE_VI, ...PROJECTS_VI, ...SERVICES_VI, ...SETTINGS_VI,
    ...ACCOUNT_VI,
    ...FINANCE_VI, ...FINANCE_EMPLOYER_VI, ...FINANCE_WORKER_VI, ...FINANCE_ADMIN_VI, ...FINANCE_FOUNDER_VI,
  },
};

// Spelled out one by one so that the bundler makes a separate file of each language.
const LOADERS = {
  'zh-CN': () => import('./locales/zh-CN.js'),
  es: () => import('./locales/es.js'),
  hi: () => import('./locales/hi.js'),
  ar: () => import('./locales/ar.js'),
  pt: () => import('./locales/pt.js'),
  fr: () => import('./locales/fr.js'),
  ru: () => import('./locales/ru.js'),
  id: () => import('./locales/id.js'),
  de: () => import('./locales/de.js'),
  ja: () => import('./locales/ja.js'),
  ko: () => import('./locales/ko.js'),
  tr: () => import('./locales/tr.js'),
  it: () => import('./locales/it.js'),
  th: () => import('./locales/th.js'),
};

export async function loadLanguage(code) {
  if (TRANSLATIONS[code] || !LOADERS[code]) return;
  TRANSLATIONS[code] = (await LOADERS[code]()).default;
}
