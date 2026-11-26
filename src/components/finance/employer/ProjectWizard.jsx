'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useLanguage } from '../../../lib/LanguageContext';
import { CONFIRMATION_KEYS, WIZARD_STEPS, checkForm, emptyForm, formFromProject, previewPools } from '../../../lib/finance/ui/draft';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import Icon from '../../ui/Icon';
import { Skeleton } from '../../ui/Skeleton';
import { PageHeader } from '../../app/Common';
import { useFinance } from '../context';
import { useFinanceAction, useFinanceQuery, useFormat, useLiveQuote } from '../hooks';
import { focusField, issueText } from './issues';
import { PriceAside, StepFee, StepInfo, StepParticipants, StepPayout, StepReview } from './steps';
import './employer.css';

const STEP_VIEWS = { 1: StepInfo, 2: StepParticipants, 3: StepPayout, 4: StepFee, 5: StepReview };

// A payment method the employer has not chosen yet starts on the first one this deployment offers (the pretend bank in the demo).
const defaultProvider = (providers) => (providers.find((p) => p.mode === 'SIMULATED' && p.configured) || providers.find((p) => p.configured) || { id: '' }).id;

function WizardBody({ pricing, draft }) {
  const { t } = useLanguage();
  const f = useFormat();
  const router = useRouter();
  const { now } = useFinance();
  const { run, busy } = useFinanceAction();
  const policy = useMemo(() => ({ settings: pricing.settings, payoutPolicy: pricing.payoutPolicy }), [pricing]);

  const [form, setForm] = useState(() => (draft ? formFromProject(draft, { nowMs: now }) : emptyForm({ ...policy, nowMs: now })));
  const [step, setStep] = useState(draft ? 5 : 1);
  const [attempted, setAttempted] = useState({});
  const [tick, setTick] = useState(0);
  const [confirm, setConfirmState] = useState({});
  const [projectId, setProjectId] = useState(draft ? draft.id : null);
  const headingRef = useRef(null);
  const summaryRef = useRef(null);
  const firstRender = useRef(true);

  const set = (key, value) => setForm((cur) => ({ ...cur, [key]: value }));
  const setPct = (i, value) => setForm((cur) => ({ ...cur, pct: cur.pct.map((p, j) => (j === i ? value : p)) }));
  const setSpec = (i, key, value) => setForm((cur) => ({ ...cur, specs: cur.specs.map((s, j) => (j === i ? { ...s, [key]: value } : s)) }));
  const setConfirm = (key, value) => setConfirmState((cur) => ({ ...cur, [key]: value }));

  const check = useMemo(() => checkForm(form, { ...policy, nowMs: now }), [form, policy, now]);
  const providerId = form.providerId || defaultProvider(pricing.providers);
  const roundBps = check.draft.payoutConfig.roundBps;
  const splitIsExact = previewPools(check.draft.talentBudget, roundBps).exact;
  const live = useLiveQuote({ talentBudget: check.draft.talentBudget, category: form.category, roundBps: splitIsExact ? roundBps : null, providerId });

  // Problems are shown for a step once the person has tried to leave it.
  const stepIssues = check.byStep[step];
  const showErrors = Boolean(attempted[step]);
  const err = (field) => {
    if (!showErrors) return undefined;
    const issue = check.issues.find((i) => i.field === field);
    return issue ? issueText(t, f, issue, policy) : undefined;
  };

  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    if (headingRef.current) headingRef.current.focus();
  }, [step]);
  useEffect(() => { if (tick > 0 && summaryRef.current) summaryRef.current.focus(); }, [tick]);

  const stepsBefore = (n) => [1, 2, 3, 4, 5].filter((s) => s < n);
  const canOpen = (n) => n <= step || stepsBefore(n).every((s) => check.byStep[s].length === 0);
  const attempt = () => { setAttempted((cur) => ({ ...cur, [step]: true })); setTick((n) => n + 1); };
  const goTo = (n) => { if (canOpen(n)) setStep(n); else attempt(); };
  const next = () => { if (stepIssues.length) attempt(); else setStep(Math.min(5, step + 1)); };
  const fillExample = () => setForm((cur) => ({ ...cur, budget: '5000000', pct: pricing.payoutPolicy.roundBps.map((b) => String(b / 100)), maxParticipants: 5, maxFinalists: 2 }));

  const confirmations = Object.fromEntries(CONFIRMATION_KEYS.map((k) => [k, Boolean(confirm[k])]));
  const allConfirmed = CONFIRMATION_KEYS.every((k) => confirmations[k]);
  const draftReady = [1, 2, 3].every((s) => check.byStep[s].length === 0);

  // Creating the draft is what the engine calls a "draft"; it only exists once steps 1 to 3 are complete.
  const saveDraft = async ({ fund }) => {
    if (fund && !check.valid) {
      const bad = check.firstBadStep;
      setAttempted((cur) => ({ ...cur, [bad]: true }));
      setStep(bad);
      setTick((n) => n + 1);
      return;
    }
    const out = await run(async ({ engine, actor }) => {
      let id = projectId;
      if (id) await engine.projects.update(actor, { projectId: id, patch: check.draft });
      else { const created = await engine.projects.create(actor, check.draft); id = created.id; setProjectId(id); }
      if (fund) await engine.funding.submit(actor, { projectId: id, providerId, confirmations });
      return id;
    }, { success: fund ? t('fin.emp.toast.requested') : t('fin.emp.toast.saved') });
    if (out.ok) router.push(`/employer/projects/${out.result}`);
  };

  const w = {
    form, set, setPct, setSpec, err, check, policy, pricing, providerId, confirm, setConfirm, go: goTo, fillExample, nowMs: now,
    feeRule: live.feeRule, quote: live.quote, quotePending: live.pending,
  };
  const View = STEP_VIEWS[step];

  return (
    <div className="app-page wizard">
      <PageHeader
        eyebrow={t('fin.emp.eyebrow')}
        title={draft ? t('fin.emp.wizard.resume') : t('fin.emp.wizard.title')}
        lead={t('fin.emp.wizard.lead')}
        actions={<Button href="/employer" variant="outline" icon="arrow-left">{t('fin.emp.backToList')}</Button>}
      />

      <nav aria-label={t('fin.emp.stepper')}>
        <ol className="wizard-steps">
          {WIZARD_STEPS.map((id, i) => {
            const n = i + 1;
            const state = n < step ? 'done' : n === step ? 'current' : 'todo';
            return (
              <li key={id} className="wizard-step" data-state={state}>
                <button type="button" className="wizard-step-btn" aria-current={n === step ? 'step' : undefined} onClick={() => goTo(n)}>
                  <span className="wizard-step-num" aria-hidden="true">{state === 'done' ? <Icon name="check" /> : n}</span>
                  <span className="wizard-step-label">
                    <span className="fin-sr">{t('fin.emp.stepOf', { n, total: WIZARD_STEPS.length })}: </span>
                    {t(`fin.emp.step.${id}`)}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="wizard-layout">
        <section className="panel wizard-main" aria-labelledby="wizard-step-title">
          <h2 id="wizard-step-title" ref={headingRef} tabIndex={-1} className="panel-title wizard-step-title">
            {t('fin.emp.stepOf', { n: step, total: WIZARD_STEPS.length })} · {t(`fin.emp.step.${WIZARD_STEPS[step - 1]}`)}
          </h2>
          <p className="panel-lead">{t(`fin.emp.step.${WIZARD_STEPS[step - 1]}.lead`)}</p>

          {showErrors && stepIssues.length ? (
            <div className="fin-errsum" role="alert" tabIndex={-1} ref={summaryRef}>
              <p className="fin-errsum-title"><Icon name="alert" /> {t('fin.emp.errors', { count: stepIssues.length })}</p>
              <ul>
                {stepIssues.map((issue) => (
                  <li key={issue.field}>
                    <button type="button" className="link-btn" onClick={() => focusField(issue.field)}>{issueText(t, f, issue, policy)}</button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="wizard-body"><View w={w} /></div>

          <div className="wizard-nav">
            {step > 1 ? <Button variant="outline" icon="arrow-left" onClick={() => setStep(step - 1)}>{t('fin.common.back')}</Button> : <span />}
            <div className="wizard-nav-end">
              {step >= 4 ? (
                <Button variant="ghost" icon="save" disabled={!draftReady || busy} loading={busy} onClick={() => saveDraft({ fund: false })} title={draftReady ? undefined : t('fin.emp.saveNeeds')}>
                  {t('fin.emp.saveDraft')}
                </Button>
              ) : null}
              {step < 5 ? (
                <Button iconEnd="arrow-right" onClick={next}>{t('fin.common.next')}</Button>
              ) : (
                <Button icon="lock" disabled={!allConfirmed || busy} loading={busy} onClick={() => saveDraft({ fund: true })}>{t('fin.emp.createRequest')}</Button>
              )}
            </div>
          </div>
          {step === 5 && !allConfirmed ? <p className="fin-faint wizard-hint">{t('fin.emp.confirm.needAll')}</p> : null}
        </section>
        <PriceAside w={w} />
      </div>
    </div>
  );
}

function WizardLoading() {
  return (
    <div className="app-page" aria-busy="true">
      <Skeleton height={56} radius="14px" />
      <Skeleton height={360} radius="16px" />
    </div>
  );
}

// Opens the wizard: new, or `?draft=<id>` to carry on with a draft that was saved earlier (or that was sent back to draft by an edit).
export default function ProjectWizard() {
  const { t } = useLanguage();
  const draftId = useSearchParams().get('draft');
  const pricing = useFinanceQuery('pricing', ({ engine, actor }) => engine.pricing(actor));
  const draft = useFinanceQuery(`draft:${draftId}`, ({ engine, actor }) => engine.projects.get(actor, draftId), { enabled: Boolean(draftId) });

  if (pricing.error) return <Alert tone="danger">{t('fin.err.UNKNOWN')}</Alert>;
  if (!pricing.data || (draftId && draft.loading && !draft.data)) return <WizardLoading />;
  if (draftId && (!draft.data || draft.data.status !== 'DRAFT')) {
    return (
      <div className="app-page">
        <EmptyState icon="file" title={t('fin.emp.draftGone')} text={t('fin.emp.draftGoneText')} actions={<Button href="/employer/new">{t('fin.emp.startNew')}</Button>} />
      </div>
    );
  }
  return <WizardBody key={draftId || 'new'} pricing={pricing.data} draft={draftId ? draft.data : null} />;
}
