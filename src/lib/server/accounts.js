// Accounts and sessions. Framework-free: plain functions over the store, used by the HTTP layer (http.js) and the tests.
import { randomUUID } from 'node:crypto';
import { PASSWORD_MAX, PASSWORD_MIN, TERMS_VERSION, isEmail, nextRoute, validateSignup } from '../accounts/rules.js';
import { digest, hashPassword, randomCode, randomToken, verifyPassword } from './crypto.js';
import { ApiError } from './errors.js';
import { sendMail } from './mailer.js';
import { limit } from './rateLimit.js';
import { deleteBlob, read, transaction } from './store.js';

export const SESSION_MS = 7 * 24 * 3_600_000;
const CODE_MS = 15 * 60_000;
const RESET_MS = 30 * 60_000;
const CODE_ATTEMPTS = 5;
const RESEND_MS = 60_000;

const normalEmail = (email) => String(email || '').trim().toLowerCase();
const clean = (v) => String(v || '').normalize('NFC').replace(/[\u0000-\u001f\u007f​‪-‮⁦-⁩﻿]/g, '').trim();
const findByEmail = (db, email) => Object.values(db.users).find((u) => u.email === email);

// What the browser may know about the signed-in person.
export const publicUser = (u) => (u ? {
  id: u.id, role: u.role, email: u.email, firstName: u.firstName, lastName: u.lastName, name: `${u.firstName} ${u.lastName}`.trim(),
  companyName: u.companyName || '', country: u.country, emailVerified: Boolean(u.emailVerifiedAt), status: u.status, next: nextRoute({ ...u, emailVerified: Boolean(u.emailVerifiedAt) }),
} : null);

function openSession(db, userId, now) {
  for (const [key, s] of Object.entries(db.sessions)) if (s.expires <= now) delete db.sessions[key];
  const token = randomToken();
  db.sessions[digest(token)] = { userId, expires: now + SESSION_MS };
  return token;
}

async function sendCode(user, code) {
  await sendMail({ to: user.email, subject: 'Wellchance: your verification code', text: `Your Wellchance verification code is ${code}\nIt expires in 15 minutes.` });
}

export async function signUp(input, { ip = '', now = Date.now() } = {}) {
  limit(`signup:${ip}`, 10, 3_600_000, now);
  const role = input.role;
  const errors = validateSignup(role, input);
  if (Object.keys(errors).length) throw new ApiError('VALIDATION', 422, '', errors);
  const email = normalEmail(input.email);
  const passwordHash = await hashPassword(input.password);
  const code = randomCode();
  const created = await transaction(async (db) => {
    if (findByEmail(db, email)) throw new ApiError('EMAIL_TAKEN', 409);
    const user = {
      id: randomUUID(), role, email, passwordHash,
      firstName: clean(input.firstName), lastName: clean(input.lastName), country: input.country,
      companyName: role === 'business' ? clean(input.companyName) : '',
      emailVerifiedAt: null, status: 'incomplete', createdAt: new Date(now).toISOString(),
      terms: { version: TERMS_VERSION, at: new Date(now).toISOString() }, marketing: input.marketing === true,
      steps: {}, documents: {}, consent: null, review: null,
    };
    // If the email cannot be sent, nothing is saved: otherwise the person would own an account they can never verify.
    await sendCode(user, code);
    db.users[user.id] = user;
    db.codes[user.id] = { hash: digest(`${user.id}:${code}`), expires: now + CODE_MS, attempts: 0, sentAt: now };
    return { user, token: openSession(db, user.id, now) };
  });
  return { user: publicUser(created.user), token: created.token };
}

let dummyHash;
export async function signIn({ email, password }, { ip = '', now = Date.now() } = {}) {
  const address = normalEmail(email);
  if (!isEmail(address) || !password || String(password).length > PASSWORD_MAX) throw new ApiError('INVALID_CREDENTIALS', 401);
  limit(`login:${address}`, 8, 15 * 60_000, now);
  limit(`login-ip:${ip}`, 40, 15 * 60_000, now);
  const user = await read((db) => findByEmail(db, address));
  // The same work is done for an unknown address, so response time does not reveal which addresses have accounts.
  dummyHash ||= await hashPassword(randomToken());
  const ok = await verifyPassword(password, user ? user.passwordHash : dummyHash);
  if (!user || !ok) throw new ApiError('INVALID_CREDENTIALS', 401);
  const token = await transaction((db) => openSession(db, user.id, now));
  return { user: publicUser(user), token };
}

export async function userForToken(token, now = Date.now()) {
  if (!token) return null;
  return read((db) => {
    const session = db.sessions[digest(token)];
    return session && session.expires > now ? db.users[session.userId] || null : null;
  });
}

export async function requireUser(token, { verified = false } = {}) {
  const user = await userForToken(token);
  if (!user) throw new ApiError('UNAUTHENTICATED', 401);
  if (verified && !user.emailVerifiedAt) throw new ApiError('EMAIL_UNVERIFIED', 403);
  return user;
}

export const signOut = (token) => transaction((db) => { if (token) delete db.sessions[digest(token)]; });

export async function verifyEmail(token, { code }, { now = Date.now() } = {}) {
  const me = await requireUser(token);
  if (me.emailVerifiedAt) return { user: publicUser(me) };
  limit(`code:${me.id}`, 20, 3_600_000, now);
  const result = await transaction((db) => {
    const user = db.users[me.id];
    const entry = db.codes[me.id];
    if (!entry || entry.expires <= now || entry.attempts >= CODE_ATTEMPTS) return { error: 'CODE_EXPIRED' };
    // the attempt is counted (and saved) even when the code is wrong, which is why this returns instead of throwing
    entry.attempts += 1;
    if (entry.hash !== digest(`${me.id}:${String(code || '').trim()}`)) return { error: 'CODE_INVALID' };
    user.emailVerifiedAt = new Date(now).toISOString();
    delete db.codes[me.id];
    return { user };
  });
  if (result.error) throw new ApiError(result.error, 400);
  return { user: publicUser(result.user) };
}

export async function resendCode(token, { now = Date.now() } = {}) {
  const me = await requireUser(token);
  if (me.emailVerifiedAt) return {};
  limit(`resend:${me.id}`, 6, 3_600_000, now);
  const code = randomCode();
  await transaction(async (db) => {
    const entry = db.codes[me.id];
    if (entry && now - entry.sentAt < RESEND_MS) throw new ApiError('RATE_LIMITED', 429);
    await sendCode(me, code);
    db.codes[me.id] = { hash: digest(`${me.id}:${code}`), expires: now + CODE_MS, attempts: 0, sentAt: now };
  });
  return {};
}

// Always answers the same way, whether or not the address has an account.
export async function requestPasswordReset({ email }, { ip = '', origin = '', now = Date.now() } = {}) {
  const address = normalEmail(email);
  if (!isEmail(address)) throw new ApiError('VALIDATION', 422, '', { email: 'err.email' });
  limit(`reset:${address}`, 4, 3_600_000, now);
  limit(`reset-ip:${ip}`, 20, 3_600_000, now);
  const user = await read((db) => findByEmail(db, address));
  if (!user) return {};
  const token = randomToken();
  await transaction((db) => {
    for (const [key, r] of Object.entries(db.resets)) if (r.userId === user.id || r.expires <= now) delete db.resets[key];
    db.resets[digest(token)] = { userId: user.id, expires: now + RESET_MS };
  });
  await sendMail({ to: user.email, subject: 'Wellchance: reset your password', text: `Choose a new password here (valid for 30 minutes):\n${origin}/reset-password?token=${token}\nIf you did not ask for this, ignore this message.` });
  return {};
}

const checkNewPassword = (password) => {
  if (String(password || '').length < PASSWORD_MIN) throw new ApiError('VALIDATION', 422, '', { password: 'err.passwordShort' });
  if (String(password).length > PASSWORD_MAX) throw new ApiError('VALIDATION', 422, '', { password: 'acc.err.tooLong' });
};

export async function resetPassword({ token, password }, { ip = '', now = Date.now() } = {}) {
  limit(`reset-use:${ip}`, 20, 3_600_000, now);
  checkNewPassword(password);
  const passwordHash = await hashPassword(password);
  await transaction((db) => {
    const key = digest(token || '');
    const entry = db.resets[key];
    if (!entry || entry.expires <= now || !db.users[entry.userId]) throw new ApiError('INVALID_TOKEN', 400);
    const user = db.users[entry.userId];
    user.passwordHash = passwordHash;
    // opening the link proves control of the mailbox
    user.emailVerifiedAt ||= new Date(now).toISOString();
    delete db.resets[key];
    delete db.codes[user.id];
    for (const [k, s] of Object.entries(db.sessions)) if (s.userId === user.id) delete db.sessions[k];
  });
  return {};
}

export async function changePassword(token, { currentPassword, newPassword }, { now = Date.now() } = {}) {
  const me = await requireUser(token);
  limit(`password:${me.id}`, 8, 15 * 60_000, now);
  checkNewPassword(newPassword);
  if (!(await verifyPassword(currentPassword || '', me.passwordHash))) throw new ApiError('INVALID_CREDENTIALS', 401);
  const passwordHash = await hashPassword(newPassword);
  await transaction((db) => {
    db.users[me.id].passwordHash = passwordHash;
    const keep = digest(token);
    for (const [k, s] of Object.entries(db.sessions)) if (s.userId === me.id && k !== keep) delete db.sessions[k];
  });
  return {};
}

// Removes the account, its sessions and every uploaded document. If you later have legal duties to keep records of paid
// work (tax, anti-money-laundering), keep exactly those and nothing else, and say so in your privacy policy.
export async function deleteAccount(token, { password }, { now = Date.now() } = {}) {
  const me = await requireUser(token);
  limit(`password:${me.id}`, 8, 15 * 60_000, now);
  if (!(await verifyPassword(password || '', me.passwordHash))) throw new ApiError('INVALID_CREDENTIALS', 401);
  const blobs = await transaction((db) => {
    const ids = Object.values(db.users[me.id].documents || {}).map((d) => d.blob);
    delete db.users[me.id];
    delete db.codes[me.id];
    for (const table of [db.sessions, db.resets]) for (const [k, v] of Object.entries(table)) if (v.userId === me.id) delete table[k];
    return ids;
  });
  await Promise.all(blobs.map(deleteBlob));
  return {};
}
