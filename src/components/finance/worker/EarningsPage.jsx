'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useLanguage } from '../../../lib/LanguageContext';
import { BANKS } from '../../../lib/finance/engine/payouts';
import Alert from '../../ui/Alert';
import Badge from '../../ui/Badge';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import Modal from '../../ui/Modal';
import { Skeleton } from '../../ui/Skeleton';
import TextField from '../../Field';
import { PageHeader, Section, StatTile } from '../../app/Common';
import { Money } from '../Money';
import StatusPill from '../StatusPill';
import { useFinanceAction, useFinanceQuery, useFormat } from '../hooks';
import '../employer/employer.css';

const val = (e) => e.target.value;

// One look for every state of one round of one project, as the engine's earnings view names it. Green only for money the payout provider confirmed.
const STATE_LOOK = {
  NOT_REACHED: ['neutral', 'minus'], IN_PROGRESS: ['primary', 'play'], SUBMITTED: ['pending', 'clock'], UNDER_REVIEW: ['pending', 'list-checks'],
  VALID_AWAITING_CALCULATION: ['pending', 'clock'], NOT_SUBMITTED: ['neutral', 'minus'], EARNED_PAYOUT_PENDING: ['pending', 'timer'], PROCESSING: ['pending', 'timer'],
  PAID: ['success', 'check'], FAILED: ['danger', 'alert'], DISPUTED: ['danger', 'flag'], CANCELLED: ['neutral', 'x-circle'],
};

function EarnState({ state }) {
  const { t } = useLanguage();
  const [tone, icon] = STATE_LOOK[state] || ['neutral', null];
  return (
    <Badge tone={tone} icon={icon}>
      {t(`fin.earn.state.${state}`)}
      {state === 'PAID' ? <span className="pill-sim"> · {t('fin.demo.tag')}</span> : null}
    </Badge>
  );
}

// ---------- the Personal Earnings Breakdown: every round, every amount, nothing hidden ----------
function ProjectEarnings({ item }) {
  const { t } = useLanguage();
  return (
    <li className="emp-card">
      <div className="emp-card-head">
        <div>
          <h3 className="emp-card-title"><Link href={`/earnings/projects/${item.projectId}`}>{item.title}</Link></h3>
          <p className="emp-card-meta">{t('fin.earn.noFeeLine')}</p>
        </div>
        <div className="emp-card-badges"><StatusPill kind="participant" status={item.status} /></div>
      </div>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.earn.table.caption', { title: item.title })}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.common.round')}</th>
              <th scope="col" className="num">{t('fin.earn.col.earned')}</th>
              <th scope="col">{t('fin.common.status')}</th>
              <th scope="col">{t('fin.earn.col.reference')}</th>
            </tr>
          </thead>
          <tbody>
            {item.rounds.map((r) => (
              <tr key={r.round}>
                <th scope="row">{t(`fin.round.${r.round}`)}</th>
                <td className="num">{r.state === 'NOT_REACHED' || !r.amount ? <span className="money-none">–</span> : <Money value={r.amount} strong />}</td>
                <td><EarnState state={r.state} /></td>
                <td>{r.bankReference ? <span className="fin-code">{r.bankReference}</span> : <span className="money-none">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="emp-card-grid">
        <div><dt>{t('fin.earn.total.earned')}</dt><dd><Money value={item.earned} strong /></dd></div>
        <div><dt>{t('fin.earn.total.pending')}</dt><dd><Money value={item.pending} /></dd></div>
        <div><dt>{t('fin.earn.total.paid')}</dt><dd><Money value={item.paid} /></dd></div>
        <div><dt>{t('fin.earn.total.feeCharged')}</dt><dd><Money value={item.feeCharged} /></dd></div>
      </dl>
    </li>
  );
}

// ---------- where the money goes ----------
function Destination() {
  const { t } = useLanguage();
  const f = useFormat();
  const { run, busy } = useFinanceAction();
  const { data: dest, loading } = useFinanceQuery('destination', ({ engine, actor }) => engine.payouts.getDestination(actor, actor.id));
  const [form, setForm] = useState({ bankCode: BANKS[0].code, accountNumber: '', accountName: '' });
  const [tried, setTried] = useState(false);
  const set = (key) => (e) => setForm((cur) => ({ ...cur, [key]: val(e) }));
  const numberOk = /^\d{6,20}$/.test(form.accountNumber.replace(/\s+/g, ''));
  const nameOk = form.accountName.trim().length >= 2;
  const save = async () => {
    if (!numberOk || !nameOk) { setTried(true); return; }
    const out = await run(({ engine, actor }) => engine.payouts.setDestination(actor, form), { success: t('fin.earn.dest.saved') });
    if (out.ok) { setForm((cur) => ({ ...cur, accountNumber: '' })); setTried(false); }
  };
  const bankName = (code) => (BANKS.find((b) => b.code === code) || { name: code }).name;
  return (
    <Section id="destination" title={t('fin.earn.dest.title')} lead={t('fin.earn.dest.lead')}>
      {dest ? (
        <div className="fin-row">
          <span><strong>{bankName(dest.bankCode)}</strong> · •••• {dest.last4} · {dest.accountName}</span>
          <StatusPill kind="destination" status={dest.status} />
        </div>
      ) : !loading ? <p className="fin-muted">{t('fin.earn.dest.none')}</p> : null}
      {dest ? <p className="fin-faint">{t('fin.earn.dest.cooling', { date: f.dateTime(dest.eligibleAt) })}</p> : null}
      {dest && !dest.nameMatches ? <Alert tone="warning">{t('fin.earn.dest.nameMismatch')}</Alert> : null}
      <div className="form-grid cols-2">
        <TextField as="select" label={t('fin.earn.dest.bank')} value={form.bankCode} onChange={set('bankCode')} options={BANKS.map((b) => ({ value: b.code, label: b.name }))} />
        <TextField label={t('fin.earn.dest.number')} inputMode="numeric" autoComplete="off" value={form.accountNumber} onChange={set('accountNumber')}
          hint={t('fin.earn.dest.numberHint')} error={tried && !numberOk ? t('fin.earn.dest.numberBad') : undefined} />
        <TextField label={t('fin.earn.dest.name')} autoComplete="off" value={form.accountName} onChange={set('accountName')}
          hint={t('fin.earn.dest.nameHint')} error={tried && !nameOk ? t('fin.earn.dest.nameBad') : undefined} />
      </div>
      <div className="fin-row">
        <Button icon="save" loading={busy} onClick={save}>{t('fin.earn.dest.save')}</Button>
        <span className="fin-faint">{t('fin.earn.dest.demoNote')}</span>
      </div>
    </Section>
  );
}

// ---------- projects open for applications ----------
function ApplyModal({ project, onClose }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { run, busy } = useFinanceAction();
  const [agree, setAgree] = useState(false);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const deal = project.deal;
  const terms = deal.terms;
  const apply = async () => {
    if (!agree) { setTried(true); return; }
    const out = await run(({ engine, actor }) => engine.participation.apply(actor, { projectId: project.id, acceptTerms: true, note }), { success: t('fin.earn.apply.done') });
    if (out.ok) onClose();
  };
  return (
    <Modal open onClose={onClose} title={project.title} description={t('fin.earn.apply.lead')}
      footer={<><Button variant="ghost" onClick={onClose}>{t('fin.common.cancel')}</Button><Button icon="send" loading={busy} onClick={apply}>{t('fin.earn.apply.send')}</Button></>}>
      <div className="fin-stack">
        <ul className="fin-bullets">
          <li>{t('fin.earn.terms.pools', { r1: f.money(deal.pools[0]), r2: f.money(deal.pools[1]), r3: f.money(deal.pools[2]), budget: f.money(deal.talentBudget) })}</li>
          <li>{t('fin.earn.terms.share')}</li>
          <li>{t('fin.earn.terms.limits', { max: deal.maxParticipants, finalists: deal.maxFinalists })}</li>
          <li>{t('fin.earn.terms.revisions', { n: terms.maxRevisions })}</li>
          <li>{t('fin.earn.terms.review', { review: terms.reviewDays, dispute: terms.disputeWindowDays })}</li>
          <li>{t('fin.earn.terms.ip', { ip: t(`fin.ip.${terms.ip}`) })}</li>
          <li>{t('fin.earn.terms.fee')}</li>
          <li>{t('fin.earn.terms.noGuarantee')}</li>
        </ul>
        <TextField as="textarea" rows={3} label={t('fin.earn.apply.note')} optional value={note} onChange={(e) => setNote(val(e))} />
        <label className="check">
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>{t('fin.earn.apply.agree')}</span>
        </label>
        {tried && !agree ? <p className="form-error">{t('fin.earn.apply.agreeNeeded')}</p> : null}
      </div>
    </Modal>
  );
}

function OpenProjects() {
  const { t } = useLanguage();
  const f = useFormat();
  const [applying, setApplying] = useState(null);
  const { data, loading } = useFinanceQuery('open-projects', ({ engine, actor }) => engine.views.openProjects(actor));
  return (
    <Section id="open" title={t('fin.earn.open.title')} lead={t('fin.earn.open.lead')}>
      {!data && loading ? <Skeleton height={120} radius="16px" /> : null}
      {data && !data.length ? <p className="fin-muted">{t('fin.earn.open.none')}</p> : null}
      {data && data.length ? (
        <ul className="emp-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {data.map((p) => (
            <li key={p.id} className="emp-card">
              <div className="emp-card-head">
                <div>
                  <h3 className="emp-card-title">{p.title}</h3>
                  <p className="emp-card-meta">{p.category ? t(`fin.cat.${p.category}`) : '–'} · {t('fin.earn.open.deadline', { date: f.date(p.deadlineAt) })}</p>
                </div>
                {p.mine ? <div className="emp-card-badges"><StatusPill kind="participant" status={p.mine.status} /></div> : null}
              </div>
              <p className="fin-muted">{p.description}</p>
              <dl className="emp-card-grid">
                <div><dt>{t('fin.money.talentBudget')}</dt><dd><Money value={p.deal.talentBudget} strong /></dd></div>
                <div><dt>{t('fin.round.1')}</dt><dd><Money value={p.deal.pools[0]} /></dd></div>
                <div><dt>{t('fin.round.2')}</dt><dd><Money value={p.deal.pools[1]} /></dd></div>
                <div><dt>{t('fin.round.3')}</dt><dd><Money value={p.deal.pools[2]} /></dd></div>
                <div><dt>{t('fin.earn.open.applicants')}</dt><dd>{p.applicants}/{p.applicationCapacity}</dd></div>
                <div><dt>{t('fin.earn.total.feeCharged')}</dt><dd><Money value={p.deal.workerFeeCharged} /></dd></div>
              </dl>
              <div className="fin-row">
                {p.mine ? <Button size="sm" variant="soft" href={`/earnings/projects/${p.id}`} iconEnd="arrow-right">{t('fin.earn.open.view')}</Button>
                  : <Button size="sm" icon="send" onClick={() => setApplying(p)}>{t('fin.earn.open.apply')}</Button>}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {applying ? <ApplyModal project={applying} onClose={() => setApplying(null)} /> : null}
    </Section>
  );
}

// ---------- Digital Experience Cards ----------
function Records() {
  const { t } = useLanguage();
  const f = useFormat();
  const { data } = useFinanceQuery('my-records', ({ engine, actor }) => engine.records.list(actor, {}));
  return (
    <Section id="records" title={t('fin.earn.rec.title')} lead={t('fin.earn.rec.lead')}>
      {data && !data.length ? <p className="fin-muted">{t('fin.earn.rec.none')}</p> : null}
      {data && data.length ? (
        <ul className="sub-list">
          {data.map((r) => (
            <li key={r.id} className="sub-item">
              <div className="sub-head">
                <span className="sub-name">{t(`fin.earn.rec.${r.kind}`, { round: r.round })}</span>
                <StatusPill kind="record" status={r.status} />
              </div>
              <p className="fin-muted">
                {r.payload.category ? `${t(`fin.cat.${r.payload.category}`)} · ` : ''}
                {t('fin.earn.rec.criteria', { met: r.payload.evaluation.criteriaMet, total: r.payload.evaluation.criteriaTotal })}
                {r.kind === 'ROUND_COMPLETION' ? ` · ${r.payload.advancedToNextRound ? t('fin.earn.rec.advanced') : t('fin.earn.rec.notAdvanced')}` : ''}
              </p>
              <p className="fin-faint">{t('fin.earn.rec.id')}: <span className="fin-code">{r.verificationId}</span> · {f.date(r.createdAt)}</p>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="fin-note">{t('fin.earn.rec.note')}</p>
    </Section>
  );
}

export default function EarningsPage() {
  const { t } = useLanguage();
  const f = useFormat();
  const { data, error, loading } = useFinanceQuery('earnings', ({ engine, actor }) => engine.analytics.worker(actor, actor.id));
  const totals = data ? data.totals : { earned: 0, paid: 0, pending: 0 };
  return (
    <div className="app-page">
      <PageHeader eyebrow={t('fin.earn.eyebrow')} title={t('fin.earn.title')} lead={t('fin.earn.lead')} />
      {error ? <Alert tone="danger">{t('fin.err.UNKNOWN')}</Alert> : null}
      <Alert tone="info">{t('fin.earn.rules')}</Alert>

      <section className="stat-grid" aria-label={t('fin.earn.stats')}>
        <StatTile icon="trophy" label={t('fin.earn.total.earned')} value={f.money(totals.earned)} hint={t('fin.earn.total.earnedHint')} />
        <StatTile icon="timer" label={t('fin.earn.total.pending')} value={f.money(totals.pending)} hint={t('fin.earn.total.pendingHint')} />
        <StatTile icon="check-check" label={t('fin.earn.total.paid')} value={f.money(totals.paid)} hint={t('fin.earn.total.paidHint')} />
      </section>

      <Section id="breakdown" title={t('fin.earn.breakdown.title')} lead={t('fin.earn.breakdown.lead')}>
        {!data && loading ? <Skeleton height={200} radius="16px" /> : null}
        {data && !data.items.length ? (
          <EmptyState icon="banknote" title={t('fin.earn.breakdown.empty')} text={t('fin.earn.breakdown.emptyText')} actions={<Button href="#open" variant="outline">{t('fin.earn.open.title')}</Button>} />
        ) : null}
        {data && data.items.length ? (
          <ul className="emp-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {data.items.map((item) => <ProjectEarnings key={item.participantId} item={item} />)}
          </ul>
        ) : null}
      </Section>

      <OpenProjects />
      <Destination />
      <Records />
    </div>
  );
}
