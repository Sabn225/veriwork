// Registration, sessions, identity data and review, driven through the same HTTP handlers the site uses.
//   node --test src/lib/server/tests/*.test.js
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { handleAuth, handleOnboarding, handleSession } from '../http.js';
import { decide, exportDocuments, showAccount } from '../review.js';
import { resetLimits } from '../rateLimit.js';
import { namesMatch, payoutMethods, validateStep } from '../../accounts/rules.js';
import { isBitcoinAddress } from '../../accounts/btc.js';

const ORIGIN = 'http://localhost:3000';
let dir; let mail = [];
const realLog = console.log;
before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'vw-accounts-'));
  process.env.AUTH_DATA_DIR = dir;
  console.log = (...a) => { const s = a.join(' '); if (s.includes('console mailer')) mail.push(s); else realLog(...a); };
});
after(async () => { console.log = realLog; await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { resetLimits(); mail = []; });

const headers = (cookie, extra = {}) => ({ host: 'localhost:3000', origin: ORIGIN, ...(cookie ? { cookie } : {}), ...extra });
async function auth(action, body, cookie, extra) {
  const res = await handleAuth(action, new Request(`${ORIGIN}/api/auth/${action}`, { method: 'POST', headers: headers(cookie, { 'content-type': 'application/json', ...extra }), body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json(), cookie: (res.headers.get('set-cookie') || '').split(';')[0], setCookie: res.headers.get('set-cookie') || '' };
}
async function onboard(action, body, cookie) {
  const init = action ? { method: 'POST', headers: headers(cookie, { 'content-type': 'application/json' }), body: JSON.stringify(body || {}) } : { method: 'GET', headers: headers(cookie) };
  const res = await handleOnboarding(action, new Request(`${ORIGIN}/api/onboarding`, init));
  return { status: res.status, body: await res.json() };
}
async function upload(cookie, kind, bytes, type = 'image/png') {
  const form = new FormData();
  form.set('kind', kind);
  form.set('file', new Blob([bytes], { type }), `${kind}.png`);
  const probe = new Request(`${ORIGIN}/api/onboarding/upload`, { method: 'POST', body: form });
  const raw = Buffer.from(await probe.arrayBuffer());
  const res = await handleOnboarding('upload', new Request(`${ORIGIN}/api/onboarding/upload`, {
    method: 'POST', headers: headers(cookie, { 'content-type': probe.headers.get('content-type'), 'content-length': String(raw.length) }), body: raw,
  }));
  return { status: res.status, body: await res.json() };
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('SECRET-PICTURE-BYTES')]);
const codeFromMail = () => mail.at(-1).match(/code is (\d{6})/)[1];

async function register(role, email, country = 'VN') {
  const r = await auth('signup', { role, email, firstName: 'An', lastName: 'Nguyễn Văn', password: 'correct horse 9', country, companyName: 'Công ty Mẫu', acceptTerms: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const v = await auth('verify-email', { code: codeFromMail() }, r.cookie);
  assert.equal(v.status, 200);
  return r.cookie;
}

const PROFILE = { title: 'Content writer', category: 'writing', experience: 'entry', skills: ['SEO'], languages: [{ code: 'vi', level: 'native' }], bio: 'I write clear, researched articles for small businesses and student groups.', rate: '', portfolio: '' };
const PERSONAL = { dob: '2000-05-20', phone: '+84 912 345 678', address: '1 Đại Cồ Việt', city: 'Hà Nội', postalCode: '' };
const IDENTITY = { legalName: 'Nguyễn Văn An', idCountry: 'VN', docType: 'vn_id', docNumber: '001200012345', expiry: '2040-05-20', noExpiry: false };
const BANK = { method: 'bank', bankCode: 'VCB', accountNumber: '0123456789012', holderName: 'NGUYEN VAN AN' };

test('sign-up validates, hashes the password and sets an HttpOnly cookie', async () => {
  const bad = await auth('signup', { role: 'admin', email: 'x', password: '1' });
  assert.equal(bad.status, 422);
  for (const f of ['role', 'email', 'password', 'firstName', 'country', 'acceptTerms']) assert.ok(bad.body.fields[f], f);
  const ok = await auth('signup', { role: 'freelancer', email: 'New@Example.com', firstName: 'A', lastName: 'B', password: 'correct horse 9', country: 'VN', acceptTerms: true });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.email, 'new@example.com');
  assert.equal(ok.body.user.next, '/verify-email');
  assert.match(ok.setCookie, /HttpOnly; SameSite=Lax/);
  assert.equal(ok.body.user.passwordHash, undefined);
  const raw = await readFile(path.join(dir, 'accounts.json'), 'utf8');
  assert.ok(!raw.includes('correct horse 9'));
  assert.ok(!raw.includes(ok.cookie.split('=')[1]), 'the session token itself is not stored');
  assert.ok(!raw.includes(codeFromMail() + '"'), 'the code itself is not stored');
  const again = await auth('signup', { role: 'business', email: 'new@example.com', firstName: 'A', lastName: 'B', password: 'correct horse 9', country: 'VN', companyName: 'Co', acceptTerms: true });
  assert.equal(again.body.error, 'EMAIL_TAKEN');
});

test('email must be verified before onboarding; wrong codes run out', async () => {
  const r = await auth('signup', { role: 'freelancer', email: 'code@example.com', firstName: 'A', lastName: 'B', password: 'correct horse 9', country: 'VN', acceptTerms: true });
  assert.equal((await onboard('', null, r.cookie)).body.error, 'EMAIL_UNVERIFIED');
  const right = codeFromMail();
  const wrong = right === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i += 1) assert.equal((await auth('verify-email', { code: wrong }, r.cookie)).body.error, 'CODE_INVALID');
  assert.equal((await auth('verify-email', { code: right }, r.cookie)).body.error, 'CODE_EXPIRED');
  assert.equal((await auth('resend-code', {}, r.cookie)).body.error, 'RATE_LIMITED', 'one code per minute');
});

test('other sites cannot post, and login is rate limited', async () => {
  await register('freelancer', 'login@example.com');
  assert.equal((await auth('login', { email: 'login@example.com', password: 'correct horse 9' }, '', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await auth('login', { email: 'nobody@example.com', password: 'whatever1' })).body.error, 'INVALID_CREDENTIALS');
  for (let i = 0; i < 8; i += 1) assert.equal((await auth('login', { email: 'login@example.com', password: 'wrong-password' })).status, 401);
  assert.equal((await auth('login', { email: 'login@example.com', password: 'correct horse 9' })).body.error, 'RATE_LIMITED');
  resetLimits();
  const ok = await auth('login', { email: 'LOGIN@example.com', password: 'correct horse 9' });
  assert.equal(ok.body.user.next, '/onboarding');
  const session = await handleSession(new Request(`${ORIGIN}/api/auth/session`, { headers: headers(ok.cookie) }));
  assert.equal((await session.json()).user.email, 'login@example.com');
  await auth('logout', {}, ok.cookie);
  assert.equal((await onboard('', null, ok.cookie)).status, 401);
});

test('freelancer onboarding: consent first, encrypted at rest, masked on the way out, reviewed by a person', async () => {
  const cookie = await register('freelancer', 'free@example.com');
  assert.equal((await onboard('step', { step: 'identity', values: IDENTITY }, cookie)).body.error, 'CONSENT_REQUIRED');
  assert.equal((await upload(cookie, 'id_front', PNG)).body.error, 'CONSENT_REQUIRED');
  assert.equal((await onboard('submit', {}, cookie)).body.error, 'INCOMPLETE');
  await onboard('consent', { accept: true }, cookie);
  assert.equal((await onboard('step', { step: 'profile', values: { ...PROFILE, injected: 'x' } }, cookie)).status, 200);
  assert.equal((await onboard('step', { step: 'personal', values: { ...PERSONAL, dob: '2020-01-01' } }, cookie)).body.fields.dob, 'acc.err.age');
  await onboard('step', { step: 'personal', values: PERSONAL }, cookie);
  assert.equal((await onboard('step', { step: 'identity', values: { ...IDENTITY, docNumber: '12345' } }, cookie)).body.fields.docNumber, 'acc.err.vnId');
  await onboard('step', { step: 'identity', values: IDENTITY }, cookie);
  assert.equal((await onboard('step', { step: 'payout', values: { ...BANK, holderName: 'Tran Thi B' } }, cookie)).body.fields.holderName, 'acc.err.nameMatch');
  assert.equal((await onboard('step', { step: 'payout', values: { method: 'btc', btcAddress: '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', btcRisk: true } }, cookie)).body.fields.method, 'acc.err.method');
  const saved = await onboard('step', { step: 'payout', values: BANK }, cookie);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data.payout.accountNumber, '');
  assert.equal(saved.body.data.payout.masked.accountNumber, '•••• 9012');
  assert.equal(saved.body.data.identity.masked.docNumber, '•••• 2345');
  // an empty secret field keeps what was saved
  assert.equal((await onboard('step', { step: 'payout', values: { ...BANK, accountNumber: '' } }, cookie)).status, 200);

  assert.equal((await upload(cookie, 'id_front', Buffer.from('<html>not an image</html>'))).body.error, 'FILE_TYPE');
  assert.equal((await upload(cookie, 'id_front', Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]))).body.error, 'FILE_TOO_LARGE');
  await upload(cookie, 'id_front', PNG);
  await upload(cookie, 'id_back', PNG);
  assert.deepEqual((await onboard('submit', {}, cookie)).body.fields, { identity: 'form.required' }, 'selfie still missing');
  await upload(cookie, 'selfie', PNG);
  await upload(cookie, 'selfie', PNG);
  assert.equal((await readdir(path.join(dir, 'uploads'))).length, 3, 'a replaced file is removed');
  for (const f of await readdir(path.join(dir, 'uploads'))) assert.ok(!(await readFile(path.join(dir, 'uploads', f))).includes('SECRET-PICTURE'));
  const raw = await readFile(path.join(dir, 'accounts.json'), 'utf8');
  for (const secret of ['001200012345', '0123456789012', '912 345 678', 'Đại Cồ Việt']) assert.ok(!raw.includes(secret), secret);

  const submitted = await onboard('submit', {}, cookie);
  assert.equal(submitted.body.status, 'pending_review');
  assert.equal((await onboard('step', { step: 'payout', values: BANK }, cookie)).body.error, 'LOCKED');
  assert.equal((await upload(cookie, 'selfie', PNG)).body.error, 'LOCKED');
  assert.equal((await showAccount('free@example.com')).data.identity.docNumber, '001200012345');
  assert.deepEqual((await exportDocuments('free@example.com'))[0].buffer, PNG);
  await assert.rejects(decide('free@example.com', 'changes', ''));
  await decide('free@example.com', 'changes', 'The photo is blurred.');
  assert.equal((await onboard('', null, cookie)).body.reviewNote, 'The photo is blurred.');
  await onboard('submit', {}, cookie);
  await decide('free@example.com', 'approve');
  assert.equal((await onboard('', null, cookie)).body.status, 'verified');
  const gone = await auth('delete', { password: 'correct horse 9' }, cookie);
  assert.equal(gone.status, 200);
  assert.equal((await readdir(path.join(dir, 'uploads'))).length, 0);
});

test('business onboarding asks for the licence, and an authorisation letter when needed', async () => {
  const cookie = await register('business', 'biz@example.com');
  await onboard('consent', { accept: true }, cookie);
  const company = { entityType: 'company', legalName: 'Công ty TNHH Mẫu', taxCode: '0101234567', address: '2 Tràng Tiền', city: 'Hà Nội', website: '', industry: 'tech', size: '2-10', phone: '+842438000000' };
  assert.equal((await onboard('step', { step: 'company', values: { ...company, taxCode: '12' } }, cookie)).body.fields.taxCode, 'acc.err.taxCode');
  assert.equal((await onboard('step', { step: 'company', values: company }, cookie)).status, 200);
  assert.equal((await onboard('step', { step: 'identity', values: { ...IDENTITY, dob: '1990-01-01', position: 'Manager', isLegalRep: false } }, cookie)).status, 200);
  assert.equal((await onboard('step', { step: 'billing', values: { method: 'card', billingEmail: 'acc@example.com', invoiceName: 'Công ty', invoiceAddress: 'Hà Nội', cardNumber: '4111111111111111', cvv: '123' } }, cookie)).status, 200);
  assert.ok(!JSON.stringify((await showAccount('biz@example.com')).data).includes('4111'), 'card data is never kept');
  for (const k of ['id_front', 'id_back', 'selfie', 'business_license']) await upload(cookie, k, PNG);
  assert.deepEqual((await onboard('submit', {}, cookie)).body.fields, { documents: 'form.required' });
  await upload(cookie, 'authorization', Buffer.from('%PDF-1.7 letter'), 'application/pdf');
  assert.equal((await onboard('submit', {}, cookie)).body.status, 'pending_review');
});

test('password reset: same answer for any address, one use, signs out other sessions', async () => {
  const cookie = await register('freelancer', 'reset@example.com');
  mail = [];
  assert.deepEqual((await auth('forgot', { email: 'ghost@example.com' })).body, {});
  assert.equal(mail.length, 0);
  assert.deepEqual((await auth('forgot', { email: 'reset@example.com' })).body, {});
  const token = mail[0].match(/token=([A-Za-z0-9_-]+)/)[1];
  assert.equal((await auth('reset', { token, password: 'another secret 1' })).status, 200);
  assert.equal((await auth('reset', { token, password: 'third secret 22' })).body.error, 'INVALID_TOKEN');
  assert.equal((await onboard('', null, cookie)).status, 401);
  assert.equal((await auth('login', { email: 'reset@example.com', password: 'another secret 1' })).status, 200);
});

test('production stays closed until it is configured on purpose', async () => {
  const old = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    assert.equal((await auth('login', { email: 'a@b.co', password: 'x' })).body.error, 'NOT_CONNECTED');
    const s = await handleSession(new Request(`${ORIGIN}/api/auth/session`));
    assert.deepEqual(await s.json(), { connected: false, user: null });
  } finally { process.env.NODE_ENV = old; }
});

test('rules: names, payout methods, expiry, Bitcoin addresses', () => {
  assert.ok(namesMatch('Đặng Thị Hương', 'HUONG DANG THI'));
  assert.ok(namesMatch('山田 太郎', '太郎 山田'));
  assert.ok(!namesMatch('Nguyen Van An', 'Nguyen Van Anh'));
  assert.deepEqual(payoutMethods('VN', { btcEnabled: true }), ['bank', 'payoneer', 'paypal']);
  assert.ok(payoutMethods('DE', { btcEnabled: true }).includes('btc'));
  assert.ok(!payoutMethods('DE').includes('btc'));
  assert.ok(!payoutMethods('PK').includes('paypal'));
  const expired = validateStep('identity', { ...IDENTITY, expiry: '2020-01-01' }, { role: 'freelancer', now: new Date('2026-11-26') });
  assert.equal(expired.expiry, 'acc.err.expired');
  assert.ok(isBitcoinAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'));
  assert.ok(!isBitcoinAddress('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdp'));
});
