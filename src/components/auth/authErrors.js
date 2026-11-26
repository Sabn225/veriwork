// Turns whatever lib/auth.js threw into a translated message. Codes are documented at the top of lib/auth.js.
import { PASSWORD_MIN, isEmail } from '../../lib/accounts/rules';

const MAP = {
  NOT_CONNECTED: 'err.notConnected',
  NETWORK: 'acc.err.network',
  INVALID_CREDENTIALS: 'err.credentials',
  EMAIL_TAKEN: 'err.emailTaken',
  INVALID_TOKEN: 'err.token',
  CODE_INVALID: 'acc.err.code',
  CODE_EXPIRED: 'acc.err.codeExpired',
  RATE_LIMITED: 'acc.err.rate_limited',
  VALIDATION: 'err.summary',
  INCOMPLETE: 'acc.err.incomplete',
  FILE_TYPE: 'acc.err.fileType',
  FILE_TOO_LARGE: 'acc.err.fileSize',
  CONSENT_REQUIRED: 'acc.err.consent',
  LOCKED: 'acc.err.locked',
  UNAUTHENTICATED: 'acc.err.signedOut',
  EMAIL_UNVERIFIED: 'acc.err.unverified',
  MAIL_UNAVAILABLE: 'acc.err.mail',
};

export const authErrorMessage = (error, t) => t(MAP[error && error.code] || 'err.generic');

export { PASSWORD_MIN, isEmail };
