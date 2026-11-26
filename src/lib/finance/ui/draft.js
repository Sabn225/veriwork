// The employer's project wizard, without React: the shape of the form, how what a person typed becomes the engine's input, and which step
// each problem belongs to. The RULES are the engine's own (validateDraft, validatePayoutConfig): this file parses text and groups the answer,
// so a rule can never be different on the screen than it is where the money is locked.
import { BPS } from '../constants.js';
import { validateDraft } from '../engine/projects.js';
import { applyBpsFloor, parsePercentToBps, parseWholeAmount, sum } from '../money.js';
import { poolsFromBudget } from '../quote.js';

export const WIZARD_STEPS = Object.freeze(['info', 'participants', 'payout', 'fee', 'review']);
export const CATEGORY_IDS = Object.freeze(['design', 'writing', 'video', 'data', 'translation', 'marketing', 'development', 'other']);
export const LEVELS = Object.freeze(['beginner', 'intermediate', 'advanced']);
export const IP_MODELS = Object.freeze(['ASSIGNMENT_AFTER_FULL_PAYMENT', 'EXCLUSIVE_LICENSE', 'NON_EXCLUSIVE_LICENSE']);

// The seven things the employer confirms before any payment request exists (the engine refuses a request without all of them).
export const CONFIRMATION_KEYS = Object.freeze(['payoutPercentages', 'selectionConditions', 'submissionRequirements', 'ipTerms', 'cancellationPolicy', 'revisionPolicy', 'disputeProcess']);

const DAY_MS = 86_400_000;
const lines = (v) => String(v ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
const items = (v) => String(v ?? '').split(/[\r\n,;]+/).map((s) => s.trim()).filter(Boolean);
const wholeNumber = (v) => (/^\d{1,6}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : null);

// yyyy-mm-dd (what a date field gives) -> the last second of that day in the visitor's time zone, as an ISO string; null if it is not a date.
export function endOfDayIso(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59);
  return Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 ? null : d.toISOString();
}
export const isoToDay = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
export const dayFromNow = (nowMs, days) => isoToDay(new Date(nowMs + days * DAY_MS).toISOString());

// A blank wizard. The structure of the competition and the split start from the published payout policy, never from numbers typed here.
export function emptyForm({ payoutPolicy, settings, nowMs }) {
  return {
    title: '', category: '', description: '', skills: '', difficulty: '', deliverables: '', tools: '', timeEstimate: '', deadline: dayFromNow(nowMs, 45),
    maxParticipants: payoutPolicy.maxParticipants, maxFinalists: payoutPolicy.maxFinalists, applicationCapacity: '20', requiredLevel: '', beginnersWelcome: true, criteria: '',
    budget: '', pct: payoutPolicy.roundBps.map((b) => String(b / 100)),
    specs: [0, 1, 2].map(() => ({ requirements: '', deliverables: '' })),
    ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT', maxRevisions: String(settings.maxRevisions), deemedAcceptance: false, finalistReplacement: false,
    providerId: '',
  };
}

// A stored project (a draft being resumed) -> the form.
export function formFromProject(p, { nowMs }) {
  const cfg = p.payoutConfig || {};
  return {
    title: p.title || '', category: p.category || '', description: p.description || '', skills: (p.skills || []).join(', '), difficulty: p.difficulty || '',
    deliverables: (p.deliverables || []).join('\n'), tools: (p.tools || []).join(', '), timeEstimate: p.timeEstimate || '', deadline: p.deadlineAt ? isoToDay(p.deadlineAt) : dayFromNow(nowMs, 45),
    maxParticipants: cfg.maxParticipants ?? 5, maxFinalists: cfg.maxFinalists ?? 2, applicationCapacity: String(p.applicationCapacity ?? 20),
    requiredLevel: p.eligibility?.requiredLevel || '', beginnersWelcome: Boolean(p.eligibility?.beginnersWelcome), criteria: p.eligibility?.criteria || '',
    budget: String(p.talentBudget ?? ''), pct: (cfg.roundBps || [2000, 2000, 6000]).map((b) => String(b / 100)),
    specs: [0, 1, 2].map((i) => ({ requirements: (p.roundSpecs?.[i]?.requirements || []).map((r) => r.text).join('\n'), deliverables: (p.roundSpecs?.[i]?.deliverables || []).join('\n') })),
    ip: p.terms?.ip || 'ASSIGNMENT_AFTER_FULL_PAYMENT', maxRevisions: String(p.terms?.maxRevisions ?? 1), deemedAcceptance: Boolean(p.terms?.deemedAcceptance), finalistReplacement: Boolean(p.terms?.finalistReplacement),
    providerId: '',
  };
}

// The percentages as basis points; a box that is empty or not a percentage gives null (the engine then reports "enter a percentage for each round").
export const parsePct = (pct) => pct.map(parsePercentToBps);
export const parseBudget = (budget) => parseWholeAmount(budget);

// Form -> the input of projects.create / projects.update.
export function toDraft(form) {
  return {
    title: form.title, category: form.category, description: form.description, skills: items(form.skills), difficulty: form.difficulty,
    deliverables: lines(form.deliverables), tools: items(form.tools), timeEstimate: form.timeEstimate, deadlineAt: endOfDayIso(form.deadline),
    applicationCapacity: wholeNumber(form.applicationCapacity),
    eligibility: { requiredLevel: form.requiredLevel, beginnersWelcome: Boolean(form.beginnersWelcome), criteria: form.criteria },
    currency: 'VND', talentBudget: parseBudget(form.budget),
    payoutConfig: { roundBps: parsePct(form.pct), maxParticipants: Number(form.maxParticipants), maxFinalists: Number(form.maxFinalists), maxWinners: 1 },
    roundSpecs: form.specs.map((s) => ({ requirements: lines(s.requirements).map((text) => ({ text })), deliverables: lines(s.deliverables) })),
    terms: { ip: form.ip, maxRevisions: wholeNumber(form.maxRevisions) ?? 0, deemedAcceptance: Boolean(form.deemedAcceptance), finalistReplacement: Boolean(form.finalistReplacement) },
  };
}

// Which wizard step shows a given engine problem.
export function stepOfField(field) {
  if (['title', 'category', 'description', 'skills', 'difficulty', 'deliverables', 'timeEstimate', 'deadlineAt'].includes(field)) return 1;
  if (['applicationCapacity', 'eligibility.requiredLevel', 'payout.maxParticipants'].includes(field)) return 2;
  if (field.startsWith('terms.')) return 5;
  return 3;                                                           // budget, currency, the split, finalists, the criteria of each round
}

// Everything wrong with the form right now, from the engine's own check (all five steps at once), grouped by step.
//   issues[]   { field, code, step }     byStep[1..5]    the issues of that step     firstBadStep    the earliest step with a problem (or 0)
export function checkForm(form, { settings, payoutPolicy, nowMs }) {
  const draft = toDraft(form);
  const { errors } = validateDraft(draft, { settings, payoutPolicy, step: 5, now: nowMs });
  const issues = errors.map((e) => ({ field: e.field, code: e.code, step: stepOfField(e.field) }));
  const byStep = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  issues.forEach((i) => byStep[i.step].push(i));
  const firstBadStep = [1, 2, 3, 4, 5].find((s) => byStep[s].length) || 0;
  return { draft, issues, byStep, firstBadStep, valid: issues.length === 0, has: (field) => issues.some((i) => i.field === field) };
}

// What the three round cards show while the person is still typing. With a split that adds up to 100% the amounts are the engine's pools
// (round 1 and 2 rounded down, round 3 takes the remainder, so they always add up to the budget). Otherwise each round shows its own share
// and the total says plainly that it does not add up.
export function previewPools(talentBudget, roundBps) {
  const whole = Number.isSafeInteger(talentBudget) && talentBudget >= 0;
  const complete = roundBps.every((b) => Number.isInteger(b));
  const total = complete ? sum(roundBps) : null;
  if (whole && complete && total === BPS) return { pools: poolsFromBudget(talentBudget, roundBps), exact: true, totalBps: total };
  return { pools: roundBps.map((b) => (whole && Number.isInteger(b) ? applyBpsFloor(talentBudget, b) : null)), exact: false, totalBps: total };
}
