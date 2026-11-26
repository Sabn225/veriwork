const clamp = (n) => Math.max(0, Math.min(100, n));

// Linear bar. Pass `label` so the bar has an accessible name.
export function Progress({ value, max = 100, label, className = '' }) {
  const pct = clamp((value / max) * 100);
  return (
    <div className={`progress ${className}`.trim()} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value)} aria-label={label}>
      <span style={{ width: `${pct}%` }} />
    </div>
  );
}

// Circular gauge with the value (or any children) in the middle. `label` should include the number for screen readers.
export function ProgressRing({ value, max = 100, size = 96, stroke = 9, label, children, className = '' }) {
  const pct = clamp((value / max) * 100);
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className={`ring ${className}`.trim()} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle className="ring-track" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} />
        <circle className="ring-value" cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
      </svg>
      <span className="ring-label" style={{ fontSize: size * 0.26 }}>{children ?? `${Math.round(pct)}%`}</span>
    </div>
  );
}
