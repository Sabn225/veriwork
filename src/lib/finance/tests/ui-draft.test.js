// The employer wizard's data layer: what a person types becomes exactly the input the engine accepts, and every problem lands on the right step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { REQUIRED_CONFIRMATIONS } from '../engine/funding.js';
import { DEFAULT_PAYOUT_POLICY, DEFAULT_SETTINGS } from '../policy.js';
import { CATEGORY_IDS, CONFIRMATION_KEYS, IP_MODELS, checkForm, emptyForm, endOfDayIso, formFromProject, isoToDay, previewPools, stepOfField, toDraft } from '../ui/draft.js';
import { confirmations, makeWorld } from './world.js';

const NOW = Date.parse('2026-03-02T09:00:00.000Z');
const policy = { settings: DEFAULT_SETTINGS, payoutPolicy: DEFAULT_PAYOUT_POLICY, nowMs: NOW };

const filled = () => ({
  ...emptyForm({ payoutPolicy: DEFAULT_PAYOUT_POLICY, settings: DEFAULT_SETTINGS, nowMs: NOW }),
  title: 'Landing page for a coffee shop', category: 'design', description: 'Design and deliver a landing page for a small coffee shop in Da Nang.',
  skills: 'Figma, Web design', difficulty: 'beginner', deliverables: 'Figma file\nExported assets', timeEstimate: '10 hours', requiredLevel: 'beginner',
  budget: '5.000.000',
  specs: [
    { requirements: 'A homepage mock-up is delivered\nThe brand colours are used', deliverables: 'Homepage mock-up' },
    { requirements: 'Mobile and desktop layouts are delivered', deliverables: 'Prototype link' },
    { requirements: 'All pages are delivered as an editable Figma file', deliverables: 'Final Figma file\nExported assets' },
  ],
});

test('the wizard starts from the published policy: the split, the limits and the revision count are not typed in', () => {
  const f = emptyForm({ payoutPolicy: DEFAULT_PAYOUT_POLICY, settings: DEFAULT_SETTINGS, nowMs: NOW });
  assert.deepEqual(f.pct, ['20', '20', '60']);
  assert.equal(f.maxParticipants, 5);
  assert.equal(f.maxFinalists, 2);
  assert.equal(f.maxRevisions, '1');
  assert.equal(f.ip, 'ASSIGNMENT_AFTER_FULL_PAYMENT');
  assert.equal(f.deemedAcceptance, false);
  assert.ok(f.deadline > '2026-03-02', 'the suggested deadline is in the future');
});

test('a completely filled form passes the engine check and carries the typed numbers as whole amounts', () => {
  const check = checkForm(filled(), policy);
  assert.deepEqual(check.issues, []);
  assert.equal(check.valid, true);
  assert.equal(check.firstBadStep, 0);
  assert.equal(check.draft.talentBudget, 5_000_000);
  assert.deepEqual(check.draft.payoutConfig.roundBps, [2000, 2000, 6000]);
  assert.deepEqual(check.draft.skills, ['Figma', 'Web design']);
  assert.equal(check.draft.roundSpecs[0].requirements.length, 2);
});

test('an empty form is refused with every missing field placed on the step that asks for it', () => {
  const check = checkForm(emptyForm({ payoutPolicy: DEFAULT_PAYOUT_POLICY, settings: DEFAULT_SETTINGS, nowMs: NOW }), policy);
  assert.equal(check.valid, false);
  assert.equal(check.firstBadStep, 1);
  const fields = (step) => check.byStep[step].map((i) => i.field);
  for (const f of ['title', 'category', 'description', 'skills', 'difficulty', 'deliverables', 'timeEstimate']) assert.ok(fields(1).includes(f), `${f} belongs to step 1`);
  assert.ok(fields(2).includes('eligibility.requiredLevel'));
  assert.ok(fields(3).includes('talentBudget'));
  for (const i of [0, 1, 2]) assert.ok(fields(3).includes(`roundSpecs.${i}`), `round ${i + 1} needs its criteria`);
  assert.equal(check.byStep[4].length, 0, 'the fee step only shows a price: nothing to fill in');
});

test('a split that does not add up to 100% is caught, and the cards still show each round\'s own share', () => {
  const form = { ...filled(), pct: ['20', '20', '45'] };
  const check = checkForm(form, policy);
  assert.equal(check.valid, false);
  const sum = check.issues.find((i) => i.field === 'payout.sum');
  assert.ok(sum, 'the sum problem is reported');
  assert.equal(sum.code, 'PAYOUT_PERCENT_SUM');
  assert.equal(sum.step, 3);
  const preview = previewPools(5_000_000, check.draft.payoutConfig.roundBps);
  assert.equal(preview.exact, false);
  assert.equal(preview.totalBps, 8500);
  assert.deepEqual(preview.pools, [1_000_000, 1_000_000, 2_250_000]);
});

test('a percentage that is not a number is reported as "enter a percentage", never silently read as zero', () => {
  const check = checkForm({ ...filled(), pct: ['20', 'abc', '60'] }, policy);
  const sum = check.issues.find((i) => i.field === 'payout.sum');
  assert.ok(sum);
  assert.equal(sum.code, 'INVALID_INPUT');
  assert.deepEqual(previewPools(5_000_000, check.draft.payoutConfig.roundBps).pools, [1_000_000, null, 3_000_000]);
});

test('round 3 below its minimum, a tiny round 1, and too many participants or finalists are refused by the engine\'s own limits', () => {
  assert.ok(checkForm({ ...filled(), pct: ['40', '40', '20'] }, policy).has('payout.round3'));
  assert.ok(checkForm({ ...filled(), pct: ['2', '38', '60'] }, policy).has('payout.round1'));
  const tooMany = checkForm({ ...filled(), maxParticipants: 6 }, policy);
  assert.ok(tooMany.has('payout.maxParticipants'));
  assert.equal(tooMany.issues.find((i) => i.field === 'payout.maxParticipants').step, 2);
  const finalists = checkForm({ ...filled(), maxFinalists: 3 }, policy);
  assert.ok(finalists.has('payout.maxFinalists'));
  assert.equal(finalists.issues.find((i) => i.field === 'payout.maxFinalists').step, 3);
});

test('a budget under the minimum, with decimals or with letters is refused; a thousands separator of either language is understood', () => {
  assert.ok(checkForm({ ...filled(), budget: '50.000' }, policy).has('talentBudget'));
  assert.ok(checkForm({ ...filled(), budget: '5000000.5' }, policy).has('talentBudget'));
  assert.ok(checkForm({ ...filled(), budget: 'five' }, policy).has('talentBudget'));
  assert.equal(checkForm({ ...filled(), budget: '5,000,000' }, policy).draft.talentBudget, 5_000_000);
  assert.equal(checkForm({ ...filled(), budget: '5 000 000' }, policy).draft.talentBudget, 5_000_000);
});

test('the deadline must be a real date in the future (the demo clock decides what "future" means)', () => {
  assert.ok(checkForm({ ...filled(), deadline: '2026-03-01' }, policy).has('deadlineAt'));
  assert.ok(checkForm({ ...filled(), deadline: '2026-02-30' }, policy).has('deadlineAt'), 'a day that does not exist is not a date');
  assert.ok(checkForm({ ...filled(), deadline: '' }, policy).has('deadlineAt'));
  assert.equal(checkForm({ ...filled(), deadline: '2026-04-15' }, policy).has('deadlineAt'), false);
  assert.equal(endOfDayIso('2026-02-30'), null);
  assert.equal(isoToDay(endOfDayIso('2026-12-31')), '2026-12-31');
});

test('the preview of the three pools is the engine\'s, so the brief\'s example reads 1,000,000 / 1,000,000 / 3,000,000', () => {
  const p = previewPools(5_000_000, [2000, 2000, 6000]);
  assert.equal(p.exact, true);
  assert.deepEqual(p.pools, [1_000_000, 1_000_000, 3_000_000]);
  // an amount that does not divide evenly: round 3 takes the remainder, nothing is lost
  const odd = previewPools(1_000_003, [2000, 2000, 6000]);
  assert.equal(odd.pools.reduce((a, b) => a + b, 0), 1_000_003);
  assert.equal(previewPools(null, [2000, 2000, 6000]).exact, false);
});

test('the seven confirmations of the screen are exactly the seven the engine requires', () => {
  assert.deepEqual([...CONFIRMATION_KEYS].sort(), [...REQUIRED_CONFIRMATIONS].sort());
  assert.equal(CONFIRMATION_KEYS.length, 7);
  assert.equal(stepOfField('terms.ip'), 5);
  assert.ok(IP_MODELS.length === 3 && CATEGORY_IDS.includes('design') && CATEGORY_IDS.includes('translation'));
});

test('what the wizard produces is accepted by the real engine, locked into a price, and read back into the same form', async () => {
  const w = await makeWorld({ startIso: '2026-03-02T09:00:00.000Z' });
  const form = filled();
  const check = checkForm(form, { settings: DEFAULT_SETTINGS, payoutPolicy: DEFAULT_PAYOUT_POLICY, nowMs: w.clock.now() });
  assert.equal(check.valid, true, JSON.stringify(check.issues));
  const project = await w.engine.projects.create(w.employer, check.draft);
  assert.equal(project.status, 'DRAFT');
  assert.equal(project.talentBudget, 5_000_000);
  assert.deepEqual(project.payoutConfig.roundBps, [2000, 2000, 6000]);

  const back = formFromProject(project, { nowMs: w.clock.now() });
  assert.equal(back.title, form.title);
  assert.deepEqual(back.pct, ['20', '20', '60']);
  assert.equal(back.budget, '5000000');
  assert.deepEqual(back.specs.map((s) => s.requirements), form.specs.map((s) => s.requirements));
  assert.deepEqual(toDraft(back).roundSpecs, check.draft.roundSpecs, 'a resumed draft reads back to the same rounds');
  assert.equal(toDraft(back).talentBudget, 5_000_000);

  const quote = await w.engine.previewQuote({ talentBudget: 5_000_000, category: 'design', employerId: w.employer.id, providerId: 'simulated', roundBps: check.draft.payoutConfig.roundBps });
  assert.equal(quote.quote.platformFeeAmount, 750_000);
  assert.equal(quote.quote.employerTotalPayable, 5_750_000);
  const funded = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'simulated', confirmations: Object.fromEntries(CONFIRMATION_KEYS.map((k) => [k, true])) });
  assert.equal(funded.payment.amount, quote.quote.employerTotalPayable, 'the price on the wizard is the price that is locked');
  assert.deepEqual(confirmations, Object.fromEntries(REQUIRED_CONFIRMATIONS.map((k) => [k, true])));
});
