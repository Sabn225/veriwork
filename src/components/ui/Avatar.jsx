// Round avatar: the uploaded photo when there is one (a blob/data URL preview, so a plain <img>), otherwise initials.
// The tint is picked from the name so people are easy to tell apart, and always stays inside the brand's blue range.
const initials = (name) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (first + last).toUpperCase();
};
const variant = (name) => [...String(name || '')].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 4;

export default function Avatar({ name = '', src, size = 40, label, className = '' }) {
  return (
    <span
      className={`avatar ${className}`.trim()}
      data-v={variant(name)}
      style={{ '--avatar': `${size}px` }}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : 'true'}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" />
      ) : initials(name)}
    </span>
  );
}
