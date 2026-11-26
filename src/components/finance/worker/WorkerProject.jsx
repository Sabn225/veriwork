'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { useLanguage } from '../../../lib/LanguageContext';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import Icon from '../../ui/Icon';
import Modal from '../../ui/Modal';
import { Skeleton } from '../../ui/Skeleton';
import TextField from '../../Field';
import { PageHeader, Section } from '../../app/Common';
import { Money } from '../Money';
import { RoundCards } from '../PayoutPlan';
import StatusPill from '../StatusPill';
import { useFinance } from '../context';
import { useFinanceAction, useFinanceQuery, useFormat } from '../hooks';
import '../employer/employer.css';

const val = (e) => e.target.value;

// The SHA-256 fingerprint of a file, computed in the browser. The demo records the name, the size and this fingerprint, not the file itself.
async function fingerprint(file) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error('NO_SUBTLE_CRYPTO');
  const digest = await subtle.digest('SHA-256', await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function SubmitForm({ projectId, round, revision }) {
  const { t } = useLanguage();
  const { run, busy } = useFinanceAction();
  const [files, setFiles] = useState([]);
  const [notes, setNotes] = useState('');
  const [hashing, setHashing] = useState(false);
  const [problem, setProblem] = useState('');
  const pick = async (event) => {
    const list = Array.from(event.target.files || []);
    setProblem('');
    setHashing(true);
    try {
      const out = [];
      for (const file of list) out.push({ name: file.name, size: file.size, sha256: await fingerprint(file) });
      setFiles(out);
    } catch {
      setFiles([]);
      setProblem(t('fin.earn.submit.hashFail'));
    } finally {
      setHashing(false);
    }
  };
  const send = async () => {
    const out = await run(({ engine, actor }) => engine.rounds.submit(actor, { projectId, round, files, notes }), { success: t('fin.earn.submit.done') });
    if (out.ok) { setFiles([]); setNotes(''); }
  };
  const inputId = `submit-files-${round}`;
  return (
    <div className="fin-stack">
      <p className="fin-subhead">{revision ? t('fin.earn.submit.revisionTitle') : t('fin.earn.submit.title')}</p>
      <div className="form-field">
        <label className="form-label" htmlFor={inputId}>{t('fin.earn.submit.files')}</label>
        <input id={inputId} className="control" type="file" multiple onChange={pick} />
        <p className="form-hint">{t('fin.earn.submit.demoNote')}</p>
      </div>
      {files.length ? (
        <ul className="sub-files">
          {files.map((file) => <li key={file.sha256 + file.name}>{file.name}<span className="fin-hash">SHA-256 {file.sha256.slice(0, 16)}…</span></li>)}
        </ul>
      ) : null}
      {problem ? <p className="form-error">{problem}</p> : null}
      <TextField as="textarea" rows={2} label={t('fin.earn.submit.notes')} optional value={notes} onChange={(e) => setNotes(val(e))} />
      <div><Button icon="send" loading={busy || hashing} disabled={!files.length} onClick={send}>{revision ? t('fin.earn.submit.sendRevision') : t('fin.earn.submit.send')}</Button></div>
    </div>
  );
}

// What the employer decided about the work, against the conditions that were published before the project started.
function Feedback({ evaluation }) {
  const { t } = useLanguage();
  return (
    <div>
      <p className="fin-subhead">{t('fin.earn.feedback')}</p>
      <ul className="crit-list">
        {evaluation.criteria.map((c) => (
          <li key={c.id} className="crit-item" data-met={String(c.met)}>
            <span className="crit-text">{c.text}</span>
            <span className="crit-choice">{c.met ? t('fin.emp.eval.met') : t('fin.emp.eval.unmet')}</span>
            {c.note ? <p className="fin-muted">{c.note}</p> : null}
          </li>
        ))}
      </ul>
      {evaluation.summary ? <p className="fin-muted">{evaluation.summary}</p> : null}
    </div>
  );
}

function RoundDetail({ rd, me, projectId }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { now } = useFinance();
  if (!rd) return null;
  const sub = rd.submission;
  const openWindow = rd.status === 'OPEN' && rd.deadline && Date.parse(rd.deadline) > now && (!sub || ['SUBMITTED', 'REVISION_REQUESTED'].includes(sub.status));
  const cureWindow = rd.status === 'UNDER_REVIEW' && sub && sub.status === 'REVISION_REQUESTED' && Date.parse(sub.revisionDueAt) > now;
  const canSubmit = Boolean(me) && rd.reached && (openWindow || cureWindow);
  return (
    <div className="fin-stack">
      <div className="fin-row"><StatusPill kind="round" status={rd.status} />{rd.deadline ? <span className="fin-faint">{t('fin.common.deadline')}: {f.date(rd.deadline)} · {f.remaining(rd.deadline)}</span> : null}</div>
      {rd.requirements.length ? (
        <div>
          <p className="fin-subhead">{t('fin.earn.conditions')}</p>
          <ul className="fin-bullets">{rd.requirements.map((r) => <li key={r.id}>{r.text}</li>)}</ul>
        </div>
      ) : null}
      {me && !rd.reached ? <p className="fin-faint">{t('fin.earn.notInRound')}</p> : null}
      {sub ? (
        <div className="fin-row">
          <StatusPill kind="submission" status={sub.status} />
          <span className="fin-faint">{t('fin.emp.sub.version', { n: sub.version, date: f.dateTime(sub.submittedAt) })}</span>
        </div>
      ) : null}
      {sub && sub.status === 'REVISION_REQUESTED' ? <p className="fin-callout" data-tone="warning"><Icon name="alert" /><span>{t('fin.earn.revisionAsked', { date: f.dateTime(sub.revisionDueAt) })}</span></p> : null}
      {rd.evaluation ? <Feedback evaluation={rd.evaluation} /> : null}
      {rd.allocation ? <p className="fin-row"><span>{t('fin.earn.youEarned')}:</span> <Money value={rd.allocation.amount} strong /></p> : null}
      {canSubmit ? <SubmitForm projectId={projectId} round={rd.round} revision={Boolean(cureWindow)} /> : null}
    </div>
  );
}

// ---------- the Personal Earnings Breakdown of this project ----------
function Breakdown({ rounds }) {
  const { t } = useLanguage();
  const f = useFormat();
  const rows = rounds.filter((r) => r.allocation);
  if (!rows.length) return <p className="fin-muted">{t('fin.earn.project.noEarnings')}</p>;
  const earned = rows.reduce((sum, r) => sum + r.allocation.amount, 0);
  const paid = rows.filter((r) => r.payout && r.payout.status === 'PAID').reduce((sum, r) => sum + r.allocation.amount, 0);
  return (
    <div className="fin-stack">
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.earn.breakdown.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.common.round')}</th>
              <th scope="col" className="num">{t('fin.earn.col.earned')}</th>
              <th scope="col">{t('fin.common.status')}</th>
              <th scope="col">{t('fin.earn.col.reference')}</th>
              <th scope="col">{t('fin.earn.col.date')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.round}>
                <th scope="row">{t(`fin.round.${r.round}`)}</th>
                <td className="num"><Money value={r.allocation.amount} strong /></td>
                <td>{r.payout ? <StatusPill kind="payout" status={r.payout.status} simulated /> : <StatusPill kind="allocation" status={r.allocation.status} />}</td>
                <td>{r.payout && r.payout.bankReference ? <span className="fin-code">{r.payout.bankReference}</span> : <span className="money-none">–</span>}</td>
                <td>{r.payout && r.payout.paidAt ? f.dateTime(r.payout.paidAt) : <span className="money-none">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="emp-card-grid">
        <div><dt>{t('fin.earn.total.earned')}</dt><dd><Money value={earned} strong /></dd></div>
        <div><dt>{t('fin.earn.total.pending')}</dt><dd><Money value={earned - paid} /></dd></div>
        <div><dt>{t('fin.earn.total.paid')}</dt><dd><Money value={paid} /></dd></div>
        <div><dt>{t('fin.earn.total.feeCharged')}</dt><dd><Money value={0} /></dd></div>
      </dl>
      {rows.some((r) => r.payout && r.payout.status === 'FAILED') ? <Alert tone="warning">{t('fin.earn.failedNote')}</Alert> : null}
    </div>
  );
}

// ---------- disputes ----------
const DISPUTE_TYPES = ['REJECTED_SUBMISSION', 'NO_REVIEW', 'FINAL_DELIVERY', 'OTHER'];

function DisputePanel({ data, projectId }) {
  const { t } = useLanguage();
  const { run, busy } = useFinanceAction();
  const [open, setOpen] = useState(false);
  const reached = data.rounds.filter((r) => r.reached);
  const [round, setRound] = useState(String(reached.length ? reached[reached.length - 1].round : 1));
  const [type, setType] = useState('REJECTED_SUBMISSION');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 20) { setTried(true); return; }
    const out = await run(({ engine, actor }) => engine.disputes.open(actor, { projectId, round: Number(round), type, reason }), { success: t('fin.earn.dispute.done') });
    if (out.ok) { setOpen(false); setReason(''); setTried(false); }
  };
  return (
    <Section id="disputes" title={t('fin.earn.dispute.title')} lead={t('fin.earn.dispute.lead')}>
      {data.dispute.length ? (
        <ul className="sub-list">
          {data.dispute.map((d) => (
            <li key={d.id} className="sub-item">
              <div className="sub-head">
                <span className="sub-name">{t(`fin.dispute.type.${d.type}`)} · {t('fin.common.round')} {d.round}</span>
                <StatusPill kind="dispute" status={d.status} />
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="fin-muted">{t('fin.earn.dispute.none')}</p>}
      {data.me ? <div><Button variant="outline" icon="flag" onClick={() => setOpen(true)}>{t('fin.earn.dispute.open')}</Button></div> : null}
      <Modal open={open} onClose={() => setOpen(false)} title={t('fin.earn.dispute.open')} description={t('fin.earn.dispute.modalLead')}
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>{t('fin.common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('fin.earn.dispute.send')}</Button></>}>
        <div className="fin-stack">
          <TextField as="select" label={t('fin.common.round')} value={round} onChange={(e) => setRound(val(e))}
            options={[1, 2, 3].map((n) => ({ value: String(n), label: t(`fin.round.${n}`) }))} />
          <TextField as="select" label={t('fin.earn.dispute.type')} value={type} onChange={(e) => setType(val(e))}
            options={DISPUTE_TYPES.map((k) => ({ value: k, label: t(`fin.dispute.type.${k}`) }))} />
          <TextField as="textarea" rows={4} label={t('fin.common.reason')} hint={t('fin.earn.dispute.reasonHint')} value={reason} onChange={(e) => setReason(val(e))}
            error={tried && reason.trim().length < 20 ? t('fin.earn.dispute.reasonShort') : undefined} required />
        </div>
      </Modal>
    </Section>
  );
}

export default function WorkerProject() {
  const { t } = useLanguage();
  const f = useFormat();
  const { id } = useParams();
  const { data, error, loading } = useFinanceQuery(`worker-project:${id}`, ({ engine, actor }) => engine.views.workerProject(actor, id));

  if (error) {
    return <div className="app-page"><EmptyState icon="lock" title={t('fin.earn.project.notFound')} text={t('fin.earn.project.notFoundText')} actions={<Button href="/earnings">{t('fin.earn.project.back')}</Button>} /></div>;
  }
  if (!data) return <div className="app-page" aria-busy={loading}><Skeleton height={80} radius="16px" /><Skeleton height={260} radius="16px" /></div>;

  const { project, me } = data;
  const byRound = (n) => data.rounds.find((r) => r.round === n);
  const deal = project.deal;
  return (
    <div className="app-page">
      <PageHeader
        eyebrow={project.category ? t(`fin.cat.${project.category}`) : t('fin.earn.eyebrow')}
        title={project.title}
        lead={project.description}
        actions={<Button href="/earnings" variant="outline" icon="arrow-left">{t('fin.earn.project.back')}</Button>}
      />
      <div className="fin-row">
        {me ? <StatusPill kind="participant" status={me.status} /> : <span className="fin-faint">{t('fin.earn.project.notApplied')}</span>}
        <span className="fin-faint">{t('fin.emp.room.deadline', { date: f.date(project.deadlineAt) })}</span>
      </div>
      <Alert tone="info">{t('fin.earn.rules')}</Alert>

      {deal ? (
        <Section id="journey" title={t('fin.earn.project.journey')} lead={t('fin.earn.project.journeyLead')}>
          <RoundCards pools={deal.pools} roundBps={deal.roundBps} maxParticipants={deal.maxParticipants} maxFinalists={deal.maxFinalists}
            extra={(n) => <RoundDetail rd={byRound(n)} me={me} projectId={id} />} />
        </Section>
      ) : null}

      <Section id="breakdown" title={t('fin.earn.breakdown.title')} lead={t('fin.earn.project.breakdownLead')}>
        <Breakdown rounds={data.rounds} />
      </Section>

      <DisputePanel data={data} projectId={id} />
    </div>
  );
}
