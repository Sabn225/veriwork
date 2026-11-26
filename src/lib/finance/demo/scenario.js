// The story the demo starts from. Every line below is a real engine command (the same ones the screens call), played on the demo clock:
// projects are created, funded, opened, competed for, reviewed, paid, refunded, disputed and allocated, so every number a screen shows is computed
// by the engine from this history and not typed in. Nothing here is a fixture: there is no stored total anywhere in this file.
//
// What it leaves behind (the screens refer to these as `rt.seed.projects.<name>`):
//   brief       the product brief's example, played to the end: 5,000,000 budget, 5 participants, 2 finalists, 1 winner (the demo worker)
//   midway      round 2 is open, the demo worker is a finalist and has already been paid for round 1
//   logo        round 2 is open; one round-1 payout failed at the simulated bank and is waiting for a retry
//   dispute     the demo worker's round-1 submission was rejected and they opened a dispute; an administrator decides
//   open        accepting applications; two people applied; the demo worker can apply
//   pending     the employer chose bank transfer (VietQR): waiting for the bank, so NOT revenue and NOT custody yet
//   draft       a draft the employer has not sent to funding
//   shortPaid   the payer's bank sent less than was asked: a reconciliation exception, not a funded project
//   refundDue   cancelled before it started: the employer's refund is calculated and waiting to be sent
//   + three finished background projects, so the monthly figures have history, and two proposals waiting for a second administrator.
import { DAY_MS, HOUR_MS } from '../clock.js';
import { REQUIRED_CONFIRMATIONS } from '../engine/funding.js';
import { simulateTransferReceived } from './runtime.js';

// The demo "today" is this many days after the first day of the story.
export const SEED_SPAN_DAYS = 75;

const CONFIRM = Object.freeze(Object.fromEntries(REQUIRED_CONFIRMATIONS.map((k) => [k, true])));
const UNMET = 'The requirement is not visible in the delivered files.';

// What each seeded project is about. Two published criteria per round: a delivery is valid only if it meets all of them.
const CONTENT = {
  label: {
    title: 'Packaging label for a tea brand', category: 'design', skills: ['Illustrator', 'Packaging'], deliverables: ['Print-ready label artwork'], timeEstimate: '8 hours',
    description: 'Design the front label of a 200 g loose-leaf tea tin. The brand name, net weight and a short product text are supplied.',
    rounds: [
      ['A label layout that shows the brand name and the net weight', 'A short written rationale of up to 100 words'],
      ['A colour version and a one-colour version of the label', 'The supplied product text is set without changes'],
      ['Print-ready artwork with 3 mm bleed', 'All fonts are outlined or included'],
    ],
  },
  captions: {
    title: 'Caption pack for a coffee shop', category: 'writing', skills: ['Copywriting', 'Social media'], deliverables: ['30 captions in a spreadsheet'], timeEstimate: '6 hours',
    description: 'Write thirty short social media captions for a small coffee shop in Da Nang, in a friendly and local voice.',
    rounds: [
      ['Five sample captions in the brand voice', 'No caption is longer than 150 characters'],
      ['Fifteen captions grouped by theme', 'Each caption has a suggested hashtag'],
      ['All thirty captions in one spreadsheet', 'A posting calendar for the first month'],
    ],
  },
  voice: {
    title: 'Voice-over for a 30-second promo', category: 'video', skills: ['Voice acting'], deliverables: ['Recorded WAV file'], timeEstimate: '3 hours',
    description: 'Record a warm, clear Vietnamese voice-over for a 30-second product promo. The script is supplied.',
    rounds: [['A 10-second sample of the opening line', 'Recorded without background noise'], ['The full script recorded once', 'The recording is between 28 and 32 seconds'], ['The final mixed WAV file', 'Delivered at 48 kHz, 24-bit']],
  },
  brief: {
    title: 'Landing page for a coffee shop', category: 'design', skills: ['Figma', 'Web design'], deliverables: ['Figma file', 'Exported assets'], timeEstimate: '10 hours',
    description: 'Design a one-page website for a small coffee shop in Da Nang: hero, menu highlights, opening hours and a map section.',
    rounds: [
      ['A homepage wireframe for desktop and mobile', 'The wireframe includes the menu and opening-hours sections'],
      ['A designed homepage with the brand colours', 'A mobile layout of the homepage'],
      ['The final Figma file with named layers', 'Exported image assets at 1x and 2x'],
    ],
  },
  video: {
    title: 'Short product video script', category: 'writing', skills: ['Scriptwriting', 'Storyboarding'], deliverables: ['Script', 'Storyboard'], timeEstimate: '8 hours',
    description: 'Write the script and a rough storyboard for a 45-second explainer video about a budgeting app for students.',
    rounds: [
      ['A one-paragraph concept and the opening scene', 'The concept names the target audience'],
      ['The complete script with timings', 'The script fits into 45 seconds when read aloud'],
      ['A storyboard of at least eight frames', 'A short note on tone and music'],
    ],
  },
  logo: {
    title: 'Logo refresh for a bicycle repair shop', category: 'design', skills: ['Logo design', 'Illustrator'], deliverables: ['Logo files'], timeEstimate: '6 hours',
    description: 'Refresh the logo of a family bicycle repair shop. The current logo and a short brief are supplied.',
    rounds: [
      ['Two logo directions as rough sketches', 'A one-sentence idea behind each direction'],
      ['One refined logo in colour and in black and white', 'The logo is readable at 32 px'],
      ['The final logo as SVG and PNG', 'A one-page usage note with the colours'],
    ],
  },
  report: {
    title: 'Customer survey summary', category: 'data', skills: ['Excel', 'Data analysis'], deliverables: ['Summary workbook', 'One-page findings'], timeEstimate: '5 hours',
    description: 'Clean the answers of a 120-response customer survey and summarise the findings in a short workbook.',
    rounds: [
      ['The cleaned data set with a note on what was removed', 'A count of valid responses per question'],
      ['Charts for the five most important questions', 'Each chart has a title and labelled axes'],
      ['A one-page findings summary', 'Three recommendations that follow from the data'],
    ],
  },
  translation: {
    title: 'App store listing in Vietnamese', category: 'translation', skills: ['Translation', 'Localisation'], deliverables: ['Translated listing'], timeEstimate: '4 hours',
    description: 'Translate the app store listing of a language-learning app from English into natural Vietnamese.',
    rounds: [
      ['The title and short description translated', 'The title is within 30 characters'],
      ['The full description translated', 'No sentence was left in English'],
      ['The final listing with release notes', 'A glossary of the terms that were kept in English'],
    ],
  },
  menu: {
    title: 'Menu translation for a restaurant', category: 'translation', skills: ['Translation'], deliverables: ['Bilingual menu text'], timeEstimate: '3 hours',
    description: 'Translate a 40-item restaurant menu into English, keeping the dish names recognisable for visitors.',
    rounds: [['Ten dishes translated as a sample', 'Original names are kept in brackets'], ['All forty items translated', 'Allergen notes are preserved'], ['The final bilingual menu text', 'Consistent terms across all items']],
  },
  kids: {
    title: 'Illustrations for a children’s book', category: 'design', skills: ['Illustration'], deliverables: ['Six illustrations'], timeEstimate: '12 hours',
    description: 'Illustrate six spreads of a short Vietnamese picture book about a snail who learns to swim.',
    rounds: [['Character sheet of the snail and two supporting animals', 'Colour palette of at most six colours'], ['Two finished spreads', 'Same character proportions on both spreads'], ['All six spreads as print-ready files', 'Text areas left clear on every spread']],
  },
};

const phone = (n) => String(9_704_000_000 + n);                 // obviously fake account numbers

export async function seedDemoWorld(rt) {
  const e = rt.engine;
  const { employer, employer2, workers, fin1, fin2, admin } = rt.people;
  const [demo, w2, w3, w4, w5, w6, w7] = workers;
  const T0 = rt.clock.now();
  const at = (day, hour = 10) => rt.clock.forwardTo(T0 + day * DAY_MS + hour * HOUR_MS);
  const calm = () => rt.limiter?.reset();                       // the story is fast on purpose: the rate limiter is for real traffic
  const deadline = new Date(T0 + (SEED_SPAN_DAYS + 45) * DAY_MS).toISOString();

  const input = (key, talentBudget, extra = {}) => {
    const c = CONTENT[key];
    return {
      title: c.title, category: c.category, description: c.description, skills: c.skills, difficulty: 'beginner', deliverables: c.deliverables, timeEstimate: c.timeEstimate,
      deadlineAt: deadline, applicationCapacity: 20, eligibility: { requiredLevel: 'beginner' }, talentBudget, currency: 'VND',
      roundSpecs: c.rounds.map((list, i) => ({ requirements: list.map((text) => ({ text })), deliverables: [c.deliverables[0]] })),
      terms: { ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT' }, ...extra,
    };
  };
  const create = (key, talentBudget, by = employer, extra = {}) => e.projects.create(by, input(key, talentBudget, extra));
  const sendToFunding = (by, projectId, providerId = 'simulated') => e.funding.submit(by, { projectId, providerId, confirmations: CONFIRM });
  const fund = async (by, projectId) => {
    const sub = await sendToFunding(by, projectId);
    await simulateTransferReceived(rt, { reference: sub.payment.reference, amount: sub.payment.amount });
    return sub;
  };
  const roundOf = (projectId, n) => rt.store.read(async (tx) => tx.find('rounds', (r) => r.projectId === projectId && r.round === n));
  const enroll = async (by, projectId, list) => {
    const out = [];
    for (const worker of list) {
      const p = await e.participation.apply(worker, { projectId, acceptTerms: true });
      out.push(await e.participation.accept(by, { participantId: p.id }));
    }
    return out;
  };
  // people hand in at different moments (the order matters: the first valid delivery receives any odd unit when a pool does not divide evenly)
  const submit = (worker, projectId, round, notes = '') => (rt.clock.advance(7 * 60_000), e.rounds.submit(worker, {
    projectId, round, notes: notes || `Round ${round} delivery`,
    files: [{ name: `round-${round}-${worker.id}.zip`, size: 1_048_576 + round * 4096, content: `demo-work:${projectId}:${round}:${worker.id}` }],
  }));
  const evaluate = async (by, submissionId, { unmet = [] } = {}) => {
    const sub = await rt.store.read(async (tx) => tx.require('submissions', submissionId));
    const rnd = await roundOf(sub.projectId, sub.round);
    const criteria = rnd.requirements.map((r, i) => ({ id: r.id, met: !unmet.includes(i), note: unmet.includes(i) ? UNMET : '' }));
    return e.rounds.evaluate(by, { submissionId, criteria, summary: unmet.length ? 'One or more published criteria are not met.' : 'Meets all published criteria.' });
  };
  // everybody in `list` hands in; the employer closes the round (the final delivery goes straight to review) and reviews each delivery
  const playRound = async (by, projectId, round, list, { unmetOf = () => [] } = {}) => {
    const subs = [];
    for (const worker of list) subs.push(await submit(worker, projectId, round));
    if (round !== 3) await e.rounds.close(by, { projectId, round });
    for (const [i, worker] of list.entries()) await evaluate(by, subs[i].id, { unmet: unmetOf(worker) });
    return subs;
  };
  const payAllRounds = async (projectId) => {
    for (const round of [1, 2, 3]) {
      const has = await rt.store.read(async (tx) => tx.count('allocations', (a) => a.projectId === projectId && a.round === round && a.status !== 'PAID'));
      if (has) await e.payouts.release(fin1, { projectId, round });
    }
  };
  const ref = {};

  // ---- day 0: the people who will be paid have a verified payout account (they must wait a day before it can be used) -----------------------
  at(0, 9);
  for (const [i, worker] of [demo, w2, w3, w4, w5].entries()) {
    const dest = await e.payouts.setDestination(worker, { bankCode: ['VCB', 'TCB', 'MB', 'ACB', 'BIDV'][i], accountNumber: phone(i + 1), accountName: worker.name.toUpperCase() });
    await e.payouts.verifyDestination(fin1, { destinationId: dest.id });
  }
  calm();

  // ---- background 1: a finished project, three participants, the winner is wrk_2 ------------------------------------------------------------
  {
    at(1); const p = await create('label', 3_000_000, employer2); await fund(employer2, p.id);
    at(2); await e.participation.open(employer2, { projectId: p.id });
    at(3); const parts = await enroll(employer2, p.id, [w2, w3, w4]);
    at(4); await e.participation.startRound1(employer2, { projectId: p.id });
    at(7); await playRound(employer2, p.id, 1, [w2, w3, w4]);
    at(8); await e.rounds.finalize(employer2, { projectId: p.id, round: 1, advance: [parts[0].id, parts[1].id] });
    at(11); await playRound(employer2, p.id, 2, [w2, w3]);
    at(12); await e.rounds.finalize(employer2, { projectId: p.id, round: 2, winnerId: parts[0].id });
    at(16); await playRound(employer2, p.id, 3, [w2]);
    at(17); await e.rounds.finalize(employer2, { projectId: p.id, round: 3 });
    at(19); await payAllRounds(p.id);
    at(20); await e.revenue.sweep(fin1, { projectId: p.id });
    ref.history1 = p.id; calm();
  }
  // ---- background 2: a smaller project with one finalist ----------------------------------------------------------------------------------
  {
    at(6); const p = await create('captions', 1_500_000, employer2); await fund(employer2, p.id);
    at(7); await e.participation.open(employer2, { projectId: p.id });
    at(8); const parts = await enroll(employer2, p.id, [w3, w4]);
    at(9); await e.participation.startRound1(employer2, { projectId: p.id });
    at(13); await playRound(employer2, p.id, 1, [w3, w4]);
    at(14); await e.rounds.finalize(employer2, { projectId: p.id, round: 1, advance: [parts[0].id] });
    at(17); await playRound(employer2, p.id, 2, [w3]);
    at(18); await e.rounds.finalize(employer2, { projectId: p.id, round: 2, winnerId: parts[0].id });
    at(23); await playRound(employer2, p.id, 3, [w3]);
    at(24); await e.rounds.finalize(employer2, { projectId: p.id, round: 3 });
    at(26); await payAllRounds(p.id);
    at(27); await e.revenue.sweep(fin1, { projectId: p.id });
    ref.history2 = p.id; calm();
  }
  // ---- background 3: cancelled before anyone started, refunded in full except what the bank charged --------------------------------------
  {
    at(12); const p = await create('voice', 1_200_000, employer2); await fund(employer2, p.id);
    at(13); await e.participation.open(employer2, { projectId: p.id });
    at(16); const out = await e.cancellation.cancel(employer2, { projectId: p.id, reason: 'The campaign was postponed to next quarter.' });
    at(17); if (out.refundId) await e.refunds.execute(fin1, { refundId: out.refundId });
    ref.history3 = p.id; calm();
  }

  // ---- the product brief's example: 5,000,000 budget, five participants, two finalists, one winner (the demo worker) -----------------------
  {
    at(30); const p = await create('brief', 5_000_000); await fund(employer, p.id);
    at(31); await e.participation.open(employer, { projectId: p.id });
    at(32); const parts = await enroll(employer, p.id, [demo, w2, w3, w4, w5]);
    at(33); await e.participation.startRound1(employer, { projectId: p.id });
    at(37); await playRound(employer, p.id, 1, [demo, w2, w3, w4, w5]);
    at(38); await e.rounds.finalize(employer, { projectId: p.id, round: 1, advance: [parts[0].id, parts[1].id] });
    at(43); await playRound(employer, p.id, 2, [demo, w2]);
    at(44); await e.rounds.finalize(employer, { projectId: p.id, round: 2, winnerId: parts[0].id });
    at(55); await playRound(employer, p.id, 3, [demo]);
    at(56); await e.rounds.finalize(employer, { projectId: p.id, round: 3 });
    at(58); await payAllRounds(p.id);
    at(59); await e.revenue.sweep(fin1, { projectId: p.id });
    ref.brief = p.id; calm();
  }

  // ---- the founder's compensation budget: one payment made with two people, one waiting for the second --------------------------------------
  {
    at(60);
    const paid = await e.revenue.proposeFounderPayment(fin1, { amount: 150_000, note: 'Compensation for October (demo)' });
    await e.approvals.decide(fin2, { approvalId: paid.approvalId, decision: 'APPROVE', reason: 'Within the monthly target.' });
    ref.founderPaymentApprovalId = paid.approvalId;
    await e.revenue.proposeExpense(fin1, { budget: 'operations', amount: 60_000, memo: 'Payment-provider sandbox subscription (demo)' });
    calm();
  }

  // ---- midway: a finalist in round 2 (the demo worker), already paid for round 1 -----------------------------------------------------------
  {
    at(64); const p = await create('video', 3_000_000); await fund(employer, p.id);
    at(65); await e.participation.open(employer, { projectId: p.id });
    at(66); const parts = await enroll(employer, p.id, [demo, w3, w4, w5]);
    at(67); await e.participation.startRound1(employer, { projectId: p.id });
    at(70); await playRound(employer, p.id, 1, [demo, w3, w4, w5]);
    at(71); await e.rounds.finalize(employer, { projectId: p.id, round: 1, advance: [parts[0].id, parts[1].id] });
    at(72); await e.payouts.release(fin1, { projectId: p.id, round: 1 });
    ref.midway = p.id; calm();
  }

  // ---- logo: round 2 is open; the simulated bank refuses the first round-1 transfer ---------------------------------------------------------
  {
    at(63); const p = await create('logo', 2_000_000); await fund(employer, p.id);
    at(64); await e.participation.open(employer, { projectId: p.id });
    at(65); const parts = await enroll(employer, p.id, [w2, demo, w3, w4]);
    at(66); await e.participation.startRound1(employer, { projectId: p.id });
    at(69); await playRound(employer, p.id, 1, [w2, demo, w3, w4]);
    at(71); await e.rounds.finalize(employer, { projectId: p.id, round: 1, advance: [parts[0].id, parts[2].id] });
    at(72); rt.sim.failNextPayouts(1);
    await e.payouts.release(fin1, { projectId: p.id, round: 1 });
    rt.sim.setPayoutMode('AUTO');
    ref.logo = p.id; calm();
  }

  // ---- dispute: the demo worker's delivery was rejected, and they disagree --------------------------------------------------------------
  {
    at(62); const p = await create('report', 1_800_000); await fund(employer, p.id);
    at(63); await e.participation.open(employer, { projectId: p.id });
    at(64); await enroll(employer, p.id, [demo, w3, w4]);
    at(65); await e.participation.startRound1(employer, { projectId: p.id });
    at(68); await playRound(employer, p.id, 1, [demo, w3, w4], { unmetOf: (worker) => (worker.id === demo.id ? [1] : []) });
    at(69);
    const d = await e.disputes.open(demo, { projectId: p.id, round: 1, type: 'REJECTED_SUBMISSION', reason: 'The chart titles are in the file: they are on the second sheet of the workbook.' });
    await e.disputes.addMessage(employer, { disputeId: d.id, text: 'The titles are on the sheet named Notes, not on the charts as the criterion asks.' });
    ref.dispute = p.id; ref.disputeId = d.id; calm();
  }

  // ---- open for applications -------------------------------------------------------------------------------------------------------------
  {
    at(71); const p = await create('translation', 1_000_000); await fund(employer, p.id);
    at(72); await e.participation.open(employer, { projectId: p.id });
    at(73); await e.participation.apply(w5, { projectId: p.id, acceptTerms: true });
    at(73, 15); await e.participation.apply(w6, { projectId: p.id, acceptTerms: true });
    ref.open = p.id; calm();
  }

  // ---- the employer chose a bank transfer: the finance team has not seen the money yet -------------------------------------------------------
  {
    at(73, 11); const p = await create('menu', 2_500_000);
    const sub = await sendToFunding(employer, p.id, 'vietqr');
    ref.pending = p.id; ref.pendingPaymentId = sub.payment.id; calm();
  }

  // ---- a draft the employer has not sent to funding ---------------------------------------------------------------------------------------
  { at(74, 9); const p = await create('kids', 4_000_000); ref.draft = p.id; calm(); }

  // ---- another employer: the bank sent less than was asked (a reconciliation exception) -----------------------------------------------------
  {
    at(72, 14); const p = await create('menu', 2_000_000, employer2, { title: 'Menu translation for a seafood restaurant' });
    const sub = await sendToFunding(employer2, p.id);
    await simulateTransferReceived(rt, { reference: sub.payment.reference, amount: sub.payment.amount - 50_000 });
    ref.shortPaid = p.id; calm();
  }

  // ---- another employer: cancelled before it started; the refund is worked out and waits for the finance team ------------------------------------
  {
    at(70); const p = await create('captions', 1_600_000, employer2, { title: 'Caption pack for a bakery' }); await fund(employer2, p.id);
    at(71); await e.participation.open(employer2, { projectId: p.id });
    at(74); const out = await e.cancellation.cancel(employer2, { projectId: p.id, reason: 'The bakery closed for renovation.' });
    ref.refundDue = p.id; ref.refundId = out.refundId; calm();
  }

  // ---- two proposals waiting for the other administrator (nobody approves their own) -------------------------------------------------------
  {
    at(74, 12);
    const founder = await e.revenue.proposeFounderPayment(fin1, { amount: 50_000, note: 'Compensation for November, first part (demo)' });
    const transfer = await e.revenue.proposeBudgetTransfer(fin2, { from: 'operations', to: 'growth', amount: 20_000, reason: 'Move part of the operations budget to a growth experiment (demo).' });
    ref.pendingApprovals = [founder.approvalId, transfer.approvalId].filter(Boolean); calm();
  }

  // ---- today ---------------------------------------------------------------------------------------------------------------------------------
  at(SEED_SPAN_DAYS, 0);
  rt.clock.goLive();
  await e.runScheduled();
  rt.seed = Object.freeze({ projects: Object.freeze(ref), spanDays: SEED_SPAN_DAYS, startedAt: T0 });
  return rt.seed;
}
