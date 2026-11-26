'use client';
import { useState } from 'react';
import { useLanguage } from '../../../lib/LanguageContext';
import { can } from '../../../lib/finance/rbac';
import { parseWholeAmount } from '../../../lib/finance/money';
import Alert from '../../ui/Alert';
import Badge from '../../ui/Badge';
import Button from '../../ui/Button';
import Modal from '../../ui/Modal';
import { Skeleton } from '../../ui/Skeleton';
import { useToast } from '../../ui/Toast';
import TextField from '../../Field';
import { PageHeader, Section, StatTile } from '../../app/Common';
import { Money } from '../Money';
import { useFinance } from '../context';
import { errorMessage, useFinanceAction, useFinanceQuery, useFormat } from '../hooks';
import RevenueChart from './RevenueChart';
import '../employer/employer.css';
import { localeOf } from '../../../lib/languages';

const PERIODS = ['week', 'month', 'quarter', 'year'];

// What the founder looks at: the platform's own earnings, the company's own cash, and (kept apart on purpose) the money that is only held for projects.
// Every figure comes from the engine's ledger. The screen adds nothing up by itself, and nothing here can move money without a second reviewer.

function PeriodSwitch({ value, onChange }) {
  const { t } = useLanguage();
  return (
    <div className="segmented" role="group" aria-label={t('fin.fnd.period.label')}>
      {PERIODS.map((p) => (
        <button key={p} type="button" className="segmented-btn" aria-pressed={value === p} onClick={() => onChange(p)}>{t(`fin.fnd.period.${p}`)}</button>
      ))}
    </div>
  );
}

function Headline({ headline: h }) {
  const { t } = useLanguage();
  const f = useFormat();
  return (
    <div className="stat-grid">
      <StatTile icon="banknote" label={t('fin.fnd.stat.fees')} value={f.money(h.collectedPlatformFees)} hint={t('fin.fnd.stat.feesHint')} />
      <StatTile icon="chart" label={t('fin.fnd.stat.net')} value={f.money(h.netPlatformRevenue)} hint={t('fin.fnd.stat.netHint')} />
      <StatTile icon="building" label={t('fin.fnd.stat.cash')} value={f.money(h.availableCompanyCash)} hint={t('fin.fnd.stat.cashHint')} />
      <StatTile icon="lock" label={t('fin.fnd.stat.held')} value={f.money(h.fundsCommittedToProjects)} hint={t('fin.fnd.stat.heldHint')} />
      <StatTile icon="hourglass" label={t('fin.fnd.stat.awaiting')} value={f.money(h.awaitingPayment.amount)} hint={t('fin.fnd.stat.awaitingHint', { n: h.awaitingPayment.count })} />
      <StatTile icon="layers" label={t('fin.fnd.stat.volume')} value={f.money(h.totalProjectVolume)} hint={t('fin.fnd.stat.volumeHint')} />
    </div>
  );
}

// Money the platform is holding for somebody else. It is never company cash, whatever the bank balance looks like.
const HELD_KEYS = ['workerPools', 'workerPayable', 'disputeHold', 'unearnedFees', 'refundsPayable', 'taxPayable', 'earnedRevenueNotYetMoved'];

function Held({ custody }) {
  const { t } = useLanguage();
  const matches = custody.custody === custody.accountedFor;
  return (
    <Section id="held" title={t('fin.fnd.held.title')} lead={t('fin.fnd.held.lead')}>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.fnd.held.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.fnd.held.item')}</th>
              <th scope="col">{t('fin.fnd.held.owner')}</th>
              <th scope="col" className="num">{t('fin.common.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {HELD_KEYS.map((k) => (
              <tr key={k}>
                <th scope="row">{t(`fin.fnd.held.${k}`)}</th>
                <td className="fin-muted">{t(`fin.fnd.held.${k}Owner`)}</td>
                <td className="num"><Money value={custody[k]} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>{t('fin.fnd.held.total')}</th>
              <td className="num"><Money value={custody.custody} strong /></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <div className="fin-row">
        {matches
          ? <Badge tone="neutral" icon="check">{t('fin.fnd.held.matches')}</Badge>
          : <Badge tone="warning" icon="alert">{t('fin.fnd.held.differs')}</Badge>}
      </div>
    </Section>
  );
}

const CASH_KEYS = ['operations', 'founder', 'growth', 'compliance', 'tax', 'unallocated'];

function Cash({ cash }) {
  const { t } = useLanguage();
  return (
    <Section id="cash" title={t('fin.fnd.cash.title')} lead={t('fin.fnd.cash.lead')}>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.fnd.cash.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.fnd.cash.budget')}</th>
              <th scope="col">{t('fin.fnd.cash.use')}</th>
              <th scope="col" className="num">{t('fin.common.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {CASH_KEYS.map((k) => (
              <tr key={k}>
                <th scope="row">{t(`fin.fnd.cash.${k}`)}</th>
                <td className="fin-muted">{t(`fin.fnd.cash.${k}Use`)}</td>
                <td className="num"><Money value={cash[k]} /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={2}>{t('fin.fnd.cash.total')}</th>
              <td className="num"><Money value={cash.total} strong /></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </Section>
  );
}

// One request for a payment out of the founder budget. The engine always sends it to a second reviewer; nothing is paid from here.
function PayModal({ available, onClose }) {
  const { t } = useLanguage();
  const f = useFormat();
  const toast = useToast();
  const { run, busy } = useFinanceAction();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const parsed = parseWholeAmount(amount);
  const amountError = parsed === null || parsed <= 0 ? t('fin.fnd.pay.amountInvalid') : parsed > available ? t('fin.fnd.pay.tooMuch', { available: f.money(available) }) : null;
  const noteError = note.trim().length < 5 ? t('fin.fnd.pay.noteShort') : null;
  const submit = async () => {
    if (amountError || noteError) { setTried(true); return; }
    const out = await run(({ engine, actor }) => engine.revenue.proposeFounderPayment(actor, { amount: parsed, note: note.trim() }));
    if (out.ok) { toast.success(t('fin.fnd.pay.sent')); onClose(); }
  };
  return (
    <Modal open onClose={onClose} title={t('fin.fnd.pay.title')} description={t('fin.fnd.pay.desc', { available: f.money(available) })}
      footer={<><Button variant="ghost" onClick={onClose}>{t('fin.common.cancel')}</Button><Button loading={busy} onClick={submit}>{t('fin.fnd.pay.send')}</Button></>}>
      <div className="fin-stack">
        <TextField label={t('fin.fnd.pay.amount')} name="amount" value={amount} onChange={(e) => setAmount(e.target.value)} hint={t('fin.fnd.pay.amountHint')}
          error={tried ? amountError || undefined : undefined} controlProps={{ inputMode: 'numeric', autoComplete: 'off' }} required />
        <TextField as="textarea" rows={3} label={t('fin.fnd.pay.note')} name="note" value={note} onChange={(e) => setNote(e.target.value)} hint={t('fin.fnd.pay.noteHint')}
          error={tried ? noteError || undefined : undefined} required />
        <p className="fin-note">{t('fin.fnd.pay.rule')}</p>
      </div>
    </Modal>
  );
}

function FounderReserve({ founder, canPropose, pending, onRequest }) {
  const { t } = useLanguage();
  const f = useFormat();
  const history = founder.history.slice().reverse().slice(0, 8);
  const rows = [
    ['fin.fnd.fr.accrued', founder.accruedTotal],
    ['fin.fnd.fr.paid', founder.paidTotal],
    ['fin.fnd.fr.accruedMonth', founder.accruedThisMonth],
    ['fin.fnd.fr.paidMonth', founder.paidThisMonth],
  ];
  if (founder.monthlyTarget > 0) rows.push(['fin.fnd.fr.target', founder.monthlyTarget]);
  return (
    <Section id="founder" title={t('fin.fnd.fr.title')} lead={t('fin.fnd.fr.lead')}
      actions={canPropose ? <Button icon="send" onClick={onRequest}>{t('fin.fnd.fr.request')}</Button> : null}>
      <div className="fin-stack">
        <div className="table-wrap">
          <table className="table">
            <caption className="fin-sr">{t('fin.fnd.fr.title')}</caption>
            <tbody>
              {rows.map(([key, value]) => <tr key={key}><th scope="row">{t(key)}</th><td className="num"><Money value={value} /></td></tr>)}
            </tbody>
            <tfoot>
              <tr><th scope="row">{t('fin.fnd.fr.available')}</th><td className="num"><Money value={founder.available} strong /></td></tr>
            </tfoot>
          </table>
        </div>
        <p className="fin-note">{t('fin.fnd.fr.rule')}</p>
        {canPropose ? null : <p className="fin-muted">{t('fin.fnd.fr.readOnly')}</p>}

        {pending && pending.length ? (
          <div>
            <p className="fin-subhead">{t('fin.fnd.fr.pending')}</p>
            <ul className="sub-list">
              {pending.map((a) => (
                <li key={a.id} className="sub-item">
                  <div className="sub-head"><span className="sub-name"><Money value={a.amount} strong /></span><Badge tone="pending" icon="timer">{t('fin.fnd.fr.waiting')}</Badge></div>
                  <p className="fin-faint">{t('fin.fnd.fr.pendingMeta', { who: f.nameOf(a.makerId), date: f.date(a.createdAt), expires: f.date(a.expiresAt) })}</p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div>
          <p className="fin-subhead">{t('fin.fnd.fr.history')}</p>
          {history.length ? (
            <div className="table-wrap">
              <table className="table">
                <caption className="fin-sr">{t('fin.fnd.fr.history')}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t('fin.common.date')}</th>
                    <th scope="col">{t('fin.fnd.fr.type')}</th>
                    <th scope="col">{t('fin.fnd.fr.note')}</th>
                    <th scope="col" className="num">{t('fin.common.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((r) => (
                    <tr key={r.seq}>
                      <td>{f.date(r.at)}</td>
                      <td>{t(`fin.fnd.fr.${r.type}`)}</td>
                      <td className="fin-muted">{r.note || '–'}</td>
                      <td className="num"><Money value={r.amount} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="fin-muted">{t('fin.fnd.fr.noHistory')}</p>}
        </div>
      </div>
    </Section>
  );
}

// [key, kind]: how a number is written. A rate that cannot be worked out yet (nothing to divide by) is shown as "no data", never as 0%.
const KPI_GROUPS = [
  ['marketplace', [['projectsPosted', 'count'], ['projectsFunded', 'count'], ['completionRateBps', 'bps'], ['averageProjectBudget', 'money'], ['averageParticipants', 'ratio'], ['firstTimeWorkersEarning', 'count'], ['repeatEmployerRateBps', 'bps']]],
  ['financial', [['gmvTalentBudget', 'money'], ['grossPlatformFeeRevenue', 'money'], ['netPlatformRevenue', 'money'], ['totalWorkerPayouts', 'money'], ['paymentProcessingCost', 'money'], ['refunds', 'money'], ['operatingExpenses', 'money'], ['founderAccrued', 'money'], ['founderPaid', 'money'], ['cashBalance', 'money'], ['operatingProfitLoss', 'money'], ['disputes', 'disputes']]],
  ['product', [['round1CompletionRateBps', 'bps'], ['round1To2ProgressionBps', 'bps'], ['round2To3ConversionBps', 'bps'], ['averagePayoutPerWorker', 'money'], ['successfulFinalDeliveryBps', 'bps'], ['averageReviewDays', 'ratio']]],
];

function KpiValue({ kind, value }) {
  const { t } = useLanguage();
  const f = useFormat();
  if (value === null || value === undefined) return <span className="fin-faint">{t('fin.fnd.kpi.noData')}</span>;
  if (kind === 'money') return <Money value={value} />;
  if (kind === 'bps') return f.pct(value);
  if (kind === 'disputes') return t('fin.fnd.kpi.disputesValue', { open: value.open, total: value.total });
  if (kind === 'ratio') {
    const tenths = Math.round((value.numerator * 10) / value.denominator);                 // counts and days, not money: one decimal is enough
    return new Intl.NumberFormat(localeOf(f.language), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(tenths / 10);
  }
  return String(value);
}

function Kpis({ kpis }) {
  const { t } = useLanguage();
  return (
    <Section id="kpis" title={t('fin.fnd.kpi.title')} lead={t('fin.fnd.kpi.lead')}>
      <div className="fin-split">
        {KPI_GROUPS.map(([group, rows]) => (
          <div key={group}>
            <p className="fin-subhead">{t(`fin.fnd.kpi.${group}`)}</p>
            <div className="table-wrap">
              <table className="table">
                <caption className="fin-sr">{t(`fin.fnd.kpi.${group}`)}</caption>
                <tbody>
                  {rows.map(([key, kind]) => (
                    <tr key={key}>
                      <th scope="row">{t(`fin.fnd.kpi.${group}.${key}`)}</th>
                      <td className="num"><KpiValue kind={kind} value={kpis[group][key]} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

// An estimate from past volume. It is labelled as one, and it is never added to the revenue that was really collected.
function Forecast({ forecast }) {
  const { t } = useLanguage();
  const f = useFormat();
  const b = forecast.basis;
  return (
    <Section id="forecast" title={t('fin.fnd.fc.title')} lead={t('fin.fnd.fc.lead')} actions={<Badge tone="neutral" icon="info">{t('fin.fnd.fc.badge')}</Badge>}>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.fnd.fc.title')}</caption>
          <tbody>
            <tr>
              <th scope="row">{t('fin.fnd.fc.next')}</th>
              <td className="num">{forecast.nextBucketFeeRevenue === null ? <span className="fin-faint">{t('fin.fnd.fc.noHistory')}</span> : <Money value={forecast.nextBucketFeeRevenue} />}</td>
            </tr>
            <tr>
              <th scope="row">{t('fin.fnd.fc.basis')}</th>
              <td className="num">{b.periodsUsed ? t('fin.fnd.fc.basisValue', { n: b.periodsUsed, avg: f.money(b.averageTalentFunded), rate: f.pct(b.feeRateBps) }) : '–'}</td>
            </tr>
            <tr>
              <th scope="row">{t('fin.fnd.fc.scheduled')}<span className="fin-faint"> · {t('fin.fnd.fc.scheduledNote')}</span></th>
              <td className="num"><Money value={forecast.scheduledFees} /></td>
            </tr>
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function Definitions() {
  const { t } = useLanguage();
  return (
    <Section id="definitions" title={t('fin.fnd.def.title')}>
      <ul className="fin-bullets">
        {['fee', 'cash', 'held', 'awaiting', 'forecast', 'founder'].map((k) => <li key={k}>{t(`fin.fnd.def.${k}`)}</li>)}
      </ul>
    </Section>
  );
}

export default function FounderDashboard() {
  const { t } = useLanguage();
  const { actor } = useFinance();
  const [period, setPeriod] = useState('month');
  const [asking, setAsking] = useState(false);
  const { data, error } = useFinanceQuery(`overview:${period}`, ({ engine, actor: a }) => engine.analytics.overview(a, { period }));
  // only finance staff may list approval requests; for anyone else this stays empty and the section is simply not shown
  const { data: pending } = useFinanceQuery('founder-pending', ({ engine, actor: a }) => engine.approvals.list(a, { status: 'PENDING', kind: 'FOUNDER_PAYMENT' }).catch(() => null));
  const canPropose = can(actor, 'founder.payment.propose');

  return (
    <div className="app-page">
      <PageHeader eyebrow={t('fin.fnd.eyebrow')} title={t('fin.fnd.title')} lead={t('fin.fnd.lead')} actions={<PeriodSwitch value={period} onChange={setPeriod} />} />
      <Alert tone="info">{t('fin.fnd.demo')}</Alert>
      {error ? <Alert tone="danger">{errorMessage(t, error)}</Alert> : null}
      {!data && !error ? <Skeleton height={320} radius="16px" /> : null}
      {data ? (
        <div className="fin-stack">
          <Headline headline={data.headline} />
          <Section id="fees" title={t(`fin.fnd.chart.title.${period}`)} lead={t('fin.fnd.chart.lead')}>
            <RevenueChart buckets={data.buckets} title={t(`fin.fnd.chart.title.${period}`)} />
          </Section>
          <div className="fin-split">
            <Held custody={data.custody} />
            <Cash cash={data.cash} />
          </div>
          <FounderReserve founder={data.founder} canPropose={canPropose} pending={pending} onRequest={() => setAsking(true)} />
          <Kpis kpis={data.kpis} />
          <Forecast forecast={data.forecast} />
          <Definitions />
        </div>
      ) : null}
      {asking && data ? <PayModal available={data.founder.available} onClose={() => setAsking(false)} /> : null}
    </div>
  );
}
