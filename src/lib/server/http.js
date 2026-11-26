// The HTTP face of the account service, written against the standard Request and Response so it runs in a Next.js route
// handler and in tests alike. Session = random token in an HttpOnly cookie; only its hash is stored.
import { FILE_MAX_BYTES } from '../accounts/rules.js';
import * as accounts from './accounts.js';
import { appOrigin, assertConnected, btcEnabled, isProduction, mailerMode } from './config.js';
import { ApiError } from './errors.js';
import * as onboarding from './onboarding.js';

export const COOKIE = 'vw_session';
const MAX_JSON = 32 * 1024;

export const readToken = (request) => {
  const match = (request.headers.get('cookie') || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`));
  return match ? match[1] : '';
};

const cookie = (request, token) => {
  const secure = isProduction() && !/^(localhost|127\.0\.0\.1)(:|$)/.test(hostOf(request)) ? '; Secure' : '';
  const age = token ? Math.floor(accounts.SESSION_MS / 1000) : 0;
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`;
};

const hostOf = (request) => request.headers.get('x-forwarded-host') || request.headers.get('host') || new URL(request.url).host;

// A page on another site must not be able to act for a signed-in person.
function sameOrigin(request) {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') throw new ApiError('FORBIDDEN', 403);
  const origin = request.headers.get('origin');
  if (!origin) return;
  let host = '';
  try { host = new URL(origin).host; } catch (e) { throw new ApiError('FORBIDDEN', 403); }
  const allowed = [hostOf(request), appOrigin() && new URL(appOrigin()).host].filter(Boolean);
  if (!allowed.includes(host)) throw new ApiError('FORBIDDEN', 403);
}

async function body(request) {
  if (!(request.headers.get('content-type') || '').startsWith('application/json')) throw new ApiError('VALIDATION', 415);
  const raw = await request.text();
  if (raw.length > MAX_JSON) throw new ApiError('VALIDATION', 413);
  try {
    const value = JSON.parse(raw || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (e) { /* falls through */ }
  throw new ApiError('VALIDATION', 400);
}

const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
});

async function respond(work) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ApiError) {
      if (error.status >= 500) console.error(`[accounts] ${error.code}: ${error.message}`);
      return json({ error: error.code, fields: error.fields }, error.status);
    }
    console.error('[accounts]', error);
    return json({ error: 'GENERIC' }, 500);
  }
}

const meta = (request) => ({
  // Trustworthy only behind a proxy that sets it; the per-account limits do not depend on it.
  ip: (request.headers.get('x-forwarded-for') || '').split(',')[0].trim(),
  // The link in a reset email must not be steerable by the request's Host header in production.
  origin: appOrigin() || (isProduction() ? '' : new URL(request.headers.get('origin') || request.url).origin),
});

export const handleSession = (request) => respond(async () => {
  try { assertConnected(); } catch (e) { return json({ connected: false, user: null }); }
  const user = await accounts.userForToken(readToken(request));
  return json({ connected: true, devMail: mailerMode() === 'console', btcEnabled: btcEnabled(), user: accounts.publicUser(user) });
});

export const handleAuth = (action, request) => respond(async () => {
  sameOrigin(request);
  assertConnected();
  const input = await body(request);
  const token = readToken(request);
  const info = meta(request);
  const signedIn = ({ user, token: fresh }) => json({ user }, 200, { 'Set-Cookie': cookie(request, fresh) });
  switch (action) {
    case 'signup': { const r = await accounts.signUp(input, info); if (token) await accounts.signOut(token); return signedIn(r); }
    case 'login': { const r = await accounts.signIn(input, info); if (token) await accounts.signOut(token); return signedIn(r); }
    case 'logout': await accounts.signOut(token); return json({}, 200, { 'Set-Cookie': cookie(request, '') });
    case 'verify-email': return json(await accounts.verifyEmail(token, input));
    case 'resend-code': return json(await accounts.resendCode(token));
    case 'forgot': {
      if (!info.origin) throw new ApiError('NOT_CONNECTED', 503, 'APP_ORIGIN is not set');
      return json(await accounts.requestPasswordReset(input, info));
    }
    case 'reset': return json(await accounts.resetPassword(input, info));
    case 'password': return json(await accounts.changePassword(token, input));
    case 'delete': await accounts.deleteAccount(token, input); return json({}, 200, { 'Set-Cookie': cookie(request, '') });
    default: throw new ApiError('NOT_FOUND', 404);
  }
});

export const handleOnboarding = (action, request) => respond(async () => {
  if (request.method !== 'GET') sameOrigin(request);
  assertConnected();
  const me = await accounts.requireUser(readToken(request), { verified: true });
  if (request.method === 'GET' && !action) return json(await onboarding.getOnboarding(me));
  if (request.method === 'POST' && action === 'upload') {
    // refuse an oversized request before reading it into memory
    const length = Number(request.headers.get('content-length') || 0);
    if (!length || length > FILE_MAX_BYTES + 64 * 1024) throw new ApiError('FILE_TOO_LARGE', 413);
    let form;
    try { form = await request.formData(); } catch (e) { throw new ApiError('VALIDATION', 400); }
    const file = form.get('file');
    if (!file || typeof file.arrayBuffer !== 'function') throw new ApiError('FILE_TYPE', 422);
    return json(await onboarding.addDocument(me, { kind: String(form.get('kind')), name: file.name, buffer: Buffer.from(await file.arrayBuffer()) }));
  }
  if (request.method !== 'POST') throw new ApiError('NOT_FOUND', 404);
  const input = await body(request);
  if (action === 'step') return json(await onboarding.saveStep(me, input));
  if (action === 'consent') return json(await onboarding.giveConsent(me, input));
  if (action === 'remove') return json(await onboarding.removeDocument(me, input));
  if (action === 'submit') return json(await onboarding.submit(me));
  throw new ApiError('NOT_FOUND', 404);
});
