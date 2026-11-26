// The rules of registration, in one place. The forms use them to guide the person; the server runs the very same
// functions again and is the one that decides. Every error is a dictionary key (lib/dictionary.account.js).
// No React and no Node in here.
import { COUNTRIES } from './countries.js';
import { isBitcoinAddress } from './btc.js';

export { COUNTRIES };

export const ROLES = ['freelancer', 'business'];
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;
export const MIN_AGE = 18;
export const TERMS_VERSION = '2026-11';
export const CONSENT_VERSION = '2026-11';

export const STEPS = {
  freelancer: ['profile', 'personal', 'identity', 'payout', 'review'],
  business: ['company', 'identity', 'documents', 'billing', 'review'],
};

export const CATEGORIES = ['writing', 'design', 'development', 'marketing', 'data'];
export const EXPERIENCE_LEVELS = ['entry', 'intermediate', 'expert'];
export const LANGUAGE_LEVELS = ['basic', 'conversational', 'fluent', 'native'];
export const SPOKEN_LANGUAGES = ['vi', 'en', 'zh', 'es', 'hi', 'ar', 'pt', 'fr', 'ru', 'id', 'de', 'ja', 'ko', 'tr', 'it', 'th', 'bn', 'ur', 'fa', 'pl', 'uk', 'nl', 'ms', 'fil', 'km', 'lo', 'my', 'sv', 'he', 'el'];
export const ENTITY_TYPES = ['company', 'household', 'individual'];
export const COMPANY_SIZES = ['1', '2-10', '11-50', '51-200', '201+'];
export const INDUSTRIES = ['tech', 'commerce', 'education', 'media', 'finance', 'manufacturing', 'hospitality', 'events', 'health', 'other'];

export const FILE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_TYPES = ['image/jpeg', 'image/png'];
export const DOCUMENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'];
export const FILE_KINDS = {
  id_front: IMAGE_TYPES,
  id_back: IMAGE_TYPES,
  selfie: IMAGE_TYPES,
  business_license: DOCUMENT_TYPES,
  authorization: DOCUMENT_TYPES,
};

// Fields whose saved value is never sent back to the browser: the form shows a masked copy, and an empty field keeps what is saved.
export const SECRET_FIELDS = { identity: ['docNumber'], payout: ['accountNumber', 'paypalEmail', 'payoneerEmail', 'btcAddress'] };

// Listed so the form has something to choose from; confirm against the current NAPAS member list before production.
export const VN_BANKS = [
  ['VCB', 'Vietcombank'], ['BIDV', 'BIDV'], ['CTG', 'VietinBank'], ['AGR', 'Agribank'], ['TCB', 'Techcombank'], ['MB', 'MB Bank'],
  ['ACB', 'ACB'], ['VPB', 'VPBank'], ['TPB', 'TPBank'], ['STB', 'Sacombank'], ['HDB', 'HDBank'], ['VIB', 'VIB'], ['SHB', 'SHB'],
  ['SSB', 'SeABank'], ['OCB', 'OCB'], ['MSB', 'MSB'], ['EIB', 'Eximbank'], ['LPB', 'LPBank'], ['NAB', 'Nam A Bank'], ['PVCB', 'PVcomBank'],
];

// Where crypto cannot lawfully be used to pay people, or is banned outright. Vietnam: the State Bank does not allow it as a means of
// payment. HAVE A LAWYER REVIEW THIS LIST (and your own licence position) before turning Bitcoin on.
export const BTC_BLOCKED_COUNTRIES = ['VN', 'CN', 'BD', 'NP', 'DZ', 'MA', 'EG', 'AF', 'BO', 'QA', 'IR', 'KP', 'CU', 'SY', 'RU', 'ID', 'TR'];
// Where PayPal accounts are not offered. Check PayPal's own country list before production.
export const PAYPAL_UNAVAILABLE = ['BD', 'PK', 'IR', 'KP', 'SY', 'CU', 'AF', 'LY', 'SD', 'MM'];

// Ordered by what people in that country are most likely to use; the first one is marked "recommended".
export function payoutMethods(country, { btcEnabled = false } = {}) {
  const list = country === 'VN' ? ['bank', 'payoneer', 'paypal'] : ['bank', 'paypal', 'payoneer'];
  if (btcEnabled && !BTC_BLOCKED_COUNTRIES.includes(country)) list.push('btc');
  return list.filter((m) => m !== 'paypal' || !PAYPAL_UNAVAILABLE.includes(country));
}

export const billingMethods = (country) => (PAYPAL_UNAVAILABLE.includes(country) ? ['bank', 'card'] : ['bank', 'card', 'paypal']);

export const docTypesFor = (idCountry) => (idCountry === 'VN' ? ['vn_id', 'passport'] : ['passport', 'national_id', 'driver_license']);

export function requiredFiles(role, data) {
  const files = [];
  const type = data.identity?.docType;
  if (type) files.push('id_front', ...(type === 'passport' ? [] : ['id_back']), 'selfie');
  if (role === 'business' && data.company?.entityType !== 'individual') {
    files.push('business_license');
    if (data.identity && data.identity.isLegalRep === false) files.push('authorization');
  }
  return files;
}

const text = (v) => (typeof v === 'string' ? v.trim() : '');
export const isEmail = (v) => text(v).length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(v));
export const isPhone = (v) => /^\+?\d{8,15}$/.test(text(v).replace(/[\s().-]/g, ''));
export const isHttpUrl = (v) => {
  try { const u = new URL(text(v)); return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.'); } catch (e) { return false; }
};
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(text(v)) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export function ageOn(dob, now = new Date()) {
  const [y, m, d] = dob.split('-').map(Number);
  const age = now.getUTCFullYear() - y;
  const before = now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d);
  return before ? age - 1 : age;
}

// "Nguyễn Văn A" and "NGUYEN VAN A" are the same name; word order does not matter. Works for non-Latin names too.
export function namesMatch(a, b) {
  const tokens = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).sort().join(' ');
  return tokens(a) !== '' && tokens(a) === tokens(b);
}

export function validDocNumber(type, number) {
  const n = text(number).replace(/[\s.-]/g, '').toUpperCase();
  if (type === 'vn_id') return /^\d{12}$/.test(n);
  if (type === 'passport') return /^[A-Z0-9]{6,12}$/.test(n);
  return /^[A-Z0-9]{5,20}$/.test(n);
}

// Vietnam: 10 digits, 10-3 for a branch, or the 12-digit personal identification number used by households.
export const validTaxCode = (country, code) => (country === 'VN' ? /^(\d{10}(-?\d{3})?|\d{12})$/.test(text(code)) : /^[A-Za-z0-9 .\/-]{4,30}$/.test(text(code)));

export function validateSignup(role, v) {
  const e = {};
  if (!ROLES.includes(role)) e.role = 'form.required';
  for (const field of ['firstName', 'lastName']) {
    if (!text(v[field])) e[field] = 'form.required';
    else if (text(v[field]).length > 60) e[field] = 'acc.err.tooLong';
  }
  if (!isEmail(v.email)) e.email = 'err.email';
  const pw = String(v.password || '');
  if (pw.length < PASSWORD_MIN) e.password = 'err.passwordShort';
  else if (pw.length > PASSWORD_MAX) e.password = 'acc.err.tooLong';
  if (!COUNTRIES.includes(v.country)) e.country = 'form.required';
  if (role === 'business') {
    if (text(v.companyName).length < 2) e.companyName = 'form.required';
    else if (text(v.companyName).length > 120) e.companyName = 'acc.err.tooLong';
  }
  if (v.acceptTerms !== true) e.acceptTerms = 'acc.err.terms';
  return e;
}

const need = (e, v, field, max = 200) => {
  if (!text(v[field])) e[field] = 'form.required';
  else if (text(v[field]).length > max) e[field] = 'acc.err.tooLong';
};

const VALIDATORS = {
  profile(v) {
    const e = {};
    need(e, v, 'title', 80);
    if (!CATEGORIES.includes(v.category)) e.category = 'form.required';
    if (!EXPERIENCE_LEVELS.includes(v.experience)) e.experience = 'form.required';
    const skills = Array.isArray(v.skills) ? v.skills : [];
    if (skills.length < 1) e.skills = 'acc.err.skills';
    else if (skills.length > 15 || skills.some((s) => !text(s) || text(s).length > 40)) e.skills = 'acc.err.skillsMax';
    const spoken = Array.isArray(v.languages) ? v.languages : [];
    if (!spoken.length || spoken.some((l) => !SPOKEN_LANGUAGES.includes(l?.code) || !LANGUAGE_LEVELS.includes(l?.level))) e.languages = 'acc.err.languages';
    if (text(v.bio).length < 50) e.bio = 'acc.err.bio';
    else if (text(v.bio).length > 2000) e.bio = 'acc.err.tooLong';
    if (text(String(v.rate ?? '')) && !(Number(v.rate) > 0 && Number(v.rate) <= 1000)) e.rate = 'acc.err.rate';
    if (text(v.portfolio) && !isHttpUrl(v.portfolio)) e.portfolio = 'acc.err.url';
    return e;
  },
  personal(v, { now }) {
    const e = {};
    if (!isDate(v.dob)) e.dob = 'acc.err.date';
    else if (ageOn(v.dob, now) < MIN_AGE) e.dob = 'acc.err.age';
    else if (ageOn(v.dob, now) > 120) e.dob = 'acc.err.date';
    if (!isPhone(v.phone)) e.phone = 'acc.err.phone';
    need(e, v, 'address', 200);
    need(e, v, 'city', 80);
    if (text(v.postalCode).length > 20) e.postalCode = 'acc.err.tooLong';
    return e;
  },
  company(v, { country }) {
    const e = {};
    if (!ENTITY_TYPES.includes(v.entityType)) e.entityType = 'form.required';
    need(e, v, 'legalName', 160);
    if (v.entityType !== 'individual' && !validTaxCode(country, v.taxCode)) e.taxCode = 'acc.err.taxCode';
    need(e, v, 'address', 200);
    need(e, v, 'city', 80);
    if (text(v.website) && !isHttpUrl(v.website)) e.website = 'acc.err.url';
    if (!INDUSTRIES.includes(v.industry)) e.industry = 'form.required';
    if (v.entityType !== 'individual' && !COMPANY_SIZES.includes(v.size)) e.size = 'form.required';
    if (!isPhone(v.phone)) e.phone = 'acc.err.phone';
    return e;
  },
  identity(v, { role, now }) {
    const e = {};
    need(e, v, 'legalName', 120);
    if (!COUNTRIES.includes(v.idCountry)) e.idCountry = 'form.required';
    if (!docTypesFor(v.idCountry).includes(v.docType)) e.docType = 'form.required';
    else if (!validDocNumber(v.docType, v.docNumber)) e.docNumber = v.docType === 'vn_id' ? 'acc.err.vnId' : 'acc.err.docNumber';
    const noExpiry = v.noExpiry === true && v.docType !== 'passport';
    if (!noExpiry) {
      if (!isDate(v.expiry)) e.expiry = 'acc.err.date';
      else if (Date.parse(`${v.expiry}T23:59:59Z`) < now.getTime()) e.expiry = 'acc.err.expired';
    }
    if (!isDate(v.dob)) { if (role === 'business') e.dob = 'acc.err.date'; } else if (ageOn(v.dob, now) < MIN_AGE) e.dob = 'acc.err.age';
    if (role === 'business') {
      need(e, v, 'position', 80);
      if (typeof v.isLegalRep !== 'boolean') e.isLegalRep = 'form.required';
    }
    return e;
  },
  documents() { return {}; },
  payout(v, { country, legalName, btcEnabled }) {
    const e = {};
    if (!payoutMethods(country, { btcEnabled }).includes(v.method)) return { method: 'acc.err.method' };
    if (v.method === 'bank') {
      if (country === 'VN') {
        if (!VN_BANKS.some(([code]) => code === v.bankCode)) e.bankCode = 'form.required';
        if (!/^\d{6,19}$/.test(text(v.accountNumber).replace(/\s/g, ''))) e.accountNumber = 'acc.err.account';
      } else {
        need(e, v, 'bankName', 100);
        if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(text(v.swift).toUpperCase())) e.swift = 'acc.err.swift';
        if (!/^[A-Z0-9]{6,34}$/.test(text(v.accountNumber).replace(/[\s-]/g, '').toUpperCase())) e.accountNumber = 'acc.err.account';
      }
      if (!text(v.holderName)) e.holderName = 'form.required';
      else if (legalName && !namesMatch(v.holderName, legalName)) e.holderName = 'acc.err.nameMatch';
    }
    if (v.method === 'paypal' && !isEmail(v.paypalEmail)) e.paypalEmail = 'err.email';
    if (v.method === 'payoneer' && !isEmail(v.payoneerEmail)) e.payoneerEmail = 'err.email';
    if (v.method === 'btc') {
      if (!isBitcoinAddress(v.btcAddress)) e.btcAddress = 'acc.err.btc';
      if (v.btcRisk !== true) e.btcRisk = 'acc.err.btcRisk';
    }
    return e;
  },
  billing(v, { country }) {
    const e = {};
    if (!billingMethods(country).includes(v.method)) e.method = 'acc.err.method';
    if (!isEmail(v.billingEmail)) e.billingEmail = 'err.email';
    need(e, v, 'invoiceName', 160);
    need(e, v, 'invoiceAddress', 240);
    return e;
  },
};

// context: { role, country, legalName, btcEnabled, now }  → { field: dictionaryKey }, empty when the step is acceptable
export function validateStep(step, values, context = {}) {
  const check = Object.prototype.hasOwnProperty.call(VALIDATORS, step) ? VALIDATORS[step] : null;
  if (!check) return { step: 'form.required' };
  return check(values || {}, { now: new Date(), ...context });
}

// The only keys the server keeps for each step; anything else a request carries is dropped.
export const STEP_FIELDS = {
  profile: ['title', 'category', 'experience', 'skills', 'languages', 'bio', 'rate', 'portfolio'],
  personal: ['dob', 'phone', 'address', 'city', 'postalCode'],
  company: ['entityType', 'legalName', 'tradeName', 'taxCode', 'address', 'city', 'website', 'industry', 'size', 'phone'],
  identity: ['legalName', 'idCountry', 'docType', 'docNumber', 'expiry', 'noExpiry', 'dob', 'position', 'isLegalRep'],
  documents: [],
  payout: ['method', 'bankCode', 'bankName', 'swift', 'accountNumber', 'holderName', 'paypalEmail', 'payoneerEmail', 'btcAddress', 'btcRisk'],
  billing: ['method', 'billingEmail', 'invoiceName', 'invoiceAddress'],
};

// Where a signed-in person belongs next.
export function nextRoute(user) {
  if (!user) return '/login';
  if (!user.emailVerified) return '/verify-email';
  if (user.status === 'incomplete' || user.status === 'changes_requested') return '/onboarding';
  return user.role === 'business' ? '/employer' : '/dashboard';
}
