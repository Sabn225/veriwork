// Which roles may open which part of the money screens, and where each role starts. Used by the provider (to switch role when a visitor
// follows a link to another area), by the demo bar (to move to the new role's page) and to hold back a page until the role fits.
export const AREAS = Object.freeze([
  { prefix: '/employer', roles: ['employer'], defaultRole: 'employer' },
  { prefix: '/earnings', roles: ['worker'], defaultRole: 'worker' },
  { prefix: '/admin', roles: ['fin1', 'fin2', 'admin', 'auditor'], defaultRole: 'fin1' },
  { prefix: '/founder', roles: ['founder', 'fin1', 'fin2', 'admin', 'auditor'], defaultRole: 'founder' },
]);

export const ROLE_HOME = Object.freeze({
  employer: '/employer', worker: '/earnings', fin1: '/admin/finance', fin2: '/admin/finance', admin: '/admin/finance', auditor: '/admin/finance', founder: '/founder',
});

export const areaFor = (pathname) => AREAS.find((a) => pathname === a.prefix || pathname.startsWith(`${a.prefix}/`)) || null;
export const areaAllows = (pathname, roleKey) => {
  const area = areaFor(pathname || '');
  return !area || area.roles.includes(roleKey);
};
