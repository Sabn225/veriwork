'use client';
import { useState } from 'react';
import { buildBriefExample } from '../../lib/finance/quote';
import { splitEqual, sum } from '../../lib/finance/money';
import { useLanguage } from '../../lib/LanguageContext';
import { Money, Pct } from './Money';
import { useFormat } from './hooks';

// The three rounds as three clearly different cards: number, name, who competes, share of the budget, the pool in money, and the rule that
// decides who is paid. `extra(round)` lets a screen put something inside a card (a percentage input, the criteria, a status).
export function RoundCards({ pools, roundBps, maxParticipants = 5, maxFinalists = 2, extra = null, status = null }) {
  const { t } = useLanguage();
  const who = (n) => (n === 1 ? t('fin.round.1.who', { n: maxParticipants }) : n === 2 ? t('fin.round.2.who', { n: maxFinalists }) : t('fin.round.3.who'));
  return (
    <div className="round-cards">
      {[1, 2, 3].map((n) => (
        <article key={n} className="round-card" data-round={n} aria-labelledby={`round-card-${n}`}>
          <header className="round-head">
            <span className="round-num" aria-hidden="true">{n}</span>
            <div>
              <h3 id={`round-card-${n}`} className="round-title">{t(`fin.round.${n}`)} · {t(`fin.round.${n}.name`)}</h3>
              <p className="round-who">{who(n)}</p>
            </div>
          </header>
          <div>
            <p className="round-amount"><Money value={pools[n - 1]} /></p>
            <p className="round-share"><Pct bps={roundBps[n - 1]} /> {t('fin.plan.ofBudget')}</p>
          </div>
          <div className="round-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (Number.isFinite(roundBps[n - 1]) ? roundBps[n - 1] : 0) / 100)}%` }} /></div>
          <p className="round-note">{t(`fin.round.${n}.rule`)}</p>
          {status ? status(n) : null}
          {extra ? extra(n) : null}
        </article>
      ))}
    </div>
  );
}

// How a budget would be paid when 5 people deliver valid work in round 1, 2 reach round 2 and 1 wins (the example of the product brief),
// computed by the same functions the engine uses. The numbers on the screen therefore cannot drift from the numbers that are paid.
export function PayoutExample({ talentBudget, roundBps, feeRule, maxParticipants = 5, maxFinalists = 2, title = null, lead = null, compact = false }) {
  const { t } = useLanguage();
  const f = useFormat();
  const [r1, setR1] = useState(maxParticipants);
  const [r2, setR2] = useState(maxFinalists);
  const valid1 = Math.min(Math.max(1, r1), maxParticipants);
  const valid2 = Math.min(Math.max(1, r2), Math.min(maxFinalists, valid1));
  const example = buildBriefExample({ talentBudget, fee: { rateBps: feeRule.rateBps, minFee: feeRule.minFee || 0 }, validR1: valid1, validR2: valid2, roundBps });
  const { rows, totals, quote } = example;
  const paid = totals.total;
  return (
    <section className="fin-example" aria-labelledby="fin-example-title">
      <h3 id="fin-example-title" className="panel-title">{title || t('fin.example.title')}</h3>
      <p className="fin-muted">{lead || t('fin.example.lead', { r1: valid1, r2: valid2, budget: f.money(talentBudget) })}</p>
      {compact ? null : (
        <div className="fin-row fin-example-controls">
          <label className="demo-field">
            <span className="demo-field-label">{t('fin.example.valid1')}</span>
            <select className="control control-sm demo-select" value={valid1} onChange={(e) => setR1(Number(e.target.value))}>
              {Array.from({ length: maxParticipants }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <label className="demo-field">
            <span className="demo-field-label">{t('fin.example.valid2')}</span>
            <select className="control control-sm demo-select" value={valid2} onChange={(e) => setR2(Number(e.target.value))}>
              {Array.from({ length: Math.min(maxFinalists, valid1) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="table-wrap">
        <table className="table">
          <caption className="fin-sr">{t('fin.example.caption')}</caption>
          <thead>
            <tr>
              <th scope="col">{t('fin.example.who')}</th>
              <th scope="col" className="num">{t('fin.round.1')}</th>
              <th scope="col" className="num">{t('fin.round.2')}</th>
              <th scope="col" className="num">{t('fin.round.3')}</th>
              <th scope="col" className="num">{t('fin.common.total')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.participant}>
                <th scope="row">
                  {row.participant === 1 ? t('fin.example.winner') : row.participant <= valid2 ? t('fin.example.finalist', { n: row.participant }) : t('fin.example.participant', { n: row.participant })}
                </th>
                <td className="num"><Money value={row.round1} /></td>
                <td className="num">{row.round2 ? <Money value={row.round2} /> : <span className="money-none">–</span>}</td>
                <td className="num">{row.round3 ? <Money value={row.round3} /> : <span className="money-none">–</span>}</td>
                <td className="num"><Money value={row.total} strong /></td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{t('fin.common.total')}</th>
              <td className="num"><Money value={totals.round1} strong /></td>
              <td className="num"><Money value={totals.round2} strong /></td>
              <td className="num"><Money value={totals.round3} strong /></td>
              <td className="num"><Money value={paid} strong /></td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="fin-table-note">
        {t('fin.example.note', { fee: f.money(quote.platformFeeAmount), total: f.money(quote.employerTotalPayable) })}
      </p>
    </section>
  );
}

// The same split, for any number of valid deliveries (used by the live "what happens in each round" explanations).
export const equalShares = (pool, count) => (count > 0 ? splitEqual(pool, count) : []);
export const total = sum;
