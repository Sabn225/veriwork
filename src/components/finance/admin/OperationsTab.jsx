'use client';
import { useState } from 'react';
import { TRANSLATIONS } from '../../../lib/dictionary';
import { useLanguage } from '../../../lib/LanguageContext';
import { can } from '../../../lib/finance/rbac';
import Alert from '../../ui/Alert';
import Button from '../../ui/Button';
import Modal from '../../ui/Modal';
import { Skeleton } from '../../ui/Skeleton';
import { useToast } from '../../ui/Toast';
import TextField from '../../Field';
import { Section, StatTile } from '../../app/Common';
import { Money } from '../Money';
import StatusPill from '../StatusPill';
import { useFinance } from '../context';
import { useFinanceAction, useFinanceQuery, useFormat } from '../hooks';
import '../employer/employer.css';

// One small form in a dialog: every sensitive action asks for a reason or a bank reference first, and the engine checks it again.
// fields: [{ name, label, as?, options?, minLength?, digits?, hint? }]
function FormModal({ title, description, fields, submitLabel, busy, onSubmit, onClose }) {
  const { t } = useLanguage();
  const [values, setValues] = useState(() => Object.fromEntries(fields.map((fl) => [fl.name, fl.options ? fl.options[0].value : ''])));
  const [tried, setTried] = useState(false);
  const problem = (fl) => {
    const text = values[fl.name].trim();
    if (fl.minLength && text.length < fl.minLength) return t('fin.adm.form.short', { n: fl.minLength });
    if (fl.digits && !/^\d+$/.test(text)) return t('fin.adm.form.digits');
    return null;
  };
  const submit = () => {
    if (fields.some((fl) => problem(fl))) { setTried(true); return; }
    onSubmit(values);
  };
  return (
    <Modal open onClose={onClose} title={title} description={description}
      footer={<><Button variant="ghost" onClick={onClose}>{t('fin.common.cancel')}</Button><Button loading={busy} onClick={submit}>{submitLabel}</Button></>}>
      <div className="fin-stack">
        {fields.map((fl) => (
          <TextField key={fl.name} as={fl.as} label={fl.label} hint={fl.hint} rows={fl.as === 'textarea' ? 3 : undefined} options={fl.options} value={values[fl.name]}
            onChange={(e) => setValues((cur) => ({ ...cur, [fl.name]: e.target.value }))} error={tried ? problem(fl) || undefined : undefined} required />
        ))}
      </div>
    </Modal>
  );
}

// A list of things somebody has to do something about.
function Queue({ id, title, lead, empty, rows }) {
  return (
    <Section id={id} title={title} lead={lead}>
      {rows.length ? (
        <ul className="sub-list">
          {rows.map((row) => (
            <li key={row.id} className="sub-item">
              <div className="sub-head"><span className="sub-name">{row.title}</span>{row.pill}</div>
              {row.meta ? <p className="fin-faint">{row.meta}</p> : null}
              {row.text ? <p className="fin-muted">{row.text}</p> : null}
              {row.actions ? <div className="fin-row">{row.actions}</div> : null}
            </li>
          ))}
        </ul>
      ) : <p className="fin-muted">{empty}</p>}
    </Section>
  );
}

const KV = ({ rows, total, totalLabel }) => (
  <div className="table-wrap">
    <table className="table">
      <tbody>
        {rows.map(([label, value]) => <tr key={label}><th scope="row">{label}</th><td className="num"><Money value={value} /></td></tr>)}
      </tbody>
      <tfoot><tr><th scope="row">{totalLabel}</th><td className="num"><Money value={total} strong /></td></tr></tfoot>
    </table>
  </div>
);

export default function OperationsTab() {
  const { t } = useLanguage();
  const f = useFormat();
  const toast = useToast();
  const { actor } = useFinance();
  const { run, busy } = useFinanceAction();
  const [dialog, setDialog] = useState(null);
  const { data: ops } = useFinanceQuery('ops', ({ engine, actor: a }) => engine.analytics.operations(a));
  const { data: titles } = useFinanceQuery('project-titles', async ({ engine, actor: a }) => Object.fromEntries((await engine.projects.list(a)).map((p) => [p.id, p.title])));
  const { data: unverified } = useFinanceQuery('destinations-unverified', async ({ engine, actor: a, rt }) => {
    const workers = Object.values(rt.directory).filter((p) => p.role === 'worker');
    const found = await Promise.all(workers.map((w) => engine.payouts.getDestination(a, w.id).catch(() => null)));
    return found.filter((d) => d && d.status === 'UNVERIFIED');
  });
  if (!ops) return <Skeleton height={300} radius="16px" />;

  // a type this screen has no words for yet is shown as the engine names it, never as a missing key
  const label = (prefix, key) => (TRANSLATIONS.en[`${prefix}.${key}`] ? t(`${prefix}.${key}`) : key);
  const titleOf = (projectId) => (titles && titles[projectId]) || projectId;
  const mayApprove = can(actor, 'finance.approve');
  const mayFund = can(actor, 'finance.funding.confirm');
  const mayPay = can(actor, 'finance.payout.release');
  const mayRefund = can(actor, 'finance.refund.execute');
  const mayVerify = can(actor, 'finance.destination.verify');
  const mayDecide = can(actor, 'dispute.resolve');

  // runs one command; a command that needs a second reviewer says so instead of claiming it is done
  const act = async (fn, done) => {
    const out = await run(fn);
    if (out.ok) toast.success(out.result && out.result.status === 'APPROVAL_REQUIRED' ? t('fin.adm.sentForApproval') : done);
    return out;
  };
  const close = () => setDialog(null);
  const submitDialog = async (fn, done) => { const out = await act(fn, done); if (out.ok) close(); };

  const awaitingTotal = ops.awaitingPayment.reduce((s, p) => s + p.amount, 0);
  const releaseGroups = Object.values(ops.payouts.pending.reduce((acc, p) => {
    const key = `${p.projectId}:${p.round}`;
    acc[key] = acc[key] || { key, projectId: p.projectId, round: p.round, count: 0, total: 0 };
    acc[key].count += 1;
    acc[key].total += p.amount;
    return acc;
  }, {}));

  const c = ops.custody;
  const cash = ops.cash;
  return (
    <div className="fin-stack">
      {!mayApprove && !mayPay ? <Alert tone="info">{t('fin.adm.readOnly')}</Alert> : null}

      <section className="stat-grid" aria-label={t('fin.adm.ops.stats')}>
        <StatTile icon="timer" label={t('fin.adm.stat.awaiting')} value={ops.awaitingPayment.length} hint={t('fin.adm.stat.awaitingHint', { amount: f.money(awaitingTotal) })} />
        <StatTile icon="banknote" label={t('fin.adm.stat.payouts')} value={ops.payouts.pending.length} hint={t('fin.adm.stat.payoutsHint', { failed: ops.payouts.failed.length, processing: ops.payouts.processing.length })} />
        <StatTile icon="users" label={t('fin.adm.stat.approvals')} value={ops.approvals.length} hint={t('fin.adm.stat.approvalsHint')} />
        <StatTile icon="flag" label={t('fin.adm.stat.disputed')} value={f.money(ops.disputedAmount)} hint={t('fin.adm.stat.disputedHint', { n: ops.disputes.length })} />
      </section>

      <div className="fin-split">
        <Section id="custody" title={t('fin.adm.custody.title')} lead={t('fin.adm.custody.lead')}>
          <KV totalLabel={t('fin.adm.custody.total')} total={c.custody} rows={[
            [t('fin.adm.custody.workerPools'), c.workerPools], [t('fin.adm.custody.workerPayable'), c.workerPayable], [t('fin.adm.custody.unearnedFees'), c.unearnedFees],
            [t('fin.adm.custody.refundsPayable'), c.refundsPayable], [t('fin.adm.custody.disputeHold'), c.disputeHold], [t('fin.adm.custody.taxPayable'), c.taxPayable],
            [t('fin.adm.custody.earnedNotMoved'), c.earnedRevenueNotYetMoved],
          ]} />
        </Section>
        <Section id="cash" title={t('fin.adm.cash.title')} lead={t('fin.adm.cash.lead')}>
          <KV totalLabel={t('fin.adm.cash.total')} total={cash.total} rows={[
            [t('fin.adm.alloc.operations'), cash.operations], [t('fin.adm.alloc.founder'), cash.founder], [t('fin.adm.alloc.growth'), cash.growth],
            [t('fin.adm.alloc.compliance'), cash.compliance], [t('fin.adm.cash.tax'), cash.tax], [t('fin.adm.cash.unallocated'), cash.unallocated],
          ]} />
        </Section>
      </div>

      <Queue id="approvals" title={t('fin.adm.apr.title')} lead={t('fin.adm.apr.lead')} empty={t('fin.adm.apr.none')}
        rows={ops.approvals.map((a) => ({
          id: a.id, title: label('fin.adm.kind', a.kind), pill: <StatusPill kind="approval" status={a.status} />,
          meta: t('fin.adm.apr.meta', { maker: f.nameOf(a.makerId), date: f.dateTime(a.createdAt), expires: f.dateTime(a.expiresAt) }), text: a.summary,
          actions: !mayApprove ? null : a.makerId === actor.id ? <span className="fin-faint">{t('fin.adm.apr.mine')}</span> : (
            <>
              <Button size="sm" icon="check" disabled={busy} onClick={() => act(({ engine, actor: me }) => engine.approvals.decide(me, { approvalId: a.id, decision: 'APPROVE' }), t('fin.adm.apr.approved'))}>{t('fin.adm.apr.approve')}</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setDialog({ kind: 'reject', item: a })}>{t('fin.adm.apr.reject')}</Button>
            </>
          ),
        }))} />

      <Queue id="funding" title={t('fin.adm.fund.title')} lead={t('fin.adm.fund.lead')} empty={t('fin.adm.fund.none')}
        rows={ops.awaitingPayment.map((p) => ({
          id: p.id, title: `${titleOf(p.projectId)} · ${p.reference}`, pill: <StatusPill kind="payment" status={p.status} simulated={p.providerId === 'simulated'} />,
          meta: t('fin.adm.fund.meta', { amount: f.money(p.amount), expires: f.dateTime(p.expiresAt), provider: p.providerId }),
          text: p.providerId === 'simulated' ? t('fin.adm.fund.simulated') : t('fin.adm.fund.manual'),
          actions: p.providerId !== 'simulated' && mayFund ? <Button size="sm" icon="file" onClick={() => setDialog({ kind: 'funding', item: p })}>{t('fin.adm.fund.match')}</Button> : null,
        }))} />

      <Queue id="payouts" title={t('fin.adm.pay.title')} lead={t('fin.adm.pay.lead')} empty={t('fin.adm.pay.none')}
        rows={[
          ...releaseGroups.map((g) => ({
            id: g.key, title: `${titleOf(g.projectId)} · ${t(`fin.round.${g.round}`)}`, pill: <StatusPill kind="payout" status="PAYOUT_PENDING" />,
            meta: t('fin.adm.pay.group', { n: g.count, amount: f.money(g.total) }),
            actions: mayPay ? <Button size="sm" icon="send" disabled={busy} onClick={() => act(({ engine, actor: me }) => engine.payouts.release(me, { projectId: g.projectId, round: g.round }), t('fin.adm.pay.released'))}>{t('fin.adm.pay.release')}</Button> : null,
          })),
          ...ops.payouts.failed.map((p) => ({
            id: p.id, title: `${f.nameOf(p.workerId)} · ${titleOf(p.projectId)} · ${t(`fin.round.${p.round}`)}`, pill: <StatusPill kind="payout" status="FAILED" />,
            meta: t('fin.adm.pay.failedMeta', { amount: f.money(p.amount), n: p.attempt }), text: p.failureReason || '',
            actions: mayPay ? <Button size="sm" icon="refresh" disabled={busy} onClick={() => act(({ engine, actor: me }) => engine.payouts.retry(me, { payoutId: p.id }), t('fin.adm.pay.retried'))}>{t('fin.adm.pay.retry')}</Button> : null,
          })),
        ]} />

      <Queue id="refunds" title={t('fin.adm.ref.title')} lead={t('fin.adm.ref.lead')} empty={t('fin.adm.ref.none')}
        rows={[...ops.refunds.pending, ...ops.refunds.failed].map((r) => ({
          id: r.id, title: `${titleOf(r.projectId)} · ${t('fin.adm.ref.case', { code: r.caseCode })}`, pill: <StatusPill kind="refund" status={r.status} />,
          meta: t('fin.adm.ref.meta', { amount: f.money(r.amount) }), text: r.reason || '',
          actions: mayRefund ? (
            <Button size="sm" icon={r.status === 'FAILED' ? 'refresh' : 'undo'} disabled={busy}
              onClick={() => act(({ engine, actor: me }) => (r.status === 'FAILED' ? engine.refunds.retry(me, { refundId: r.id }) : engine.refunds.execute(me, { refundId: r.id })), t('fin.adm.ref.done'))}>
              {r.status === 'FAILED' ? t('fin.adm.ref.retry') : t('fin.adm.ref.execute')}
            </Button>
          ) : null,
        }))} />

      <Queue id="exceptions" title={t('fin.adm.exc.title')} lead={t('fin.adm.exc.lead')} empty={t('fin.adm.exc.none')}
        rows={ops.exceptions.map((e) => ({
          id: e.id, title: `${label('fin.adm.exc.type', e.type)}${e.projectId ? ` · ${titleOf(e.projectId)}` : ''}`, pill: <StatusPill kind="exception" status={e.status} />,
          meta: e.expected != null || e.received != null ? t('fin.adm.exc.meta', { expected: f.money(e.expected || 0), received: f.money(e.received || 0) }) : null, text: e.note,
          actions: mayApprove ? <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'exception', item: e })}>{t('fin.adm.exc.resolve')}</Button> : null,
        }))} />

      <Queue id="disputes" title={t('fin.adm.dsp.title')} lead={t('fin.adm.dsp.lead')} empty={t('fin.adm.dsp.none')}
        rows={ops.disputes.map((d) => ({
          id: d.id, title: `${titleOf(d.projectId)} · ${t(`fin.dispute.type.${d.type}`)} · ${t('fin.common.round')} ${d.round}`, pill: <StatusPill kind="dispute" status={d.status} />,
          text: d.reason,
          actions: mayDecide ? <Button size="sm" onClick={() => setDialog({ kind: 'dispute', item: d })}>{t('fin.adm.dsp.decide')}</Button> : <span className="fin-faint">{t('fin.adm.dsp.adminOnly')}</span>,
        }))} />

      <Queue id="destinations" title={t('fin.adm.dst.title')} lead={t('fin.adm.dst.lead')} empty={t('fin.adm.dst.none')}
        rows={(unverified || []).map((d) => ({
          id: d.id, title: `${f.nameOf(d.workerId)} · ${d.bankCode} •••• ${d.last4}`, pill: <StatusPill kind="destination" status={d.status} />,
          meta: t('fin.adm.dst.meta', { name: d.accountName }), text: d.nameMatches ? '' : t('fin.adm.dst.mismatch'),
          actions: mayVerify ? (
            <Button size="sm" icon="check" disabled={busy}
              onClick={() => (d.nameMatches ? act(({ engine, actor: me }) => engine.payouts.verifyDestination(me, { destinationId: d.id }), t('fin.adm.dst.verified')) : setDialog({ kind: 'destination', item: d }))}>
              {t('fin.adm.dst.verify')}
            </Button>
          ) : null,
        }))} />

      <Queue id="flags" title={t('fin.adm.flag.title')} lead={t('fin.adm.flag.lead')} empty={t('fin.adm.flag.none')}
        rows={ops.fraudFlags.map((x) => ({
          id: x.id, title: `${label('fin.adm.flag.type', x.type)} · ${x.severity}`, meta: x.workerId ? f.nameOf(x.workerId) : null, text: x.note,
          actions: mayVerify ? <Button size="sm" variant="outline" disabled={busy} onClick={() => act(({ engine, actor: me }) => engine.payouts.reviewFlag(me, { flagId: x.id }), t('fin.adm.flag.done'))}>{t('fin.adm.flag.review')}</Button> : null,
        }))} />

      {dialog && dialog.kind === 'reject' ? (
        <FormModal title={t('fin.adm.apr.reject')} description={dialog.item.summary} busy={busy} onClose={close} submitLabel={t('fin.adm.apr.reject')}
          fields={[{ name: 'reason', as: 'textarea', label: t('fin.common.reason'), minLength: 5 }]}
          onSubmit={(v) => submitDialog(({ engine, actor: me }) => engine.approvals.decide(me, { approvalId: dialog.item.id, decision: 'REJECT', reason: v.reason }), t('fin.adm.apr.rejected'))} />
      ) : null}
      {dialog && dialog.kind === 'funding' ? (
        <FormModal title={t('fin.adm.fund.match')} description={t('fin.adm.fund.dialog', { reference: dialog.item.reference, amount: f.money(dialog.item.amount) })} busy={busy} onClose={close} submitLabel={t('fin.adm.fund.send')}
          fields={[
            { name: 'bankReference', label: t('fin.adm.fund.bankRef'), hint: t('fin.adm.fund.bankRefHint'), minLength: 4 },
            { name: 'receivedAmount', label: t('fin.adm.fund.received'), hint: t('fin.adm.fund.receivedHint'), digits: true },
          ]}
          onSubmit={(v) => submitDialog(({ engine, actor: me }) => engine.funding.proposeManual(me, { paymentId: dialog.item.id, bankReference: v.bankReference, receivedAmount: Number(v.receivedAmount) }), t('fin.adm.sentForApproval'))} />
      ) : null}
      {dialog && dialog.kind === 'exception' ? (
        <FormModal title={t('fin.adm.exc.resolve')} description={dialog.item.note} busy={busy} onClose={close} submitLabel={t('fin.adm.exc.resolve')}
          fields={[
            { name: 'resolution', as: 'select', label: t('fin.adm.exc.how'), options: ['MATCHED_MANUALLY', 'REFUND_TO_PAYER', 'NO_ACTION_NEEDED'].map((k) => ({ value: k, label: t(`fin.adm.exc.res.${k}`) })) },
            { name: 'note', as: 'textarea', label: t('fin.adm.exc.note'), minLength: 10 },
          ]}
          onSubmit={(v) => submitDialog(({ engine, actor: me }) => engine.exceptions.resolve(me, { exceptionId: dialog.item.id, resolution: v.resolution, note: v.note }), t('fin.adm.exc.done'))} />
      ) : null}
      {dialog && dialog.kind === 'dispute' ? (
        <FormModal title={t('fin.adm.dsp.decide')} description={dialog.item.reason} busy={busy} onClose={close} submitLabel={t('fin.adm.dsp.send')}
          fields={[
            { name: 'decision', as: 'select', label: t('fin.adm.dsp.decision'), options: ['DISMISS', 'PAY_VALID_AND_CLOSE', 'REFUND_UNEARNED'].map((k) => ({ value: k, label: t(`fin.adm.dsp.dec.${k}`) })) },
            { name: 'reason', as: 'textarea', label: t('fin.adm.dsp.reasons'), hint: t('fin.adm.dsp.reasonsHint'), minLength: 20 },
          ]}
          onSubmit={(v) => submitDialog(({ engine, actor: me }) => engine.disputes.resolve(me, { disputeId: dialog.item.id, decision: v.decision, reason: v.reason }), t('fin.adm.dsp.done'))} />
      ) : null}
      {dialog && dialog.kind === 'destination' ? (
        <FormModal title={t('fin.adm.dst.verify')} description={t('fin.adm.dst.mismatch')} busy={busy} onClose={close} submitLabel={t('fin.adm.dst.verify')}
          fields={[{ name: 'overrideReason', as: 'textarea', label: t('fin.adm.dst.why'), minLength: 10 }]}
          onSubmit={(v) => submitDialog(({ engine, actor: me }) => engine.payouts.verifyDestination(me, { destinationId: dialog.item.id, overrideReason: v.overrideReason }), t('fin.adm.dst.verified'))} />
      ) : null}
    </div>
  );
}
