// Everything the browser asks of the account service. The auth screens, onboarding and the Security / Danger zone tabs in
// Settings call these functions and nothing else. They talk to the API routes in app/api (logic in lib/server).
//
// To use your own backend instead, replace the bodies and keep the error codes:
//   NOT_CONNECTED, NETWORK, INVALID_CREDENTIALS, EMAIL_TAKEN, INVALID_TOKEN, CODE_INVALID, CODE_EXPIRED, RATE_LIMITED,
//   VALIDATION and INCOMPLETE (error.fields maps a field to a dictionary key), FILE_TYPE, FILE_TOO_LARGE, CONSENT_REQUIRED,
//   LOCKED, UNAUTHENTICATED, EMAIL_UNVERIFIED, MAIL_UNAVAILABLE. Anything else shows "something went wrong".
import { clearSession, setSession } from './useSession';

// Helper for your own implementations: withCode('EMAIL_TAKEN') returns an Error the forms can translate.
export const withCode = (code, fields) => Object.assign(new Error(code), { code, fields });

async function call(url, { method = 'POST', body, form } = {}) {
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: form || (body ? JSON.stringify(body) : undefined),
    });
  } catch (e) {
    throw withCode('NETWORK');
  }
  let data = null;
  try { data = await response.json(); } catch (e) { /* not JSON: handled below */ }
  if (!response.ok || !data) {
    // no route (a static export, or the API folder was not copied) reads as "not connected"
    throw withCode(data?.error || (response.status === 404 ? 'NOT_CONNECTED' : 'GENERIC'), data?.fields);
  }
  return data;
}

const auth = (action, body) => call(`/api/auth/${action}`, { body });
const signedIn = (data) => { setSession(data.user); return data.user; };

export const signIn = ({ email, password }) => auth('login', { email, password }).then(signedIn);
export const signUp = (values) => auth('signup', values).then(signedIn);
export const signOut = () => auth('logout', {}).then(clearSession, (error) => { if (error.code !== 'NOT_CONNECTED') throw error; clearSession(); });
export const verifyEmail = ({ code }) => auth('verify-email', { code }).then(signedIn);
export const resendCode = () => auth('resend-code', {});
export const requestPasswordReset = ({ email }) => auth('forgot', { email });
export const resetPassword = ({ token, password }) => auth('reset', { token, password }).then(clearSession);
export const changePassword = ({ currentPassword, newPassword }) => auth('password', { currentPassword, newPassword });
export const deleteAccount = ({ password }) => auth('delete', { password }).then(clearSession);

const onboarding = (action, body) => call(`/api/onboarding${action ? `/${action}` : ''}`, action ? { body } : { method: 'GET' });
export const getOnboarding = () => onboarding('');
export const saveStep = (step, values) => onboarding('step', { step, values });
export const giveConsent = () => onboarding('consent', { accept: true });
export const removeDocument = (kind) => onboarding('remove', { kind });
export const submitOnboarding = () => onboarding('submit', {});
export const uploadDocument = (kind, file) => {
  const form = new FormData();
  form.set('kind', kind);
  form.set('file', file);
  return call('/api/onboarding/upload', { form });
};
