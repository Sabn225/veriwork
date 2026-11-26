// Who may read what. A command checks its permission inside the command; every read that returns money or personal data is checked
// here, so a screen can never show one person's money to another, however it was built.
//
//   staff         finance administrator, administrator, auditor (finance.view.operations): everything on the operations desk
//   owner         the employer who created the project: that project, its payments, its refunds, its disputes
//   evaluator     the evaluator assigned to a project: that project's submissions and results
//   participant   a worker taking part in a project: their own row, earnings, records, payouts and disputes
import { ERR, ROLES } from '../constants.js';
import { fail } from '../errors.js';
import { can } from '../rbac.js';

export const signedIn = (actor) => Boolean(actor?.id && actor?.role);
export const isStaff = (actor) => can(actor, 'finance.view.operations');

export function deny(actor, what) {
  fail(ERR.FORBIDDEN, `${actor?.role || 'anonymous'} may not view ${what}`, { role: actor?.role || null, what });
}

export function requireSignedIn(actor) {
  if (!signedIn(actor)) fail(ERR.FORBIDDEN, 'Sign in to see this', {});
  return actor;
}

export function requireStaff(actor, what, permission = 'finance.view.operations') {
  if (!can(actor, permission)) deny(actor, what);
  return actor;
}

// 'staff' | 'owner' | 'evaluator' | 'participant' | null
export function relationToProject(tx, actor, project) {
  if (!signedIn(actor) || !project) return null;
  if (isStaff(actor)) return 'staff';
  if (actor.role === ROLES.EMPLOYER && project.employerId === actor.id) return 'owner';
  if (actor.role === ROLES.EVALUATOR && (project.evaluatorIds || []).includes(actor.id)) return 'evaluator';
  if (actor.role === ROLES.WORKER && tx.find('participants', (p) => p.projectId === project.id && p.workerId === actor.id)) return 'participant';
  return null;
}

// Throws unless the actor relates to the project in one of the allowed ways; returns the relation.
export function requireProjectRelation(tx, actor, project, allowed, what = 'this project') {
  const rel = relationToProject(tx, actor, project);
  if (!rel || !allowed.includes(rel)) deny(actor, what);
  return rel;
}

export const FULL_VIEW = Object.freeze(['staff', 'owner', 'evaluator']);
