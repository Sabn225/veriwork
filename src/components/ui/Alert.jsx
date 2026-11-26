import Icon from './Icon';

const ICONS = { info: 'info', success: 'check-circle', warning: 'alert', danger: 'alert' };

// Inline message for forms and dialogs.   <Alert tone="danger">Something went wrong.</Alert>
// tone: info | success | warning | danger.  Errors use role="alert" (read out at once); the rest use role="status".
export default function Alert({ tone = 'info', children, className = '', ...rest }) {
  return (
    <div className={`alert ${className}`.trim()} data-tone={tone} role={tone === 'danger' ? 'alert' : 'status'} {...rest}>
      <Icon name={ICONS[tone]} />
      <div>{children}</div>
    </div>
  );
}
