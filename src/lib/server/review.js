// Manual identity review. Used by scripts/kyc-review.mjs on the server itself; there is no web route to these functions.
import { allData, openDocument } from './onboarding.js';
import { read, transaction } from './store.js';

const DECISIONS = { approve: 'verified', changes: 'changes_requested', reject: 'rejected' };
const byEmail = (db, email) => {
  const user = Object.values(db.users).find((u) => u.email === String(email || '').trim().toLowerCase());
  if (!user) throw new Error(`No account with the email ${email}`);
  return user;
};

export const listAccounts = (status = 'pending_review') => read((db) => Object.values(db.users)
  .filter((u) => status === 'all' || u.status === status)
  .map((u) => ({ email: u.email, role: u.role, country: u.country, status: u.status, submittedAt: u.review?.submittedAt || '' })));

export const showAccount = (email) => read((db) => {
  const u = byEmail(db, email);
  return { email: u.email, name: `${u.firstName} ${u.lastName}`, role: u.role, country: u.country, status: u.status, consent: u.consent, data: allData(u), documents: Object.keys(u.documents) };
});

export async function exportDocuments(email) {
  const user = await read((db) => byEmail(db, email));
  return Promise.all(Object.keys(user.documents).map(async (kind) => ({ kind, ...(await openDocument(user, kind)) })));
}

export const decide = (email, decision, note = '', now = Date.now()) => transaction((db) => {
  const user = byEmail(db, email);
  if (!DECISIONS[decision]) throw new Error('Decision must be approve, changes or reject');
  if (user.status !== 'pending_review') throw new Error(`This account is "${user.status}", not waiting for review`);
  if (decision !== 'approve' && !note.trim()) throw new Error('Give a reason, the person will see it');
  user.status = DECISIONS[decision];
  user.review = { ...user.review, decidedAt: new Date(now).toISOString(), note: note.trim() };
  return { email: user.email, status: user.status };
});
