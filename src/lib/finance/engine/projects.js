// Project drafts: validation, creation, edits. Nothing here moves money.
//
// The commercial terms of a project (budget, round percentages, participant limits) can only change while it is a DRAFT.
// Once a quote is locked for funding, changing anything voids that quote and sends the project back to DRAFT; once the project is
// FUNDED, nothing financial can change at all (BUDGET_LOCKED): the employer cancels (with the refund rules of cancellation.js) or starts a new project.
import { DEFAULT_CURRENCY, ERR, PAYMENT_STATUS, PROJECT_STATUS } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { relationToProject, requireProjectRelation, requireSignedIn } from './access.js';
import { isMoney } from '../money.js';
import { validatePayoutConfig } from '../policy.js';
import { getProject, nowIso, nowMs, policiesAt, record, requireOwner, transition } from './kit.js';

export const DIFFICULTY = ['beginner', 'intermediate', 'advanced'];
export const IP_MODELS = ['ASSIGNMENT_AFTER_FULL_PAYMENT', 'EXCLUSIVE_LICENSE', 'NON_EXCLUSIVE_LICENSE'];

const issue = (field, code, message) => ({ field, code, message });
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const list = (v) => (Array.isArray(v) ? v.map(text).filter(Boolean) : []);

// Validates a wizard draft. `step` limits the check to what the employer has filled in so far (1..5; 5 = everything).
export function validateDraft(draft, { settings, payoutPolicy, step = 5, now = Date.now() }) {
  const errors = [];
  const d = draft || {};
  if (step >= 1) {
    if (text(d.title).length < 3 || text(d.title).length > 120) errors.push(issue('title', ERR.INVALID_INPUT, 'Give the project a name of 3 to 120 characters.'));
    if (!text(d.category)) errors.push(issue('category', ERR.INVALID_INPUT, 'Choose a category.'));
    if (text(d.description).length < 20) errors.push(issue('description', ERR.INVALID_INPUT, 'Describe the project in at least 20 characters.'));
    if (!list(d.skills).length) errors.push(issue('skills', ERR.INVALID_INPUT, 'List at least one required skill.'));
    if (!DIFFICULTY.includes(d.difficulty)) errors.push(issue('difficulty', ERR.INVALID_INPUT, 'Choose a difficulty.'));
    if (!list(d.deliverables).length) errors.push(issue('deliverables', ERR.INVALID_INPUT, 'List at least one expected deliverable.'));
    if (!text(d.timeEstimate)) errors.push(issue('timeEstimate', ERR.INVALID_INPUT, 'Estimate the time commitment.'));
    const dl = Date.parse(d.deadlineAt);
    if (Number.isNaN(dl) || dl <= now) errors.push(issue('deadlineAt', ERR.INVALID_INPUT, 'Choose a project deadline in the future.'));
  }
  if (step >= 2) {
    const cfg = d.payoutConfig || {};
    if (!Number.isInteger(d.applicationCapacity) || d.applicationCapacity < (cfg.maxParticipants || 1)) {
      errors.push(issue('applicationCapacity', ERR.INVALID_INPUT, 'Application capacity cannot be lower than the number of participants.'));
    }
    if (!DIFFICULTY.includes(d.eligibility?.requiredLevel)) errors.push(issue('eligibility.requiredLevel', ERR.INVALID_INPUT, 'Choose the required skill level.'));
  }
  if (step >= 3) {
    if (d.currency !== DEFAULT_CURRENCY) errors.push(issue('currency', ERR.CURRENCY_MISMATCH, `Projects are priced and paid in ${DEFAULT_CURRENCY}.`));
    if (!isMoney(d.talentBudget) || d.talentBudget < settings.minTalentBudget) {
      errors.push(issue('talentBudget', ERR.INVALID_AMOUNT, `The worker budget must be a whole amount of at least ${settings.minTalentBudget}.`));
    }
    const pc = validatePayoutConfig(d.payoutConfig, payoutPolicy);
    pc.errors.forEach((e) => errors.push(issue(e.field === 'roundBps' ? 'payout.sum' : `payout.${e.field}`, e.code, e.message)));
    [0, 1, 2].forEach((i) => {
      const reqs = d.roundSpecs?.[i]?.requirements;
      if (!Array.isArray(reqs) || !reqs.filter((r) => text(r?.text).length >= 5).length) {
        errors.push(issue(`roundSpecs.${i}`, ERR.INVALID_INPUT, `Round ${i + 1} needs at least one objective completion criterion.`));
      }
    });
  }
  if (step >= 5) {
    if (!IP_MODELS.includes(d.terms?.ip)) errors.push(issue('terms.ip', ERR.INVALID_INPUT, 'Choose the intellectual-property model.'));
  }
  return { ok: errors.length === 0, errors };
}

// Normalises the draft the wizard sends into the stored shape.
function normalise(ctx, input, settings, payoutPolicy, employerId) {
  const cfg = input.payoutConfig || {};
  const specs = [0, 1, 2].map((i) => ({
    round: i + 1,
    requirements: (input.roundSpecs?.[i]?.requirements || []).filter((r) => text(r?.text)).map((r, j) => ({ id: r.id || `r${i + 1}c${j + 1}`, text: text(r.text) })),
    deliverables: list(input.roundSpecs?.[i]?.deliverables),
  }));
  return {
    employerId,
    title: text(input.title), category: text(input.category), description: text(input.description),
    skills: list(input.skills), difficulty: input.difficulty, deliverables: list(input.deliverables), timeEstimate: text(input.timeEstimate),
    deadlineAt: input.deadlineAt ? new Date(input.deadlineAt).toISOString() : null, tools: list(input.tools),
    applicationCapacity: input.applicationCapacity ?? 20,
    eligibility: { beginnersWelcome: Boolean(input.eligibility?.beginnersWelcome), requiredLevel: input.eligibility?.requiredLevel, criteria: text(input.eligibility?.criteria) },
    currency: input.currency || DEFAULT_CURRENCY,
    talentBudget: input.talentBudget,
    payoutConfig: {
      roundBps: cfg.roundBps ? [...cfg.roundBps] : [...payoutPolicy.roundBps],
      maxParticipants: cfg.maxParticipants ?? payoutPolicy.maxParticipants,
      maxFinalists: cfg.maxFinalists ?? payoutPolicy.maxFinalists,
      maxWinners: cfg.maxWinners ?? payoutPolicy.maxWinners,
    },
    roundSpecs: specs,
    terms: {
      ip: input.terms?.ip || 'ASSIGNMENT_AFTER_FULL_PAYMENT',
      maxRevisions: input.terms?.maxRevisions ?? settings.maxRevisions,
      deemedAcceptance: Boolean(input.terms?.deemedAcceptance),
      finalistReplacement: Boolean(input.terms?.finalistReplacement),
    },
  };
}

export async function createProject(ctx, actor, input) {
  assertCan(actor, 'project.create');
  return ctx.store.tx(async (tx) => {
    const p = policiesAt(tx, nowMs(ctx));
    const stored = normalise(ctx, input, p.settings, p.payout, actor.id);
    const check = validateDraft(stored, { settings: p.settings, payoutPolicy: p.payout, step: 3, now: nowMs(ctx) });
    if (!check.ok) fail(check.errors[0].code, check.errors[0].message, { errors: check.errors });
    const project = tx.insert('projects', {
      id: ctx.ids.next('prj'), status: PROJECT_STATUS.DRAFT, ...stored, evaluatorIds: [],
      snapshotId: null, paymentId: null, providerId: null, createdAt: nowIso(ctx), updatedAt: nowIso(ctx),
      fundedAt: null, openedAt: null, startedAt: null, completedAt: null, cancelledAt: null, cancelReason: null, cancelCase: null,
      disputeFrom: null, winnerParticipantId: null, feeEarnedAt: null, feeSweptAt: null,
    });
    record(ctx, tx, actor, 'project.create', 'project', project.id, { after: { title: project.title, talentBudget: project.talentBudget, roundBps: project.payoutConfig.roundBps } });
    return project;
  });
}

// Returns a funded-quote project to DRAFT: the payment intent and the price snapshot are voided.
export function voidQuote(ctx, tx, project, reason) {
  if (project.paymentId) {
    const pay = tx.require('payments', project.paymentId);
    if (pay.status === PAYMENT_STATUS.CREATED || pay.status === PAYMENT_STATUS.PENDING) {
      transition(ctx, tx, 'payment', 'payments', pay, PAYMENT_STATUS.FAILED, { failureReason: reason });
    }
  }
  if (project.snapshotId) {
    const snap = tx.require('snapshots', project.snapshotId);
    if (snap.status === 'QUOTED') tx.update('snapshots', snap.id, { status: 'VOID', voidedAt: nowIso(ctx) });
  }
}

const EDITABLE = ['title', 'category', 'description', 'skills', 'difficulty', 'deliverables', 'timeEstimate', 'deadlineAt', 'tools', 'applicationCapacity', 'eligibility', 'talentBudget', 'payoutConfig', 'roundSpecs', 'terms'];

export async function updateProject(ctx, actor, { projectId, patch }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    const financial = patch && ('talentBudget' in patch || 'payoutConfig' in patch);
    if (![PROJECT_STATUS.DRAFT, PROJECT_STATUS.PENDING_FUNDING].includes(project.status)) {
      if (financial) fail(ERR.BUDGET_LOCKED, 'The budget and payout split of a funded project cannot be changed', { projectId, status: project.status });
      fail(ERR.PROJECT_LOCKED, 'This project can no longer be edited', { projectId, status: project.status });
    }
    let current = project;
    if (project.status === PROJECT_STATUS.PENDING_FUNDING) {
      voidQuote(ctx, tx, project, 'EDITED_BEFORE_PAYMENT');
      current = transition(ctx, tx, 'project', 'projects', project, PROJECT_STATUS.DRAFT, { snapshotId: null, paymentId: null, providerId: null });
    }
    const p = policiesAt(tx, nowMs(ctx));
    const merged = { ...current, ...Object.fromEntries(Object.entries(patch || {}).filter(([k]) => EDITABLE.includes(k))) };
    const stored = normalise(ctx, merged, p.settings, p.payout, current.employerId);
    const check = validateDraft(stored, { settings: p.settings, payoutPolicy: p.payout, step: 3, now: nowMs(ctx) });
    if (!check.ok) fail(check.errors[0].code, check.errors[0].message, { errors: check.errors });
    const next = tx.update('projects', projectId, { ...stored, updatedAt: nowIso(ctx) });
    record(ctx, tx, actor, 'project.update', 'project', projectId, { before: { talentBudget: project.talentBudget, roundBps: project.payoutConfig.roundBps }, after: { talentBudget: next.talentBudget, roundBps: next.payoutConfig.roundBps } });
    return next;
  });
}

// "The employer changes the budget after funding" is always refused; before funding it is an ordinary edit.
export const changeBudget = (ctx, actor, { projectId, talentBudget }) => updateProject(ctx, actor, { projectId, patch: { talentBudget } });

// A project is public once it has been opened for applications. Before that (draft, waiting for payment, funded but not yet opened) only its
// owner and staff can see it: an employer's plans are not another employer's business.
const isPublished = (p) => Boolean(p.openedAt);
export const getProjectById = (ctx, actor, projectId) => ctx.store.read(async (tx) => {
  const p = tx.get('projects', projectId) || null;
  if (!p) return null;
  requireSignedIn(actor);
  if (!isPublished(p)) requireProjectRelation(tx, actor, p, ['staff', 'owner'], 'this project');
  return p;
});
export const listProjects = (ctx, actor, filter = {}) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  return tx.list('projects', (p) => (!filter.employerId || p.employerId === filter.employerId) && (!filter.status || p.status === filter.status))
    .filter((p) => isPublished(p) || ['staff', 'owner'].includes(relationToProject(tx, actor, p)))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
});

