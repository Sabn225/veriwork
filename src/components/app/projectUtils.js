// Helpers shared by the Dashboard and the Projects page (sample listings from lib/sampleProjects.js).
import { fold } from '../../lib/text';

export const CATEGORY_ICONS = {
  writing: 'pen-line',
  design: 'palette',
  development: 'code',
  marketing: 'megaphone',
  data: 'chart',
};

// "$120–$250" or "$10–$18/hr"
export function budgetLabel(project, t) {
  const { min, max, unit } = project.budget;
  const range = min === max ? `$${min}` : `$${min}–$${max}`;
  return unit === 'hour' ? `${range}${t('pj.perHour')}` : range;
}

// Skills of the project that the person also has (accent- and case-insensitive).
export function matchedSkills(project, skills) {
  const have = new Set(skills.map((s) => fold(s.name)));
  return project.skills.filter((s) => have.has(fold(s)));
}

// Average of the budget range, in dollars, used to sort by budget (hourly rates are compared as they are).
export const budgetMid = (project) => (project.budget.min + project.budget.max) / 2;
