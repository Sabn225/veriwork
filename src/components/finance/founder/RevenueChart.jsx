'use client';
import { useMemo, useState } from 'react';
import { useLanguage } from '../../../lib/LanguageContext';
import { useFormat } from '../hooks';
import { localeOf } from '../../../lib/languages';

// Platform fees earned in each period, as thin columns on one baseline. One series, so there is no legend: the title says what is plotted.
// Every column has a larger invisible target for the mouse, the keyboard and a touch, and the same numbers are always available as a table.
const W = 640;
const H = 240;
const PAD = { top: 24, right: 12, bottom: 30, left: 56 };
const MAX_BAR = 24;

function niceMax(max) {
  if (max <= 0) return 4;
  const pow = 10 ** Math.floor(Math.log10(max));
  const n = max / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow;
}

// "2026-11-02" -> "11-02", "2026-11" -> "11/26", "2026-Q4" -> "Q4 26": short enough to sit side by side
function shortKey(key) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) return key.slice(5);
  if (/^\d{4}-\d{2}$/.test(key)) return `${key.slice(5)}/${key.slice(2, 4)}`;
  if (/^\d{4}-Q\d$/.test(key)) return `${key.slice(5)} ${key.slice(2, 4)}`;
  return key;
}

// a column with a 4px rounded top and a square foot
function columnPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}L${x},${y + r}Q${x},${y} ${x + r},${y}L${x + w - r},${y}Q${x + w},${y} ${x + w},${y + r}L${x + w},${y + h}Z`;
}

export default function RevenueChart({ buckets, title }) {
  const { t } = useLanguage();
  const f = useFormat();
  const [active, setActive] = useState(null);
  const locale = f.language === 'en' ? 'en-GB' : localeOf(f.language);
  const compact = useMemo(() => new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }), [locale]);

  const values = buckets.map((b) => b.feeEarned - b.feeReversed);
  const top = niceMax(Math.max(0, ...values));
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;
  const slot = plotW / buckets.length;
  const barW = Math.min(MAX_BAR, slot * 0.6);
  const every = buckets.length > 8 ? 2 : 1;
  const maxIndex = values.indexOf(Math.max(...values));
  const hasData = values.some((v) => v > 0);
  const ticks = [0, 1, 2, 3, 4].map((i) => Math.round((top * i) / 4));
  const yOf = (v) => PAD.top + plotH - (v / top) * plotH;
  const cx = (i) => PAD.left + slot * i + slot / 2;
  const tip = active === null ? null : { index: active, left: Math.min(Math.max((cx(active) / W) * 100, 12), 88) };

  return (
    <div className="fin-chart" data-active={active === null ? undefined : ''}>
      {hasData ? null : <p className="fin-chart-empty">{t('fin.fnd.chart.empty')}</p>}
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={title}>
        {ticks.map((v, i) => (
          <g key={i}>
            <line className="fin-chart-grid" x1={PAD.left} x2={W - PAD.right} y1={yOf(v)} y2={yOf(v)} />
            <text className="fin-chart-axis" x={PAD.left - 8} y={yOf(v) + 4} textAnchor="end">{compact.format(v)}</text>
          </g>
        ))}
        {buckets.map((b, i) => {
          const v = values[i];
          const h = (v / top) * plotH;
          return (
            <g key={b.key}>
              {v > 0 ? <path className={`fin-chart-bar${active === i ? ' is-active' : ''}`} d={columnPath(cx(i) - barW / 2, yOf(v), barW, h)} /> : null}
              {i % every === 0 || i === buckets.length - 1 ? <text className="fin-chart-axis" x={cx(i)} y={H - 10} textAnchor="middle">{shortKey(b.key)}</text> : null}
              <rect className="fin-chart-hit" x={PAD.left + slot * i} y={PAD.top} width={slot} height={plotH} tabIndex={0} role="img"
                aria-label={`${b.key}: ${f.money(v)}`}
                onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} />
            </g>
          );
        })}
        {hasData && maxIndex >= 0 ? (
          <text className="fin-chart-value" x={cx(maxIndex)} y={yOf(values[maxIndex]) - 6} textAnchor={cx(maxIndex) > W - 90 ? 'end' : cx(maxIndex) < 90 ? 'start' : 'middle'}>{f.money(values[maxIndex])}</text>
        ) : null}
      </svg>
      {tip ? (
        <div className="fin-chart-tip" style={{ left: `${tip.left}%` }} role="status">
          <strong>{buckets[tip.index].key}</strong>
          {t('fin.fnd.chart.tip', { net: f.money(values[tip.index]), earned: f.money(buckets[tip.index].feeEarned), reversed: f.money(buckets[tip.index].feeReversed) })}
        </div>
      ) : null}
      <details className="fin-chart-table">
        <summary>{t('fin.fnd.chart.table')}</summary>
        <div className="table-wrap">
          <table className="table">
            <caption className="fin-sr">{title}</caption>
            <thead><tr><th scope="col">{t('fin.fnd.chart.period')}</th><th scope="col" className="num">{t('fin.fnd.chart.earned')}</th><th scope="col" className="num">{t('fin.fnd.chart.reversed')}</th><th scope="col" className="num">{t('fin.fnd.chart.net')}</th></tr></thead>
            <tbody>
              {buckets.map((b, i) => (
                <tr key={b.key}><th scope="row">{b.key}</th><td className="num">{f.money(b.feeEarned)}</td><td className="num">{f.money(b.feeReversed)}</td><td className="num">{f.money(values[i])}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
