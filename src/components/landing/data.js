// Shared helpers for the public pages: sample-project lookups, category icons, localisation and search folding.
// All project data comes from lib/sampleProjects.js (illustrative samples, labelled as such wherever they appear).
import { SAMPLE_PROJECTS, PROJECT_CATEGORIES } from '../../lib/sampleProjects';

export { SAMPLE_PROJECTS, PROJECT_CATEGORIES };

export const CATEGORY_ICONS = {
  writing: 'pen-line',
  design: 'palette',
  development: 'code',
  marketing: 'megaphone',
  data: 'chart',
};

// Localised field: { en, vi } objects or plain strings.
export const pick = (value, language) => (typeof value === 'string' ? value : (value && (value[language] || value.en)) || '');

// Lower-case and strip accents so that typing "thiet ke" still finds "thiết kế".
export const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd');

export const budgetLabel = (p) => `$${p.budget.min}–$${p.budget.max}`;

// The card in the hero shows one real entry of the sample data, never an invented one.
export const FEATURED_PROJECT = SAMPLE_PROJECTS.find((p) => p.id === 'p3') || SAMPLE_PROJECTS[0];

// Skills that appear in the sample listings of each category, used as the one-line description under a category tile.
export const CATEGORY_SKILLS = Object.fromEntries(
  PROJECT_CATEGORIES.map((c) => [c, [...new Set(SAMPLE_PROJECTS.filter((p) => p.category === c).flatMap((p) => p.skills))]]),
);
