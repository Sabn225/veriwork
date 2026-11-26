'use client';
import { useLanguage } from '../../../lib/LanguageContext';
import { buildBriefExample } from '../../../lib/finance/quote';
import { computeDistribution } from '../../../lib/finance/engine/revenue';
import Alert from '../../ui/Alert';
import Badge from '../../ui/Badge';
import { Skeleton } from '../../ui/Skeleton';
import { Section } from '../../app/Common';
import { Money, Pct } from '../Money';
import { useFinanceQuery, useFormat } from '../hooks';
import '../employer/employer.css';

const BRIEF_BUDGET = 5_000_000;

// The product brief's own example, computed again with the rules in force today, next to the figures the brief states.
// If an administrator changes a rule, the "differs" marks show it at once; nothing here is typed in by hand except the brief's expected figures.
function BriefCheck({ policy, feeRule }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { rows, totals, quote } = buildBriefExample({ talentBudget: BRIEF_BUDGET, fee: { rateBps: feeRule.rateBps, minFee: feeRule.minFee || 0 }, validR1: 5, validR2: 2, roundBps: policy.roundBps });
  const lines = [
    ['fin.adm.brief.fee', 750_000, quote.platformFeeAmount],
    ['fin.adm.brief.total', 5_750_000, quote.employerTotalPayable],
    ['fin.adm.brief.r1', 1_000_000, totals.round1],
    ['fin.adm.brief.r2', 1_000_000, totals.round2],
    ['fin.adm.brief.r3', 3_000_000, totals.round3],
    ['fin.adm.brief.winner', 3_700_000, rows[0].total],
    ['fin.adm.brief.finalist', 700_000, rows[1].total],
    ['fin.adm.brief.participant', 200_000, rows[2].total],
    ['fin.adm.brief.paid', 5_000_000, totals.total],
  ];
  return (
    <Section id="brief" title={t('fin.adm.brief.title')} lead={t('fin.adm.brief.lead', { budget: f.money(BRIEF_BUDGET) })}>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.adm.brief.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.adm.brief.item')}</th>
              <th scope="col" className="num">{t('fin.adm.brief.expected')}</th>
              <th scope="col" className="num">{t('fin.adm.brief.computed')}</th>
              <th scope="col">{t('fin.adm.brief.result')}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map(([key, expected, computed]) => (
              <tr key={key}>
                <th scope="row">{t(key)}</th>
                <td className="num"><Money value={expected} /></td>
                <td className="num"><Money value={computed} strong /></td>
                <td>{expected === computed ? <Badge tone="primary" icon="check">{t('fin.adm.brief.same')}</Badge> : <Badge tone="warning" icon="alert">{t('fin.adm.brief.differs')}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="fin-note">{t('fin.adm.brief.note')}</p>
    </Section>
  );
}

// How the platform fee that was really earned is split between the company's own budgets. Founder money is a reserve, not a withdrawal right.
function AllocationPreview({ allocation, gross }) {
  const { t } = useLanguage();
  const f = useFormat();
  const dist = computeDistribution({ gross, providerFees: 0, policy: allocation });
  const KEYS = ['operations', 'founder', 'growth', 'compliance'];
  return (
    <Section id="allocation" title={t('fin.adm.alloc.title')} lead={t('fin.adm.alloc.lead', { fee: f.money(gross) })}>
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.adm.alloc.title')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.adm.alloc.budget')}</th>
              <th scope="col" className="num">{t('fin.adm.alloc.rate')}</th>
              <th scope="col" className="num">{t('fin.common.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {KEYS.map((k) => (
              <tr key={k}>
                <th scope="row">{t(`fin.adm.alloc.${k}`)}</th>
                <td className="num"><Pct bps={allocation.bps[k]} /></td>
                <td className="num"><Money value={dist.shares[k]} strong /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t('fin.common.total')}</th>
              <td className="num"><Pct bps={KEYS.reduce((s, k) => s + allocation.bps[k], 0)} /></td>
              <td className="num"><Money value={KEYS.reduce((s, k) => s + dist.shares[k], 0)} strong /></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <ul className="fin-bullets">
        <li>{t('fin.adm.alloc.rule1')}</li>
        <li>{t('fin.adm.alloc.rule2')}</li>
        <li>{t('fin.adm.alloc.rule3')}</li>
      </ul>
    </Section>
  );
}

export default function PoliciesTab() {
  const { t } = useLanguage();
  const f = useFormat();
  const { data, loading } = useFinanceQuery('pricing-admin', ({ engine, actor }) => engine.pricing(actor));
  if (!data) return loading ? <Skeleton height={260} radius="16px" /> : null;
  const { feeRule, payoutPolicy: pp, settings: s, feeRules, allocationPolicy } = data;
  const example = buildBriefExample({ talentBudget: BRIEF_BUDGET, fee: { rateBps: feeRule.rateBps, minFee: feeRule.minFee || 0 }, validR1: 5, validR2: 2, roundBps: pp.roundBps });
  return (
    <div className="fin-stack">
      <Alert tone="info">{t('fin.adm.policy.versioned')}</Alert>

      <Section id="fee" title={t('fin.adm.fee.title')} lead={t('fin.adm.fee.lead')}>
        <div className="table-wrap">
          <table className="table">
            <caption className="fin-sr">{t('fin.adm.fee.title')}</caption>
            <thead>
              <tr>
                <th scope="col">{t('fin.adm.fee.rule')}</th>
                <th scope="col" className="num">{t('fin.adm.fee.rate')}</th>
                <th scope="col" className="num">{t('fin.adm.fee.min')}</th>
                <th scope="col" className="num">{t('fin.adm.fee.version')}</th>
              </tr>
            </thead>
            <tbody>
              {(feeRules || [feeRule]).map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.label || r.kind}<span className="fin-faint"> · {r.kind}</span></th>
                  <td className="num"><Pct bps={r.rateBps} /></td>
                  <td className="num"><Money value={r.minFee || 0} /></td>
                  <td className="num">{r.version}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="fin-note">{t('fin.adm.fee.note', { rate: f.pct(feeRule.rateBps) })}</p>
      </Section>

      <Section id="payout" title={t('fin.adm.payout.title')} lead={t('fin.adm.payout.lead')}>
        <div className="table-wrap">
          <table className="table">
            <caption className="fin-sr">{t('fin.adm.payout.title')}</caption>
            <tbody>
              <tr><th scope="row">{t('fin.adm.payout.split')}</th><td>{pp.roundBps.map((b) => f.pct(b)).join(' / ')}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.minRound')}</th><td>{f.pct(pp.minRoundBps)}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.minRound3')}</th><td>{f.pct(pp.minRound3Bps)}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.participants')}</th><td>{pp.maxParticipants}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.finalists')}</th><td>{pp.maxFinalists}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.winners')}</th><td>{pp.maxWinners}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.minValid')}</th><td>{pp.minValidSubmissions}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.days')}</th><td>{s.round1Days} / {s.round2Days} / {s.round3Days}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.review')}</th><td>{t('fin.adm.payout.reviewValue', { review: s.reviewDays, cure: s.cureDays, dispute: s.disputeWindowDays })}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.tax')}</th><td>{f.pct(s.taxBps)}</td></tr>
              <tr><th scope="row">{t('fin.adm.payout.cooling')}</th><td>{t('fin.adm.payout.hours', { n: s.destinationCoolingHours })}</td></tr>
            </tbody>
          </table>
        </div>
      </Section>

      <BriefCheck policy={pp} feeRule={feeRule} />
      {allocationPolicy ? <AllocationPreview allocation={allocationPolicy} gross={example.quote.platformFeeAmount} /> : null}
    </div>
  );
}
