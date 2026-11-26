'use client';
import { useLanguage } from '../../lib/LanguageContext';
import { Money } from './Money';
import { useFormat } from './hooks';

// The employer's price, line by line. Nothing is folded into another line: the budget is what workers can earn, the fee is Wellchance's and is
// added on top, charges and tax appear on their own lines (or say that they are none). Works for a live quote and for a locked snapshot,
// which have the same fields.
export default function QuoteBreakdown({ quote, pending = false, labelledBy }) {
  const { t } = useLanguage();
  const f = useFormat();
  if (!quote) return null;
  const rate = f.pct(quote.feeRateBps);
  return (
    <dl className="fin-kv" aria-labelledby={labelledBy} aria-busy={pending || undefined}>
      <div className="fin-kv-row">
        <dt>{t('fin.money.talentBudget')}<span className="fin-faint fin-block">{t('fin.quote.budgetNote')}</span></dt>
        <dd><Money value={quote.talentBudget} /></dd>
      </div>
      <div className="fin-kv-row">
        <dt>
          {t('fin.money.platformFee')} ({rate})
          <span className="fin-faint fin-block">{quote.minimumFeeApplied ? t('fin.quote.minFeeApplied') : t('fin.money.feeNote')}</span>
        </dt>
        <dd><Money value={quote.platformFeeAmount} /></dd>
      </div>
      <div className="fin-kv-row">
        <dt>{t('fin.money.processingFee')}<span className="fin-faint fin-block">{t('fin.quote.processingNote')}</span></dt>
        <dd>{quote.processingFee > 0 ? <Money value={quote.processingFee} /> : <span className="money-none">{t('fin.money.none')}</span>}</dd>
      </div>
      <div className="fin-kv-row">
        <dt>{t('fin.money.tax')}{quote.taxBps > 0 ? ` (${f.pct(quote.taxBps)})` : ''}<span className="fin-faint fin-block">{t('fin.quote.taxNote')}</span></dt>
        <dd>{quote.taxAmount > 0 ? <Money value={quote.taxAmount} /> : <span className="money-none">{t('fin.money.none')}</span>}</dd>
      </div>
      <div className="fin-kv-row fin-kv-total">
        <dt>{t('fin.money.totalPayable')}</dt>
        <dd><Money value={quote.employerTotalPayable} /></dd>
      </div>
    </dl>
  );
}
