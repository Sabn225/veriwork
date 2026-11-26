import Icon from './Icon';

// Status is always label + shape/icon, never colour alone.
// tone: primary | success | verified | warning | pending | danger | neutral | self
export default function Badge({ tone = 'neutral', icon, dot = false, className = '', children, ...rest }) {
  const cls = ['badge', `badge-${tone}`, dot && 'badge-dot', className].filter(Boolean).join(' ');
  return (
    <span className={cls} {...rest}>
      {icon ? <Icon name={icon} /> : null}
      {children}
    </span>
  );
}
