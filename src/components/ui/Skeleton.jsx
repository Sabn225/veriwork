// Loading placeholders. Wrap a group in a container with aria-busy="true" while data loads.
//   <Skeleton width={120} height={16} />  ·  <SkeletonText lines={3} />  ·  <SkeletonCard media />  ·  <Spinner size="lg" label="Loading" />
export function Skeleton({ width = '100%', height = 14, radius, className = '', style }) {
  return <span className={`skeleton ${className}`.trim()} style={{ width, height, borderRadius: radius, ...style }} aria-hidden="true" />;
}

export function SkeletonText({ lines = 3, className = '' }) {
  const widths = ['100%', '92%', '64%', '80%'];
  return (
    <span className={`skeleton-lines ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} height={12} width={i === lines - 1 ? '58%' : widths[i % widths.length]} />)}
    </span>
  );
}

export function SkeletonCard({ media = false, lines = 3, className = '' }) {
  return (
    <div className={`skeleton-card ${className}`.trim()} aria-hidden="true">
      {media ? <Skeleton height={120} radius="14px" /> : null}
      <Skeleton width="55%" height={18} />
      <SkeletonText lines={lines} />
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={64} height={24} radius="999px" />
        <Skeleton width={72} height={24} radius="999px" />
      </div>
    </div>
  );
}

export function Spinner({ size = 'md', label }) {
  return <span className={`spinner${size === 'lg' ? ' spinner-lg' : ''}`} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : 'true'} />;
}
