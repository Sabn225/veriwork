// Intellectual property and submission protection.
//
// Uploading to Wellchance never gives anyone commercial rights. Submissions of Rounds 1 and 2, and every rejected or unpaid submission,
// are for REVIEW ONLY. The employer gets usage rights in the final deliverable only when its payment is confirmed, under the IP model the
// employer agreed to before funding. Anything else (a licence to use or buy a non-winning submission) needs an explicit agreement with the
// worker and compensation, recorded by an administrator under the two-person rule.
import { ERR } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { guarded, registerExecutor } from './approvals.js';
import { nowIso, record, requireOwner } from './kit.js';
import { isStaff, requireSignedIn, requireStaff } from './access.js';

export const activeLicense = (tx, submissionId) => tx.find('licenses', (l) => l.submissionId === submissionId);

// Called when the winner's Round 3 payout is confirmed paid. Runs inside that transaction.
export function grantFinalLicense(ctx, tx, { projectId, allocation }) {
  const project = tx.require('projects', projectId);
  const snap = tx.require('snapshots', project.snapshotId);
  if (activeLicense(tx, allocation.submissionId)) return null;
  const license = tx.insert('licenses', {
    id: ctx.ids.next('lic'), projectId, submissionId: allocation.submissionId, workerId: allocation.workerId, employerId: project.employerId,
    model: snap.terms.ip, basis: 'FINAL_DELIVERY_PAID', allocationId: allocation.id, grantedAt: nowIso(ctx), evidenceRef: null,
  });
  record(ctx, tx, { id: 'system', role: 'system' }, 'license.grant', 'license', license.id, { after: { submissionId: license.submissionId, model: license.model, basis: license.basis } });
  return license;
}

// The guard every "use / publish / export this deliverable commercially" action must pass through.
export async function recordCommercialUse(ctx, actor, { submissionId, purpose = '' }) {
  assertCan(actor, 'project.manage');
  const outcome = await ctx.store.tx(async (tx) => {
    const sub = tx.require('submissions', submissionId);
    const project = tx.require('projects', sub.projectId);
    requireOwner(actor, project);
    const license = activeLicense(tx, submissionId);
    if (license) {
      record(ctx, tx, actor, 'license.use', 'submission', submissionId, { meta: { purpose, model: license.model } });
      return { allowed: true, license };
    }
    // Not licensed: the attempt is recorded (it survives because this transaction commits) and refused below.
    const violation = tx.insert('violations', { id: ctx.ids.next('vio'), type: 'UNLICENSED_COMMERCIAL_USE', submissionId, projectId: project.id, employerId: project.employerId, workerId: sub.workerId, purpose, at: nowIso(ctx), actorId: actor.id });
    // The flag is about the EMPLOYER's conduct, so it names the employer. It must not carry the worker's id: payouts are held for workers with an open
    // high-severity flag, and a worker must never be penalised because somebody tried to misuse their work.
    tx.insert('fraud_flags', { id: ctx.ids.next('flg'), type: 'UNLICENSED_COMMERCIAL_USE', severity: 'HIGH', workerId: null, employerId: project.employerId, affectedWorkerId: sub.workerId, projectId: project.id, note: `Employer ${project.employerId} tried to use submission ${submissionId} without a licence.`, status: 'OPEN', at: nowIso(ctx), reviewedBy: null, reviewedAt: null });
    record(ctx, tx, actor, 'license.violation', 'submission', submissionId, { after: { violationId: violation.id, purpose }, reason: 'No licence: the submission is for review only' });
    return { allowed: false, violationId: violation.id };
  });
  if (!outcome.allowed) {
    fail(ERR.RIGHTS_VIOLATION, 'This submission is for review only. Commercial use needs the worker’s explicit agreement and compensation.', { submissionId, violationId: outcome.violationId });
  }
  return outcome;
}

// An administrator records a licence the worker and employer agreed OUTSIDE the standard flow (for example, buying a runner-up design).
export async function proposeManualLicense(ctx, actor, { submissionId, model, workerConsent, agreementRef, compensationRef }) {
  assertCan(actor, 'dispute.resolve');
  if (workerConsent !== true) fail(ERR.RIGHTS_VIOLATION, 'The worker’s explicit consent is required', { field: 'workerConsent' });
  if (String(agreementRef || '').trim().length < 4) fail(ERR.INVALID_INPUT, 'Enter the reference of the signed agreement', { field: 'agreementRef' });
  if (String(compensationRef || '').trim().length < 4) fail(ERR.INVALID_INPUT, 'Enter the reference of the payment that compensates the worker', { field: 'compensationRef' });
  return ctx.store.tx(async (tx) => {
    tx.require('submissions', submissionId);
    return guarded(ctx, tx, actor, {
      required: true, kind: 'MANUAL_LICENSE', amount: 0, payload: { submissionId, model, agreementRef, compensationRef },
      summary: `Record a ${model} licence for submission ${submissionId} (agreement ${agreementRef})`,
    }, () => null);
  });
}

registerExecutor('MANUAL_LICENSE', async (ctx, tx, { maker, checker, payload }) => {
  const sub = tx.require('submissions', payload.submissionId);
  const project = tx.require('projects', sub.projectId);
  const license = tx.insert('licenses', {
    id: ctx.ids.next('lic'), projectId: project.id, submissionId: sub.id, workerId: sub.workerId, employerId: project.employerId,
    model: payload.model, basis: 'EXPLICIT_AGREEMENT', allocationId: null, grantedAt: nowIso(ctx), evidenceRef: `${payload.agreementRef} / ${payload.compensationRef}`,
  });
  record(ctx, tx, checker, 'license.grant_manual', 'license', license.id, { after: license, meta: { maker: maker.id } });
  return { result: { licenseId: license.id } };
});

export const listViolations = (ctx, actor) => {
  requireStaff(actor, 'rights violations');
  return ctx.store.read(async (tx) => tx.list('violations'));
};
// Staff see every licence; an employer those of their projects; a worker only the licences that concern their own work.
export const listLicenses = (ctx, actor, filter = {}) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  return tx.list('licenses', (l) => (!filter.projectId || l.projectId === filter.projectId)).filter((l) => {
    if (isStaff(actor)) return true;
    if (actor.role === 'worker') return l.workerId === actor.id;
    return tx.get('projects', l.projectId)?.employerId === actor.id;
  });
});
