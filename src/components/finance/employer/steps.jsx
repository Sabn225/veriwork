'use client';
import { useLanguage } from '../../../lib/LanguageContext';
import { CATEGORY_IDS, CONFIRMATION_KEYS, IP_MODELS, LEVELS, isoToDay, previewPools } from '../../../lib/finance/ui/draft';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import Icon from '../../ui/Icon';
import TextField from '../../Field';
import { Money, Pct } from '../Money';
import { PayoutExample, RoundCards } from '../PayoutPlan';
import QuoteBreakdown from '../QuoteBreakdown';
import { useFormat } from '../hooks';

const field = (name) => ({ 'data-field': name });
const val = (e) => e.target.value;
const lineCount = (text) => String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Step 1: project information
export function StepInfo({ w }) {
  const { t } = useLanguage();
  const { form, set, err } = w;
  const today = isoToDay(new Date(w.nowMs).toISOString());
  const levelOptions = [{ value: '', label: t('fin.emp.choose') }, ...LEVELS.map((l) => ({ value: l, label: t(`fin.level.${l}`) }))];
  return (
    <div className="form-grid">
      <TextField label={t('fin.emp.f.title')} hint={t('fin.emp.f.titleHint')} value={form.title} onChange={(e) => set('title', val(e))} error={err('title')} required controlProps={{ ...field('title'), maxLength: 120, autoComplete: 'off' }} />
      <div className="form-grid cols-2">
        <TextField as="select" label={t('fin.emp.f.category')} value={form.category} onChange={(e) => set('category', val(e))} error={err('category')} required controlProps={field('category')}
          options={[{ value: '', label: t('fin.emp.choose') }, ...CATEGORY_IDS.map((id) => ({ value: id, label: t(`fin.cat.${id}`) }))]} />
        <TextField as="select" label={t('fin.emp.f.difficulty')} value={form.difficulty} onChange={(e) => set('difficulty', val(e))} error={err('difficulty')} required controlProps={field('difficulty')} options={levelOptions} />
      </div>
      <TextField as="textarea" rows={5} label={t('fin.emp.f.description')} hint={t('fin.emp.f.descriptionHint')} value={form.description} onChange={(e) => set('description', val(e))} error={err('description')} required controlProps={field('description')} />
      <TextField label={t('fin.emp.f.skills')} hint={t('fin.emp.f.skillsHint')} value={form.skills} onChange={(e) => set('skills', val(e))} error={err('skills')} required controlProps={field('skills')} />
      <TextField as="textarea" rows={4} label={t('fin.emp.f.deliverables')} hint={t('fin.emp.f.deliverablesHint')} value={form.deliverables} onChange={(e) => set('deliverables', val(e))} error={err('deliverables')} required controlProps={field('deliverables')} />
      <div className="form-grid cols-2">
        <TextField label={t('fin.emp.f.timeEstimate')} hint={t('fin.emp.f.timeEstimateHint')} value={form.timeEstimate} onChange={(e) => set('timeEstimate', val(e))} error={err('timeEstimate')} required controlProps={field('timeEstimate')} />
        <TextField type="date" label={t('fin.emp.f.deadline')} hint={t('fin.emp.f.deadlineHint')} value={form.deadline} onChange={(e) => set('deadline', val(e))} error={err('deadlineAt')} required controlProps={{ ...field('deadlineAt'), min: today }} />
      </div>
      <TextField label={t('fin.emp.f.tools')} hint={t('fin.emp.f.toolsHint')} optional value={form.tools} onChange={(e) => set('tools', val(e))} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Step 2: participants
export function StepParticipants({ w }) {
  const { t } = useLanguage();
  const { form, set, err, policy } = w;
  const participantChoices = Array.from({ length: policy.payoutPolicy.maxParticipants }, (_, i) => i + 1);
  const levelOptions = [{ value: '', label: t('fin.emp.choose') }, ...LEVELS.map((l) => ({ value: l, label: t(`fin.level.${l}`) }))];
  return (
    <div className="stack-sm">
      <div className="fin-callout" data-tone="info">
        <Icon name="users" />
        <span>{t('fin.emp.participants.how', { max: form.maxParticipants, finalists: form.maxFinalists })}</span>
      </div>
      <div className="form-grid cols-2">
        <TextField as="select" label={t('fin.emp.f.maxParticipants')} hint={t('fin.emp.f.maxParticipantsHint', { max: policy.payoutPolicy.maxParticipants })} value={String(form.maxParticipants)}
          onChange={(e) => set('maxParticipants', Number(val(e)))} error={err('payout.maxParticipants')} controlProps={field('payout.maxParticipants')}
          options={participantChoices.map((n) => ({ value: String(n), label: String(n) }))} />
        <TextField label={t('fin.emp.f.capacity')} hint={t('fin.emp.f.capacityHint')} inputMode="numeric" value={form.applicationCapacity} onChange={(e) => set('applicationCapacity', val(e))} error={err('applicationCapacity')} controlProps={field('applicationCapacity')} />
      </div>
      <div className="form-grid cols-2">
        <TextField as="select" label={t('fin.emp.f.requiredLevel')} hint={t('fin.emp.f.requiredLevelHint')} value={form.requiredLevel} onChange={(e) => set('requiredLevel', val(e))} error={err('eligibility.requiredLevel')} required controlProps={field('eligibility.requiredLevel')} options={levelOptions} />
        <div className="form-field">
          <span className="form-label" id="wiz-beginners-label">{t('fin.emp.f.beginners')}</span>
          <label className="check">
            <input type="checkbox" checked={form.beginnersWelcome} onChange={(e) => set('beginnersWelcome', e.target.checked)} aria-labelledby="wiz-beginners-label" />
            <span>{t('fin.emp.f.beginnersText')}</span>
          </label>
        </div>
      </div>
      <TextField as="textarea" rows={4} label={t('fin.emp.f.criteria')} hint={t('fin.emp.f.criteriaHint')} optional value={form.criteria} onChange={(e) => set('criteria', val(e))} />
      <div className="hint-box"><Icon name="shield-check" /><span>{t('fin.emp.participants.free')}</span></div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Step 3: progressive payout (three visibly different round cards, recalculated as the person types)
function PctMeter({ totalBps, exact }) {
  const { t } = useLanguage();
  const f = useFormat();
  if (totalBps === null) return <p className="fin-meter" data-state="bad"><Icon name="alert" /><span>{t('fin.emp.pct.incomplete')}</span></p>;
  if (exact) return <p className="fin-meter" data-state="ok"><Icon name="check-circle" /><span>{t('fin.emp.pct.exact', { total: f.pct(totalBps) })}</span></p>;
  const diff = totalBps - 10000;
  return (
    <p className="fin-meter" data-state="bad" role="status">
      <Icon name="alert" />
      <span>{diff < 0 ? t('fin.emp.pct.short', { total: f.pct(totalBps), left: f.pct(-diff) }) : t('fin.emp.pct.over', { total: f.pct(totalBps), over: f.pct(diff) })}</span>
    </p>
  );
}

function RoundInputs({ n, w }) {
  const { t } = useLanguage();
  const { form, setPct, setSpec, set, err, policy } = w;
  const spec = form.specs[n - 1];
  const pctError = err(n === 3 ? 'payout.round3' : `payout.round${n}`);
  const finalistChoices = Array.from({ length: Math.min(policy.payoutPolicy.maxFinalists, form.maxParticipants) }, (_, i) => i + 1);
  return (
    <div className="stack-sm">
      <TextField label={t('fin.emp.round.pct')} inputMode="decimal" value={form.pct[n - 1]} onChange={(e) => setPct(n - 1, val(e))} error={pctError} end={<span aria-hidden="true">%</span>} controlProps={n === 3 ? field('payout.round3') : field(`payout.round${n}`)} />
      {n === 1 ? (
        <p className="fin-faint">
          {t('fin.emp.round.maxParticipants', { n: form.maxParticipants })}{' '}
          <button type="button" className="link-btn" onClick={() => w.go(2)}>{t('fin.emp.round.change')}</button>
        </p>
      ) : null}
      {n === 2 ? (
        <TextField as="select" label={t('fin.emp.round.finalists')} value={String(form.maxFinalists)} onChange={(e) => set('maxFinalists', Number(val(e)))} error={err('payout.maxFinalists')} controlProps={field('payout.maxFinalists')}
          options={finalistChoices.map((c) => ({ value: String(c), label: String(c) }))} />
      ) : null}
      {n === 3 ? <p className="fin-faint">{t('fin.emp.round.oneWinner')}</p> : null}
      <TextField as="textarea" rows={4} label={n === 3 ? t('fin.emp.round.accept') : t('fin.emp.round.conditions')} hint={t('fin.emp.round.conditionsHint')} value={spec.requirements}
        onChange={(e) => setSpec(n - 1, 'requirements', val(e))} error={err(`roundSpecs.${n - 1}`)} required controlProps={field(`roundSpecs.${n - 1}`)} />
      <TextField as="textarea" rows={3} label={t('fin.emp.round.deliverables')} hint={t('fin.emp.round.deliverablesHint')} optional value={spec.deliverables} onChange={(e) => setSpec(n - 1, 'deliverables', val(e))} />
    </div>
  );
}

export function StepPayout({ w }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { form, set, err, check, policy, pricing, feeRule } = w;
  const budget = check.draft.talentBudget;
  const roundBps = check.draft.payoutConfig.roundBps;
  const preview = previewPools(budget, roundBps);
  const exampleBudget = Number.isSafeInteger(budget) && budget >= policy.settings.minTalentBudget ? budget : 5_000_000;
  const exampleBps = preview.exact ? roundBps : policy.payoutPolicy.roundBps;
  const rule = feeRule || pricing.feeRule;
  return (
    <div className="stack">
      <div className="stack-sm">
        <TextField label={t('fin.emp.f.budget')} hint={t('fin.emp.f.budgetHint', { min: f.money(policy.settings.minTalentBudget) })} inputMode="numeric" value={form.budget} onChange={(e) => set('budget', val(e))}
          error={err('talentBudget')} required end={<span aria-hidden="true">VND</span>} controlProps={field('talentBudget')} className="fin-budget" />
        <div className="fin-row">
          <Button size="sm" variant="soft" icon="sparkles" onClick={() => w.fillExample()}>{t('fin.emp.useExample')}</Button>
          <span className="fin-faint">{t('fin.emp.useExampleHint')}</span>
        </div>
      </div>
      <RoundCards
        pools={preview.pools}
        roundBps={roundBps}
        maxParticipants={form.maxParticipants}
        maxFinalists={form.maxFinalists}
        extra={(n) => <RoundInputs n={n} w={w} />}
      />
      <PctMeter totalBps={preview.totalBps} exact={preview.exact} />
      <div className="fin-callout"><Icon name="info" /><span>{t('fin.emp.round.rules')}</span></div>
      <PayoutExample talentBudget={exampleBudget} roundBps={exampleBps} feeRule={rule} maxParticipants={form.maxParticipants} maxFinalists={form.maxFinalists} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Step 4: the platform fee, line by line
export function ProviderChoice({ w }) {
  const { t } = useLanguage();
  const providers = w.pricing.providers.filter((p) => p.configured);
  return (
    <fieldset className="fin-fieldset">
      <legend className="form-label">{t('fin.emp.pay.method')}</legend>
      <div className="options fin-methods">
        {providers.map((p) => {
          const known = p.id === 'simulated' || p.id === 'vietqr';
          return (
            <label key={p.id} className="option fin-method">
              <input type="radio" name="wiz-provider" value={p.id} checked={w.providerId === p.id} onChange={() => w.set('providerId', p.id)} />
              <span>
                <strong>{known ? t(`fin.provider.${p.id}.name`) : p.name}</strong>
                <span className="fin-faint fin-block">{known ? t(`fin.provider.${p.id}.text`) : t(`fin.provider.mode.${p.mode}`)}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function StepFee({ w }) {
  const { t } = useLanguage();
  const { quote, quotePending, check } = w;
  const budgetOk = Number.isSafeInteger(check.draft.talentBudget) && check.draft.talentBudget > 0;
  return (
    <div className="stack">
      <ProviderChoice w={w} />
      <div className="stack-sm">
        <h3 id="wiz-breakdown-title" className="panel-title">{t('fin.emp.fee.title')}</h3>
        {quote && budgetOk ? <QuoteBreakdown quote={quote} pending={quotePending} labelledBy="wiz-breakdown-title" /> : <p className="fin-muted">{t('fin.emp.fee.needBudget')}</p>}
      </div>
      <div className="fin-grid-2">
        <div className="fin-callout" data-tone="info">
          <Icon name="shield-check" />
          <div>
            <strong>{t('fin.emp.fee.noWorkerFee')}</strong>
            <p>{t('fin.emp.fee.noWorkerFeeText')}</p>
          </div>
        </div>
        <div className="fin-callout">
          <Icon name="banknote" />
          <div>
            <strong>{t('fin.emp.fee.whereTitle')}</strong>
            <p>{t('fin.emp.fee.whereText')}</p>
          </div>
        </div>
      </div>
      <Alert tone="warning">{t('fin.emp.fee.custody')}</Alert>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------------------
// Step 5: the whole agreement, then the seven confirmations
function AgreementSection({ title, step, w, children }) {
  const { t } = useLanguage();
  return (
    <section className="fin-agree" aria-label={title}>
      <header className="fin-agree-head">
        <h3 className="fin-agree-title">{title}</h3>
        {step ? <Button size="sm" variant="ghost" icon="edit" onClick={() => w.go(step)}>{t('fin.emp.review.edit')}</Button> : null}
      </header>
      {children}
    </section>
  );
}

function Fact({ label, children }) {
  return <div className="fin-kv-row"><dt>{label}</dt><dd>{children}</dd></div>;
}

export function StepReview({ w }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { form, set, err, check, policy, quote, quotePending, confirm, setConfirm } = w;
  const draft = check.draft;
  const preview = previewPools(draft.talentBudget, draft.payoutConfig.roundBps);
  const provider = w.pricing.providers.find((p) => p.id === w.providerId);
  const providerKnown = provider && (provider.id === 'simulated' || provider.id === 'vietqr');
  const deemedAllowed = Boolean(policy.settings.allowDeemedAcceptance);
  const revisionChoices = [0, 1, 2, 3];
  const pctText = draft.payoutConfig.roundBps.map((b) => f.pct(b)).join(' / ');
  const confirmTexts = {
    payoutPercentages: t('fin.emp.confirm.payoutPercentages', { split: pctText, amounts: preview.pools.map((p) => f.money(p)).join(' / '), budget: f.money(draft.talentBudget) }),
    selectionConditions: t('fin.emp.confirm.selectionConditions', { max: draft.payoutConfig.maxParticipants, finalists: draft.payoutConfig.maxFinalists }),
    submissionRequirements: t('fin.emp.confirm.submissionRequirements'),
    ipTerms: t('fin.emp.confirm.ipTerms', { model: t(`fin.ip.${form.ip}.short`) }),
    cancellationPolicy: t('fin.emp.confirm.cancellationPolicy'),
    revisionPolicy: t('fin.emp.confirm.revisionPolicy', { n: draft.terms.maxRevisions, days: policy.settings.cureDays }),
    disputeProcess: t('fin.emp.confirm.disputeProcess', { days: policy.settings.disputeWindowDays }),
  };
  return (
    <div className="stack">
      <section className="fin-agree" aria-labelledby="wiz-terms-title">
        <header className="fin-agree-head"><h3 id="wiz-terms-title" className="fin-agree-title">{t('fin.emp.terms.title')}</h3></header>
        <div className="form-grid">
          <div className="form-grid cols-2">
            <TextField as="select" label={t('fin.emp.terms.ip')} value={form.ip} onChange={(e) => set('ip', val(e))} error={err('terms.ip')} controlProps={field('terms.ip')}
              options={IP_MODELS.map((m) => ({ value: m, label: t(`fin.ip.${m}`) }))} />
            <TextField as="select" label={t('fin.emp.terms.revisions')} hint={t('fin.emp.terms.revisionsHint', { days: policy.settings.cureDays })} value={String(form.maxRevisions)} onChange={(e) => set('maxRevisions', val(e))}
              options={revisionChoices.map((n) => ({ value: String(n), label: String(n) }))} />
          </div>
          <p className="fin-muted">{t(`fin.ip.${form.ip}.text`)}</p>
          <label className="check">
            <input type="checkbox" checked={form.finalistReplacement} onChange={(e) => set('finalistReplacement', e.target.checked)} />
            <span><strong>{t('fin.emp.terms.replace')}</strong><span className="fin-faint fin-block">{t('fin.emp.terms.replaceText')}</span></span>
          </label>
          <label className="check" aria-disabled={!deemedAllowed}>
            <input type="checkbox" checked={deemedAllowed && form.deemedAcceptance} disabled={!deemedAllowed} onChange={(e) => set('deemedAcceptance', e.target.checked)} />
            <span><strong>{t('fin.emp.terms.deemed')}</strong><span className="fin-faint fin-block">{deemedAllowed ? t('fin.emp.terms.deemedOn') : t('fin.emp.terms.deemedOff')}</span></span>
          </label>
        </div>
      </section>

      <div className="stack-sm">
        <h3 className="panel-title">{t('fin.emp.review.agreement')}</h3>
        <AgreementSection title={t('fin.emp.review.project')} step={1} w={w}>
          <dl className="fin-kv">
            <Fact label={t('fin.emp.f.title')}>{draft.title}</Fact>
            <Fact label={t('fin.emp.f.category')}>{draft.category ? t(`fin.cat.${draft.category}`) : '–'}</Fact>
            <Fact label={t('fin.emp.f.difficulty')}>{draft.difficulty ? t(`fin.level.${draft.difficulty}`) : '–'}</Fact>
            <Fact label={t('fin.emp.f.deliverables')}>{draft.deliverables.join(' · ')}</Fact>
            <Fact label={t('fin.emp.f.timeEstimate')}>{draft.timeEstimate}</Fact>
            <Fact label={t('fin.emp.f.deadline')}>{draft.deadlineAt ? f.date(draft.deadlineAt) : '–'}</Fact>
          </dl>
        </AgreementSection>
        <AgreementSection title={t('fin.emp.review.participants')} step={2} w={w}>
          <dl className="fin-kv">
            <Fact label={t('fin.emp.f.maxParticipants')}>{draft.payoutConfig.maxParticipants}</Fact>
            <Fact label={t('fin.emp.round.finalists')}>{draft.payoutConfig.maxFinalists}</Fact>
            <Fact label={t('fin.emp.f.capacity')}>{draft.applicationCapacity ?? '–'}</Fact>
            <Fact label={t('fin.emp.f.requiredLevel')}>{draft.eligibility.requiredLevel ? t(`fin.level.${draft.eligibility.requiredLevel}`) : '–'}</Fact>
            <Fact label={t('fin.emp.f.beginners')}>{draft.eligibility.beginnersWelcome ? t('fin.emp.yes') : t('fin.emp.no')}</Fact>
          </dl>
        </AgreementSection>
        <AgreementSection title={t('fin.emp.review.payout')} step={3} w={w}>
          <RoundCards
            pools={preview.pools}
            roundBps={draft.payoutConfig.roundBps}
            maxParticipants={draft.payoutConfig.maxParticipants}
            maxFinalists={draft.payoutConfig.maxFinalists}
            extra={(n) => (
              <div className="stack-sm">
                <p className="fin-faint">{n === 3 ? t('fin.emp.round.accept') : t('fin.emp.round.conditions')}</p>
                <ul className="fin-list">{lineCount(form.specs[n - 1].requirements).map((line) => <li key={line}>{line}</li>)}</ul>
              </div>
            )}
          />
        </AgreementSection>
        <AgreementSection title={t('fin.emp.review.price')} step={4} w={w}>
          {provider ? <p className="fin-muted">{t('fin.emp.review.payBy', { method: providerKnown ? t(`fin.provider.${provider.id}.name`) : provider.name })}</p> : null}
          {quote ? <QuoteBreakdown quote={quote} pending={quotePending} /> : null}
        </AgreementSection>
      </div>

      <fieldset className="fin-fieldset fin-confirms">
        <legend className="panel-title">{t('fin.emp.confirm.title')}</legend>
        <p className="fin-muted">{t('fin.emp.confirm.lead')}</p>
        <div className="checks">
          {CONFIRMATION_KEYS.map((key) => (
            <label key={key} className="check fin-confirm">
              <input type="checkbox" checked={Boolean(confirm[key])} onChange={(e) => setConfirm(key, e.target.checked)} />
              <span>{confirmTexts[key]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="fin-callout" data-tone="warning">
        <Icon name="info" />
        <span>{t('fin.emp.review.noCharge')}</span>
      </div>
    </div>
  );
}

// The "total you pay" next to the form: the same numbers as step 4, always in view.
export function PriceAside({ w }) {
  const { t } = useLanguage();
  const { quote, quotePending, check } = w;
  const budgetOk = Number.isSafeInteger(check.draft.talentBudget) && check.draft.talentBudget > 0;
  return (
    <aside className="panel fin-aside" aria-labelledby="wiz-aside-title">
      <h2 id="wiz-aside-title" className="panel-title">{t('fin.emp.aside.title')}</h2>
      {quote && budgetOk ? (
        <>
          <dl className="fin-kv fin-kv-compact" aria-busy={quotePending || undefined}>
            <div className="fin-kv-row"><dt>{t('fin.money.talentBudget')}</dt><dd><Money value={quote.talentBudget} /></dd></div>
            <div className="fin-kv-row"><dt>{t('fin.money.platformFee')} (<Pct bps={quote.feeRateBps} />)</dt><dd><Money value={quote.platformFeeAmount} /></dd></div>
            {quote.processingFee + quote.taxAmount > 0 ? (
              <div className="fin-kv-row"><dt>{t('fin.emp.aside.charges')}</dt><dd><Money value={quote.processingFee + quote.taxAmount} /></dd></div>
            ) : null}
            <div className="fin-kv-row fin-kv-total"><dt>{t('fin.money.totalPayable')}</dt><dd><Money value={quote.employerTotalPayable} /></dd></div>
          </dl>
          <p className="fin-faint">{t('fin.emp.aside.live')}</p>
        </>
      ) : <p className="fin-muted">{t('fin.emp.aside.empty')}</p>}
    </aside>
  );
}
