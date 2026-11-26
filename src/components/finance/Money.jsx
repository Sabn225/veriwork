'use client';
import { useFormat } from './hooks';

// An amount in the language of the page ("5,000,000 VND" / "5.000.000 VND"). Always whole numbers: the engine never holds a fraction of a đồng.
export function Money({ value, currency = 'VND', strong = false, signed = false, className = '' }) {
  const f = useFormat();
  if (value === null || value === undefined) return <span className={`money money-none ${className}`.trim()}>–</span>;
  const sign = signed && value > 0 ? '+' : '';
  return <span className={['money', strong && 'money-strong', className].filter(Boolean).join(' ')}>{sign}{f.money(value, currency)}</span>;
}

// A rate written as a percentage from basis points (1500 -> "15%").
export function Pct({ bps, className = '' }) {
  const f = useFormat();
  if (bps === null || bps === undefined) return <span className={`money money-none ${className}`.trim()}>–</span>;
  return <span className={`money ${className}`.trim()}>{f.pct(bps)}</span>;
}
