// Role-based access control. The engine receives an `actor` ({ id, role }) from whatever authenticated the request
// (a session in the real product; the demo role switcher here) and checks it for every command.
import { ERR, PERMISSIONS, ROLES } from './constants.js';
import { fail } from './errors.js';

export const isRole = (role) => Object.values(ROLES).includes(role);

export function can(actor, permission) {
  if (!actor || !isRole(actor.role) || !actor.id) return false;
  return Boolean(PERMISSIONS[permission]?.includes(actor.role));
}

export function assertCan(actor, permission) {
  if (!can(actor, permission)) fail(ERR.FORBIDDEN, `${actor?.role || 'anonymous'} may not ${permission}`, { permission, role: actor?.role });
  return actor;
}

// Maker-checker: the person who asked for a sensitive action may never be the person who approves it.
export function assertDifferentActors(maker, checker) {
  if (maker === checker) fail(ERR.SAME_ACTOR, 'The second reviewer must be a different person', { actorId: checker });
}

export const permissionsOf = (role) => Object.keys(PERMISSIONS).filter((p) => PERMISSIONS[p].includes(role));
