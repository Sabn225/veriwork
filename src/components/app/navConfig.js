// The workspace's navigation, in one place: the sidebar, the mobile drawer and the breadcrumbs all read it.
// `label` and `group` are dictionary keys (lib/dictionary.app.js).
export const APP_NAV = [
  {
    group: 'app.nav.group.workspace',
    items: [
      { href: '/dashboard', icon: 'dashboard', label: 'app.nav.dashboard' },
      { href: '/projects', icon: 'briefcase', label: 'app.nav.projects' },
      { href: '/services', icon: 'package', label: 'app.nav.services' },
    ],
  },
  {
    group: 'fin.nav.group',
    items: [
      { href: '/employer', icon: 'briefcase', label: 'fin.nav.employer' },
      { href: '/earnings', icon: 'banknote', label: 'fin.nav.earnings' },
      { href: '/admin/finance', icon: 'shield-check', label: 'fin.nav.admin' },
      { href: '/founder', icon: 'chart', label: 'fin.nav.founder' },
    ],
  },
  {
    group: 'app.nav.group.you',
    items: [
      { href: '/profile', icon: 'user', label: 'app.nav.profile' },
      { href: '/trust', icon: 'shield-check', label: 'app.nav.trust' },
      { href: '/settings', icon: 'settings', label: 'app.nav.settings' },
    ],
  },
];

export const APP_ITEMS = APP_NAV.flatMap((g) => g.items);

// A signed-in person sees the screens of their account type. Visitors of the sample workspace see everything.
// This only tidies the menu: it is not access control. Protect pages that show real data on the server.
const HIDDEN = {
  freelancer: ['/employer', '/admin/finance', '/founder'],
  business: ['/dashboard', '/services', '/earnings', '/admin/finance', '/founder', '/profile', '/trust'],
};
export const navFor = (role) => APP_NAV
  .map((group) => ({ ...group, items: group.items.filter((item) => !HIDDEN[role]?.includes(item.href)) }))
  .filter((group) => group.items.length);
export const homeFor = (role) => (role === 'business' ? '/employer' : '/dashboard');

export const isActive = (pathname, href) => pathname === href || pathname.startsWith(`${href}/`);
