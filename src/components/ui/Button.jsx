import Link from 'next/link';
import Icon from './Icon';

// <Button variant="primary|secondary|outline|soft|ghost|danger|danger-outline|inverse|on-dark" size="sm|lg" ...>
//   icon / iconEnd: icon names from ui/Icon.   loading: shows a spinner and blocks clicks.   block: full width.
//   href: renders a Next <Link> styled as a button.   iconOnly: square button, pass aria-label.
// Plain <button className="btn btn-primary"> markup works too; this just saves repeating the class names.
export default function Button({
  variant = 'primary', size, block = false, iconOnly = false, loading = false,
  icon, iconEnd, href, className = '', children, type = 'button', disabled = false, ...rest
}) {
  const cls = ['btn', `btn-${variant}`, size && `btn-${size}`, block && 'btn-block', iconOnly && 'btn-icon', className].filter(Boolean).join(' ');
  const content = (
    <>
      {loading ? <span className="btn-spinner" aria-hidden="true" /> : icon ? <Icon name={icon} /> : null}
      {children}
      {iconEnd && !loading ? <Icon name={iconEnd} /> : null}
    </>
  );
  if (href) {
    return <Link href={href} className={cls} aria-disabled={disabled || undefined} {...rest}>{content}</Link>;
  }
  return (
    <button type={type} className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {content}
    </button>
  );
}
