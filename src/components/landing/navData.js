// What the header, the mobile drawer and the footer link to. Only real destinations: pages that exist and anchors that exist on the home page.
import { PROJECT_CATEGORIES, CATEGORY_ICONS } from './data';

// Home-page sections in page order. The header highlights the one in view.
export const SPY_IDS = ['hero', 'categories', 'how-it-works', 'projects', 'why', 'credential', 'trust', 'cta'];

export const BROWSE_ITEMS = [
  { id: 'all', href: '/projects', icon: 'search', title: 'nav.allProjects', desc: 'nav.allProjectsDesc' },
  { id: 'services', href: '/services', icon: 'briefcase', title: 'nav.services', desc: 'nav.servicesDesc' },
];

export const CATEGORY_ITEMS = PROJECT_CATEGORIES.map((id) => ({
  id, href: `/projects?category=${id}`, icon: CATEGORY_ICONS[id], title: `cat.${id}`,
}));

export const WHY_ITEMS = [
  { id: 'why', href: '/#why', icon: 'sparkles', title: 'nav.whatYouGet', desc: 'nav.whatYouGetDesc', section: 'why' },
  { id: 'how', href: '/#how-it-works', icon: 'list-checks', title: 'nav.howItWorks', desc: 'nav.howItWorksDesc', section: 'how-it-works' },
  { id: 'credential', href: '/#credential', icon: 'file-badge', title: 'nav.credential', desc: 'nav.credentialDesc', section: 'credential' },
  { id: 'trust', href: '/#trust', icon: 'shield-check', title: 'nav.trustSystem', desc: 'nav.trustSystemDesc', section: 'trust' },
  { id: 'score', href: '/trust', icon: 'award', title: 'nav.trust', desc: 'nav.trustDesc' },
];

// Which dropdown a home-page section belongs to (for the highlighted state of its button).
export const FIND_SECTIONS = ['categories', 'projects'];
export const WHY_SECTIONS = ['how-it-works', 'why', 'credential', 'trust'];

// Footer columns.
export const FOOTER_COLUMNS = [
  {
    title: 'footer.product',
    links: [
      { href: '/projects', label: 'nav.allProjects' },
      { href: '/services', label: 'nav.services' },
      { href: '/trust', label: 'nav.trust' },
    ],
  },
  {
    title: 'footer.learn',
    links: [
      { href: '/#how-it-works', label: 'nav.howItWorks' },
      { href: '/#credential', label: 'nav.credential' },
      { href: '/#trust', label: 'nav.trustSystem' },
    ],
  },
  {
    title: 'footer.account',
    links: [
      { href: '/login', label: 'auth.login' },
      { href: '/signup', label: 'auth.signup' },
    ],
  },
];
