'use client';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useLanguage } from '../../../lib/LanguageContext';
import { simulateTransfer } from '../../../lib/finance/demo/session';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import Icon from '../../ui/Icon';
import Modal from '../../ui/Modal';
import { Skeleton } from '../../ui/Skeleton';
import { useToast } from '../../ui/Toast';
import TextField from '../../Field';
import { PageHeader, Section, StatTile } from '../../app/Common';
import { Money } from '../Money';
import QrCode from '../QrCode';
import QuoteBreakdown from '../QuoteBreakdown';
import StatusPill from '../StatusPill';
import { useFinance } from '../context';
import { useFinanceAction, useFinanceQuery, useFormat } from '../hooks';
import './employer.css';

const val = (e) => e.target.value;
const CANCELLABLE = ['DRAFT', 'PENDING_FUNDING', 'FUNDED', 'OPEN', 'IN_PROGRESS', 'ROUND_1_REVIEW', 'ROUND_2_REVIEW', 'FINAL_DELIVERY'];

function CopyButton({ text, label }) {
  const { t } = useLanguage();
  const toast = useToast();
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast.success(t('fin.emp.copied')); } catch { toast.error(t('fin.emp.copyFailed')); }
  };
  return <Button size="sm" variant="ghost" iconOnly icon="copy" aria-label={label} onClick={copy} />;
}

function PayField({ label, value, code = false, copy = false }) {
  return (
    <div className="pay-field">
      <span className="pay-field-label">{label}</span>
      <span className={`pay-field-value${code ? ' is-code' : ''}`}>{value}{copy ? <CopyButton text={String(value)} label={label} /> : null}</span>
    </div>
  );
}

// ---------- payment: instructions while waiting, a one-line receipt afterwards ----------
function PaymentPanel({ project }) {
  const { t } = useLanguage();
  const f = useFormat();
  const router = useRouter();
  const { run, busy } = useFinanceAction();
  const { data: payment } = useFinanceQuery(`payment:${project.paymentId}`, ({ engine, actor }) => engine.funding.getPayment(actor, project.paymentId), { enabled: Boolean(project.paymentId) });
  if (!payment) return null;
  const ins = payment.instructions;
  const waiting = project.status === 'PENDING_FUNDING' && payment.status === 'PENDING' && ins;

  if (!waiting) {
    return (
      <Section id="payment" title={t('fin.emp.pay.title')}>
        <div className="fin-row">
          <StatusPill kind="payment" status={payment.status} simulated={payment.providerId === 'simulated'} />
          <span className="fin-muted">
            {payment.confirmedAt ? t('fin.emp.pay.confirmedOn', { amount: f.money(payment.confirmedAmount), date: f.dateTime(payment.confirmedAt) }) : t('fin.emp.pay.notPaid')}
          </span>
        </div>
        <p className="fin-faint">{t('fin.emp.pay.reference')}: <span className="fin-code">{payment.reference}</span></p>
      </Section>
    );
  }

  const simulate = () => run(() => simulateTransfer({ reference: payment.reference, amount: payment.amount }), { success: t('fin.emp.pay.simulatedDone') });
  const change = async () => {
    const out = await run(({ engine, actor }) => engine.projects.update(actor, { projectId: project.id, patch: {} }));
    if (out.ok) router.push(`/employer/new?draft=${project.id}`);
  };
  return (
    <Section id="payment" title={t('fin.emp.pay.waitingTitle')} lead={t('fin.emp.pay.waitingLead', { amount: f.money(payment.amount) })} actions={<StatusPill kind="payment" status={payment.status} />}>
      <div className="pay-panel">
        <div className="pay-qr">
          <QrCode text={ins.qrPayload} label={t('fin.emp.pay.qrLabel')} />
          <span className="fin-faint">{t('fin.emp.pay.qrHint')}</span>
        </div>
        <div className="pay-copy">
          <div>
            <PayField label={t('fin.emp.pay.amount')} value={f.money(payment.amount)} copy />
            <PayField label={t('fin.emp.pay.content')} value={ins.content} code copy />
            <PayField label={t('fin.emp.pay.account')} value={ins.accountNumber} code copy />
            <PayField label={t('fin.emp.pay.accountName')} value={ins.accountName} />
            <PayField label={t('fin.emp.pay.bank')} value={ins.bankBin} code />
            <PayField label={t('fin.emp.pay.expires')} value={f.dateTime(payment.expiresAt)} />
          </div>
          {ins.simulated ? (
            <Alert tone="warning">{t('fin.emp.pay.simulatedNote')}</Alert>
          ) : (
            <Alert tone="info">{t('fin.emp.pay.manualNote')}</Alert>
          )}
          <div className="fin-row">
            {ins.simulated ? <Button icon="banknote" loading={busy} onClick={simulate}>{t('fin.emp.pay.simulate')}</Button> : null}
            <Button variant="outline" icon="edit" disabled={busy} onClick={change}>{t('fin.emp.pay.change')}</Button>
          </div>
          <p className="fin-faint">{t('fin.emp.pay.activates')}</p>
        </div>
      </div>
    </Section>
  );
}

// ---------- applications: choose who takes part, then start Round 1 ----------
function ApplicantsPanel({ ws }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { run, busy } = useFinanceAction();
  const people = ws.participants.filter((p) => ['APPLIED', 'ACCEPTED'].includes(p.status));
  const accepted = people.filter((p) => p.status === 'ACCEPTED').length;
  const max = ws.snapshot.maxParticipants;
  const decide = (kind, p) => run(({ engine, actor }) => (kind === 'accept' ? engine.participation.accept(actor, { participantId: p.id }) : engine.participation.decline(actor, { participantId: p.id })));
  const start = () => run(({ engine, actor }) => engine.participation.startRound1(actor, { projectId: ws.project.id }), { success: t('fin.emp.round1Started') });
  return (
    <Section id="applicants" title={t('fin.emp.app.title')} lead={t('fin.emp.app.lead', { accepted, max })}>
      {people.length ? (
        <ul className="sub-list">
          {people.map((p) => (
            <li key={p.id} className="sub-item">
              <div className="sub-head">
                <span className="sub-name">{p.workerName}</span>
                <span className="fin-faint">{p.level ? t(`fin.level.${p.level}`) : ''} · {f.date(p.appliedAt)}</span>
                <StatusPill kind="participant" status={p.status} />
              </div>
              {p.note ? <p className="fin-muted">{p.note}</p> : null}
              {p.status === 'APPLIED' ? (
                <div className="fin-row">
                  <Button size="sm" icon="user-check" disabled={busy || accepted >= max} onClick={() => decide('accept', p)}>{t('fin.emp.app.accept')}</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => decide('decline', p)}>{t('fin.emp.app.decline')}</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : <p className="fin-muted">{t('fin.emp.app.none')}</p>}
      <div className="fin-callout" data-tone="info">
        <Icon name="info" />
        <span>{t('fin.emp.app.startHint')}</span>
      </div>
      <div><Button icon="play" disabled={busy || accepted === 0} loading={busy} onClick={start}>{t('fin.emp.app.start')}</Button></div>
    </Section>
  );
}

// ---------- reviewing one submission against the criteria published before the project started ----------
function EvaluateForm({ rnd, item, onDone }) {
  const { t } = useLanguage();
  const { run, busy } = useFinanceAction();
  const [rows, setRows] = useState(() => Object.fromEntries(rnd.requirements.map((r) => [r.id, { met: null, note: '' }])));
  const [revision, setRevision] = useState(false);
  const [summary, setSummary] = useState('');
  const [tried, setTried] = useState(false);
  const patch = (id, change) => setRows((cur) => ({ ...cur, [id]: { ...cur[id], ...change } }));
  const answered = rnd.requirements.every((r) => rows[r.id].met !== null);
  const noteOk = rnd.requirements.every((r) => rows[r.id].met !== false || rows[r.id].note.trim().length >= 10);
  const anyUnmet = rnd.requirements.some((r) => rows[r.id].met === false);
  const submit = async () => {
    if (!answered || !noteOk) { setTried(true); return; }
    const criteria = rnd.requirements.map((r) => ({ id: r.id, met: rows[r.id].met === true, note: rows[r.id].note }));
    const out = await run(({ engine, actor }) => engine.rounds.evaluate(actor, { submissionId: item.submission.id, criteria, requestRevision: anyUnmet && revision, summary }), { success: t('fin.emp.eval.saved') });
    if (out.ok) onDone();
  };
  return (
    <div className="stack-sm">
      <p className="fin-muted">{t('fin.emp.eval.lead')}</p>
      <ul className="crit-list">
        {rnd.requirements.map((r) => {
          const row = rows[r.id];
          return (
            <li key={r.id} className="crit-item" data-met={row.met === null ? undefined : String(row.met)}>
              <span className="crit-text">{r.text}</span>
              <div className="crit-choice" role="radiogroup" aria-label={r.text}>
                <label className="check"><input type="radio" name={`${item.submission.id}-${r.id}`} checked={row.met === true} onChange={() => patch(r.id, { met: true })} /><span>{t('fin.emp.eval.met')}</span></label>
                <label className="check"><input type="radio" name={`${item.submission.id}-${r.id}`} checked={row.met === false} onChange={() => patch(r.id, { met: false })} /><span>{t('fin.emp.eval.unmet')}</span></label>
              </div>
              {row.met === false ? (
                <TextField as="textarea" rows={2} label={t('fin.emp.eval.reason')} hint={t('fin.emp.eval.reasonHint')} value={row.note} onChange={(e) => patch(r.id, { note: val(e) })}
                  error={tried && row.note.trim().length < 10 ? t('fin.err.OBJECTIVE_REASON_REQUIRED') : undefined} />
              ) : null}
            </li>
          );
        })}
      </ul>
      {anyUnmet ? (
        <label className="check"><input type="checkbox" checked={revision} onChange={(e) => setRevision(e.target.checked)} /><span>{t('fin.emp.eval.revision')}</span></label>
      ) : null}
      <TextField as="textarea" rows={2} label={t('fin.emp.eval.summary')} optional value={summary} onChange={(e) => setSummary(val(e))} />
      {tried && !answered ? <p className="form-error">{t('fin.emp.eval.answerAll')}</p> : null}
      <div className="fin-row">
        <Button icon="check" loading={busy} onClick={submit}>{t('fin.emp.eval.save')}</Button>
        <Button variant="ghost" disabled={busy} onClick={onDone}>{t('fin.common.cancel')}</Button>
      </div>
    </div>
  );
}

function SubmissionItem({ rnd, item }) {
  const { t } = useLanguage();
  const f = useFormat();
  const [reviewing, setReviewing] = useState(false);
  const sub = item.submission;
  const canReview = rnd.status === 'UNDER_REVIEW' && !rnd.decidedAt && sub && sub.status === 'SUBMITTED';
  return (
    <li className="sub-item">
      <div className="sub-head">
        <span className="sub-name">{item.workerName}</span>
        <StatusPill kind="participant" status={item.participantStatus} />
        {sub ? <StatusPill kind="submission" status={sub.status} /> : <span className="fin-faint">{t('fin.emp.sub.none')}</span>}
      </div>
      {sub ? (
        <>
          <p className="fin-faint">{t('fin.emp.sub.version', { n: sub.version, date: f.dateTime(sub.submittedAt) })}</p>
          <ul className="sub-files">
            {sub.files.map((file) => <li key={file.sha256}>{file.name}<span className="fin-hash">SHA-256 {file.sha256.slice(0, 16)}…</span></li>)}
          </ul>
          {sub.notes ? <p className="fin-muted">{sub.notes}</p> : null}
        </>
      ) : null}
      {item.evaluation ? (
        <p className="fin-muted">
          {t('fin.emp.sub.metCount', { met: item.evaluation.criteria.filter((c) => c.met).length, total: item.evaluation.criteria.length })}
          {item.evaluation.summary ? ` · ${item.evaluation.summary}` : ''}
        </p>
      ) : null}
      {canReview ? (
        reviewing ? <EvaluateForm rnd={rnd} item={item} onDone={() => setReviewing(false)} /> : <div><Button size="sm" icon="list-checks" onClick={() => setReviewing(true)}>{t('fin.emp.eval.open')}</Button></div>
      ) : null}
    </li>
  );
}

// ---------- deciding a round ----------
function DecidePanel({ ws, rnd }) {
  const { t } = useLanguage();
  const { run, busy } = useFinanceAction();
  const [picked, setPicked] = useState([]);
  const { now } = useFinance();
  const valid = rnd.items.filter((i) => i.submission && i.submission.status === 'VALID');
  const pending = rnd.items.filter((i) => i.submission && (i.submission.status === 'SUBMITTED' || (i.submission.status === 'REVISION_REQUESTED' && Date.parse(i.submission.revisionDueAt) > now)));
  const maxFinalists = ws.snapshot.maxFinalists;
  const toggle = (id) => setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  if (pending.length) return <p className="fin-callout"><Icon name="info" /><span>{t('fin.emp.decide.pending', { n: pending.length })}</span></p>;

  const finalize = (input) => run(({ engine, actor }) => engine.rounds.finalize(actor, { projectId: ws.project.id, round: rnd.round, ...input }), { success: t('fin.emp.decide.done') });

  if (rnd.round === 3) {
    return (
      <div className="fin-row">
        <Button icon="check-circle" loading={busy} onClick={() => finalize({})}>{valid.length ? t('fin.emp.decide.accept') : t('fin.emp.decide.reject')}</Button>
        <span className="fin-faint">{valid.length ? t('fin.emp.decide.acceptHint') : t('fin.emp.decide.rejectHint')}</span>
      </div>
    );
  }
  if (!valid.length) {
    return (
      <div className="stack-sm">
        <p className="fin-callout" data-tone="warning"><Icon name="alert" /><span>{t('fin.emp.decide.nobody')}</span></p>
        <div><Button variant="outline" loading={busy} onClick={() => finalize({})}>{t('fin.emp.decide.closeRound')}</Button></div>
      </div>
    );
  }
  const single = rnd.round === 2;
  return (
    <div className="stack-sm">
      <p className="fin-muted">{single ? t('fin.emp.decide.pickWinner') : t('fin.emp.decide.pickFinalists', { max: maxFinalists })}</p>
      <ul className="pick-list">
        {valid.map((i) => (
          <li key={i.participantId} className="pick-item">
            <input id={`pick-${rnd.round}-${i.participantId}`} type={single ? 'radio' : 'checkbox'} name={`pick-${rnd.round}`} checked={picked.includes(i.participantId)}
              onChange={() => (single ? setPicked([i.participantId]) : toggle(i.participantId))} />
            <label htmlFor={`pick-${rnd.round}-${i.participantId}`}>{i.workerName}</label>
          </li>
        ))}
      </ul>
      <p className="fin-faint">{t('fin.emp.decide.equalShare')}</p>
      <div>
        <Button icon="arrow-right" loading={busy} disabled={!picked.length || (!single && picked.length > maxFinalists)}
          onClick={() => finalize(single ? { winnerId: picked[0] } : { advance: picked })}>
          {single ? t('fin.emp.decide.selectWinner') : t('fin.emp.decide.advance', { n: picked.length })}
        </Button>
      </div>
    </div>
  );
}

// ---------- a final delivery that did not meet the conditions: refund what was not earned, or replace the finalist if that was agreed before funding ----------
function FailedDeliveryPanel({ ws, rnd }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { now } = useFinance();
  const { run, busy } = useFinanceAction();
  const [pick, setPick] = useState('');
  const waiting = Date.parse(rnd.disputeWindowEndsAt) > now;
  const r2 = ws.rounds.find((r) => r.round === 2);
  const allowReplace = Boolean(ws.snapshot && ws.snapshot.terms && ws.snapshot.terms.finalistReplacement);
  const runnerUps = !allowReplace || !r2 ? [] : r2.items.filter((i) => {
    const p = ws.participants.find((x) => x.id === i.participantId);
    return i.submission && i.submission.status === 'VALID' && p && p.status === 'ELIMINATED' && p.statusReason === 'NOT_SELECTED';
  });
  const resolve = (input) => run(({ engine, actor }) => engine.rounds.resolveFailedDelivery(actor, { projectId: ws.project.id, ...input }), { success: t('fin.emp.failed.done') });
  return (
    <div className="stack-sm">
      <p className="fin-callout" data-tone="warning"><Icon name="alert" /><span>{t('fin.emp.failed.lead', { date: f.dateTime(rnd.disputeWindowEndsAt) })}</span></p>
      {waiting ? <p className="fin-faint">{t('fin.emp.failed.waiting')}</p> : (
        <div className="stack-sm">
          <div><Button variant="outline" icon="undo" loading={busy} onClick={() => resolve({ action: 'REFUND' })}>{t('fin.emp.failed.refund')}</Button></div>
          {runnerUps.length ? (
            <div className="fin-row">
              <TextField as="select" label={t('fin.emp.failed.replaceWith')} value={pick} onChange={(e) => setPick(val(e))}
                options={[{ value: '', label: t('fin.emp.failed.choose') }, ...runnerUps.map((i) => ({ value: i.participantId, label: i.workerName }))]} />
              <Button variant="soft" icon="refresh" disabled={!pick || busy} onClick={() => resolve({ action: 'REPLACE', participantId: pick })}>{t('fin.emp.failed.replace')}</Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

function RoundBlock({ ws, rnd }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { run, busy } = useFinanceAction();
  const close = () => run(({ engine, actor }) => engine.rounds.close(actor, { projectId: ws.project.id, round: rnd.round }));
  return (
    <section className="round-block" data-round={rnd.round} aria-labelledby={`room-round-${rnd.round}`}>
      <div className="round-block-head">
        <h3 id={`room-round-${rnd.round}`} className="round-block-title">{t(`fin.round.${rnd.round}`)} · {t(`fin.round.${rnd.round}.name`)}</h3>
        <StatusPill kind="round" status={rnd.status} />
      </div>
      <div className="round-block-meta">
        <span>{t('fin.emp.round.pool')}: <Money value={rnd.poolAmount} strong /></span>
        {rnd.deadline ? <span>{t('fin.common.deadline')}: {f.date(rnd.deadline)} · {f.remaining(rnd.deadline)}</span> : null}
        {rnd.validCount !== null ? <span>{t('fin.emp.round.valid', { n: rnd.validCount })}</span> : null}
      </div>
      {rnd.items.length ? <ul className="sub-list">{rnd.items.map((item) => <SubmissionItem key={item.participantId} rnd={rnd} item={item} />)}</ul> : null}
      {rnd.status === 'OPEN' ? (
        <div className="fin-row">
          <Button size="sm" variant="outline" icon="lock" loading={busy} onClick={close}>{t('fin.emp.round.close')}</Button>
          <span className="fin-faint">{t('fin.emp.round.closeHint')}</span>
        </div>
      ) : null}
      {rnd.status === 'UNDER_REVIEW' && !rnd.decidedAt ? <DecidePanel ws={ws} rnd={rnd} /> : null}
      {rnd.failedDelivery && rnd.status === 'UNDER_REVIEW' ? <FailedDeliveryPanel ws={ws} rnd={rnd} /> : null}
      {rnd.decidedAt && rnd.validCount === 0 && !rnd.failedDelivery ? <p className="fin-callout" data-tone="warning"><Icon name="alert" /><span>{t('fin.emp.round.noValid')}</span></p> : null}
    </section>
  );
}

// ---------- who is owed what ----------
function PayoutTable({ ws }) {
  const { t } = useLanguage();
  if (!ws.allocations.length) return null;
  return (
    <Section id="payouts" title={t('fin.emp.payouts.title')} lead={t('fin.emp.payouts.lead')}>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.emp.payouts.title')}</caption>
          <thead><tr><th scope="col">{t('fin.common.round')}</th><th scope="col">{t('fin.common.worker')}</th><th scope="col" className="num">{t('fin.common.amount')}</th><th scope="col">{t('fin.common.status')}</th></tr></thead>
          <tbody>
            {ws.allocations.map((a) => (
              <tr key={a.id}>
                <td>{a.round}</td>
                <td>{a.workerName}</td>
                <td className="num"><Money value={a.amount} /></td>
                <td>{a.payout ? <StatusPill kind="payout" status={a.payout.status} simulated /> : <StatusPill kind="allocation" status={a.status} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fin-faint">{t('fin.emp.payouts.note')}</p>
    </Section>
  );
}

// ---------- cancelling ----------
function CancelPanel({ ws }) {
  const { t } = useLanguage();
  const toast = useToast();
  const { run, busy } = useFinanceAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const status = ws.project.status;
  if (!CANCELLABLE.includes(status)) return null;
  const round1Open = ws.rounds.some((r) => r.round === 1 && !r.decidedAt && r.status !== 'NOT_STARTED');
  const kind = ['DRAFT', 'PENDING_FUNDING', 'FUNDED', 'OPEN'].includes(status) ? 'A' : status === 'FINAL_DELIVERY' ? 'D' : round1Open ? 'B' : 'C';
  const submit = async () => {
    if (reason.trim().length < 10) { setTried(true); return; }
    const out = await run(({ engine, actor }) => engine.cancellation.cancel(actor, { projectId: ws.project.id, reason }));
    if (out.ok) {
      const r = out.result;
      toast.info(r.status === 'REVIEW_REQUIRED' ? t('fin.emp.cancel.review', { n: r.pending.length }) : r.status === 'DISPUTE_OPENED' ? t('fin.emp.cancel.dispute') : t('fin.emp.cancel.done', { case: r.caseCode }));
      setOpen(false);
      setReason('');
    }
  };
  return (
    <Section id="cancel" title={t('fin.emp.cancel.title')} lead={t(`fin.emp.cancel.${kind}`)}>
      <div><Button variant="danger-outline" icon="x-circle" onClick={() => setOpen(true)}>{t('fin.emp.cancel.button')}</Button></div>
      <Modal open={open} onClose={() => setOpen(false)} title={t('fin.emp.cancel.title')} description={t(`fin.emp.cancel.${kind}`)}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('fin.common.close')}</Button><Button variant="danger" loading={busy} onClick={submit}>{t('fin.emp.cancel.confirm')}</Button></>}>
        <TextField as="textarea" rows={3} label={t('fin.common.reason')} hint={t('fin.emp.cancel.reasonHint')} value={reason} onChange={(e) => setReason(val(e))} error={tried && reason.trim().length < 10 ? t('fin.emp.cancel.reasonShort') : undefined} required />
      </Modal>
    </Section>
  );
}

export default function ProjectRoom() {
  const { t } = useLanguage();
  const f = useFormat();
  const { run, busy } = useFinanceAction();
  const { id } = useParams();
  const { data: ws, error, loading } = useFinanceQuery(`workspace:${id}`, ({ engine, actor }) => engine.views.workspace(actor, id));

  if (error) {
    return <div className="app-page"><EmptyState icon="lock" title={t('fin.emp.room.notFound')} text={t('fin.emp.room.notFoundText')} actions={<Button href="/employer">{t('fin.emp.backToList')}</Button>} /></div>;
  }
  if (!ws) return <div className="app-page" aria-busy={loading}><Skeleton height={80} radius="16px" /><Skeleton height={260} radius="16px" /></div>;

  const { project, snapshot } = ws;
  const started = ws.rounds.filter((r) => r.status !== 'NOT_STARTED');
  const allocated = ws.allocations.reduce((sum, a) => sum + a.amount, 0);
  const paid = ws.allocations.filter((a) => a.payout && a.payout.status === 'PAID').reduce((sum, a) => sum + a.amount, 0);
  const open = () => run(({ engine, actor }) => engine.participation.open(actor, { projectId: project.id }), { success: t('fin.emp.opened') });

  return (
    <div className="app-page">
      <PageHeader
        eyebrow={project.category ? t(`fin.cat.${project.category}`) : t('fin.emp.eyebrow')}
        title={project.title}
        lead={project.description}
        actions={<Button href="/employer" variant="outline" icon="arrow-left">{t('fin.emp.backToList')}</Button>}
      />
      <div className="fin-row"><StatusPill kind="project" status={project.status} /><span className="fin-faint">{t('fin.emp.room.deadline', { date: f.date(project.deadlineAt) })}</span></div>

      <section className="stat-grid" aria-label={t('fin.emp.list.stats')}>
        <StatTile icon="banknote" label={t('fin.money.talentBudget')} value={f.money(project.talentBudget)} hint={snapshot ? t('fin.emp.room.split', { split: snapshot.roundBps.map((b) => f.pct(b)).join(' / ') }) : undefined} />
        <StatTile icon="dollar" label={t('fin.money.totalPayable')} value={snapshot ? f.money(snapshot.employerTotalPayable) : '–'} hint={snapshot ? t('fin.emp.room.feeIncluded', { fee: f.money(snapshot.platformFeeAmount) }) : t('fin.emp.card.notQuoted')} />
        <StatTile icon="trophy" label={t('fin.emp.room.earned')} value={f.money(allocated)} hint={t('fin.emp.room.earnedHint')} />
        <StatTile icon="check-check" label={t('fin.emp.room.paidOut')} value={f.money(paid)} hint={t('fin.emp.room.paidOutHint')} />
      </section>

      {project.status === 'DRAFT' ? (
        <Section id="draft" title={t('fin.emp.room.draftTitle')} lead={t('fin.emp.room.draftLead')}>
          <div><Button href={`/employer/new?draft=${project.id}`} icon="edit">{t('fin.emp.next.DRAFT.cta')}</Button></div>
        </Section>
      ) : null}
      {project.paymentId ? <PaymentPanel project={project} /> : null}
      {project.status === 'FUNDED' ? (
        <Section id="open" title={t('fin.emp.room.fundedTitle')} lead={t('fin.emp.room.fundedLead')}>
          <div><Button icon="rocket" loading={busy} onClick={open}>{t('fin.emp.next.FUNDED.cta')}</Button></div>
        </Section>
      ) : null}
      {project.status === 'OPEN' ? <ApplicantsPanel ws={ws} /> : null}

      {started.length ? (
        <Section id="rounds" title={t('fin.emp.rounds.title')} lead={t('fin.emp.rounds.lead')}>
          <div className="round-track">{started.map((rnd) => <RoundBlock key={rnd.id} ws={ws} rnd={rnd} />)}</div>
        </Section>
      ) : null}

      <PayoutTable ws={ws} />

      {snapshot ? (
        <Section id="price" title={t('fin.emp.room.priceTitle')} lead={t('fin.emp.room.priceLead')}>
          <QuoteBreakdown quote={snapshot} />
        </Section>
      ) : null}

      {ws.disputes.length ? (
        <Section id="disputes" title={t('fin.emp.disputes.title')}>
          <ul className="sub-list">
            {ws.disputes.map((d) => (
              <li key={d.id} className="sub-item">
                <div className="sub-head">
                  <span className="sub-name">{t(`fin.dispute.type.${d.type}`)} · {t('fin.common.round')} {d.round}</span>
                  <StatusPill kind="dispute" status={d.status} />
                </div>
                <p className="fin-muted">{d.reason}</p>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      <CancelPanel ws={ws} />
    </div>
  );
}
