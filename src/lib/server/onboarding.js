// Registration after sign-up: the saved steps, consent, identity documents and submission for review.
//
// Nothing here "verifies" anyone. Submitting puts the account in `pending_review`; a person (scripts/kyc-review.mjs) or an
// eKYC provider you connect has to decide. To add a provider (for example VNPT eKYC, FPT.AI eKYC, Sumsub, Veriff or
// Persona), send it the documents from submit() and let its signed callback call the same decision as review.js.
import { CONSENT_VERSION, FILE_KINDS, FILE_MAX_BYTES, SECRET_FIELDS, STEPS, STEP_FIELDS, payoutMethods, requiredFiles, validateStep } from '../accounts/rules.js';
import { btcEnabled } from './config.js';
import { open, openJson, seal, sealJson } from './crypto.js';
import { ApiError } from './errors.js';
import { limit } from './rateLimit.js';
import { deleteBlob, read, readBlob, saveBlob, transaction } from './store.js';

const SEALED_STEPS = new Set(['personal', 'identity', 'payout', 'company', 'billing']);
const EDITABLE = new Set(['incomplete', 'changes_requested']);
const context = (userId, name) => `vw:${userId}:${name}`;

export function stepData(user, step) {
  const saved = user.steps?.[step];
  if (!saved) return null;
  return SEALED_STEPS.has(step) ? openJson(saved.sealed, context(user.id, step)) : saved.data;
}

const allData = (user) => Object.fromEntries(STEPS[user.role].map((s) => [s, stepData(user, s)]).filter(([, v]) => v));

export const mask = (value) => {
  const s = String(value || '');
  if (!s) return '';
  if (s.includes('@')) { const [name, domain] = s.split('@'); return `${name.slice(0, 2)}•••@${domain}`; }
  return `•••• ${s.slice(-4)}`;
};

function publicData(step, data) {
  const secret = SECRET_FIELDS[step];
  if (!secret) return data;
  const out = { ...data, masked: {} };
  for (const field of secret) if (data[field]) { out.masked[field] = mask(data[field]); out[field] = ''; }
  return out;
}

const legalNameOf = (user) => stepData(user, 'identity')?.legalName || '';
const rulesContext = (user, now) => ({ role: user.role, country: user.country, legalName: legalNameOf(user), btcEnabled: btcEnabled(), now: new Date(now) });

// A step counts as done only if what is saved still passes today's rules (an ID can expire between saving and submitting).
function progress(user, now) {
  const data = allData(user);
  const ctx = rulesContext(user, now);
  const done = STEPS[user.role].filter((s) => s !== 'review' && (s === 'documents'
    ? Boolean(data.identity && data.company) && requiredFiles(user.role, data).filter((k) => k === 'business_license' || k === 'authorization').every((k) => user.documents[k])
    : data[s] && Object.keys(validateStep(s, data[s], ctx)).length === 0
      && (s !== 'identity' || requiredFiles(user.role, data).filter((k) => k !== 'business_license' && k !== 'authorization').every((k) => user.documents[k]))));
  return { data, done };
}

function view(user, now) {
  const { data, done } = progress(user, now);
  return {
    role: user.role, status: user.status, country: user.country, companyName: user.companyName,
    data: Object.fromEntries(Object.entries(data).map(([s, v]) => [s, publicData(s, v)])),
    documents: Object.fromEntries(Object.entries(user.documents || {}).map(([k, d]) => [k, { name: d.name, size: d.size, type: d.type, at: d.at }])),
    consent: Boolean(user.consent && user.consent.version === CONSENT_VERSION),
    done,
    payoutMethods: payoutMethods(user.country, { btcEnabled: btcEnabled() }),
    reviewNote: user.status === 'changes_requested' || user.status === 'rejected' ? user.review?.note || '' : '',
  };
}

const editable = (user) => { if (!EDITABLE.has(user.status)) throw new ApiError('LOCKED', 409); };

export async function getOnboarding(me, now = Date.now()) {
  return read((db) => view(db.users[me.id], now));
}

export async function saveStep(me, { step, values }, now = Date.now()) {
  if (!STEPS[me.role].includes(step) || step === 'review' || step === 'documents') throw new ApiError('VALIDATION', 422);
  limit(`save:${me.id}`, 120, 3_600_000, now);
  return transaction((db) => {
    const user = db.users[me.id];
    editable(user);
    if (step === 'identity' && !(user.consent && user.consent.version === CONSENT_VERSION)) throw new ApiError('CONSENT_REQUIRED', 403);
    const previous = stepData(user, step);
    const next = {};
    for (const field of STEP_FIELDS[step]) {
      let value = values?.[field];
      if (typeof value === 'string') value = value.normalize('NFC').trim().slice(0, 4000);
      if (value !== undefined) next[field] = value;
    }
    // an empty secret field keeps the saved value, as long as it is still the same kind of thing
    const sameKind = step === 'identity' ? previous?.docType === next.docType && previous?.idCountry === next.idCountry
      : step === 'payout' ? previous?.method === next.method : false;
    if (sameKind) for (const field of SECRET_FIELDS[step]) if (!next[field] && previous[field]) next[field] = previous[field];
    const errors = validateStep(step, next, rulesContext(user, now));
    if (Object.keys(errors).length) throw new ApiError('VALIDATION', 422, '', errors);
    user.steps[step] = SEALED_STEPS.has(step) ? { sealed: sealJson(next, context(user.id, step)), at: now } : { data: next, at: now };
    return view(user, now);
  });
}

// Explicit consent to process identity data, recorded with its version before any document is accepted.
export async function giveConsent(me, { accept }, now = Date.now()) {
  if (accept !== true) throw new ApiError('CONSENT_REQUIRED', 403);
  return transaction((db) => {
    const user = db.users[me.id];
    editable(user);
    user.consent = { version: CONSENT_VERSION, at: new Date(now).toISOString() };
    return view(user, now);
  });
}

// The type is read from the file's first bytes; the name and the type the browser claims are not trusted.
export function sniffType(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length > 5 && buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return '';
}

export async function addDocument(me, { kind, name, buffer }, now = Date.now()) {
  if (!Object.prototype.hasOwnProperty.call(FILE_KINDS, kind)) throw new ApiError('VALIDATION', 422);
  limit(`upload:${me.id}`, 60, 3_600_000, now);
  if (!buffer || !buffer.length) throw new ApiError('FILE_TYPE', 422);
  if (buffer.length > FILE_MAX_BYTES) throw new ApiError('FILE_TOO_LARGE', 413);
  const type = sniffType(buffer);
  if (!FILE_KINDS[kind].includes(type)) throw new ApiError('FILE_TYPE', 422);
  const current = await read((db) => db.users[me.id]);
  editable(current);
  if (!(current.consent && current.consent.version === CONSENT_VERSION)) throw new ApiError('CONSENT_REQUIRED', 403);
  const blob = await saveBlob(seal(buffer, context(me.id, `file:${kind}`)));
  let replaced;
  try {
    const result = await transaction((db) => {
      const user = db.users[me.id];
      editable(user);
      replaced = user.documents[kind]?.blob;
      user.documents[kind] = { blob, type, size: buffer.length, name: String(name || kind).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(-80), at: new Date(now).toISOString() };
      return view(user, now);
    });
    if (replaced) await deleteBlob(replaced);
    return result;
  } catch (error) {
    await deleteBlob(blob);
    throw error;
  }
}

export async function removeDocument(me, { kind }, now = Date.now()) {
  let removed;
  const result = await transaction((db) => {
    const user = db.users[me.id];
    editable(user);
    if (Object.prototype.hasOwnProperty.call(user.documents, kind)) { removed = user.documents[kind].blob; delete user.documents[kind]; }
    return view(user, now);
  });
  if (removed) await deleteBlob(removed);
  return result;
}

export async function submit(me, now = Date.now()) {
  return transaction((db) => {
    const user = db.users[me.id];
    editable(user);
    const { done } = progress(user, now);
    const missing = STEPS[user.role].filter((s) => s !== 'review' && !done.includes(s));
    if (missing.length) throw new ApiError('INCOMPLETE', 422, '', Object.fromEntries(missing.map((s) => [s, 'form.required'])));
    user.status = 'pending_review';
    user.review = { submittedAt: new Date(now).toISOString() };
    return view(user, now);
  });
}

// For reviewers only (scripts/kyc-review.mjs). Never expose this over HTTP without staff sign-in and an access log.
export async function openDocument(user, kind) {
  const doc = user.documents[kind];
  return doc ? { ...doc, buffer: open(await readBlob(doc.blob), context(user.id, `file:${kind}`)) } : null;
}
export { allData };
