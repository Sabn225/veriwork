import Icon from './Icon';

// "Nothing here yet" blocks: say what happened and offer a next step.
//   <EmptyState icon="search" title="No projects match" text="Try a different keyword." actions={<Button …/>} />
export default function EmptyState({ icon = 'inbox', title, text, actions, children, as: Heading = 'h3', className = '' }) {
  const extra = actions || children;
  return (
    <div className={`empty-state ${className}`.trim()}>
      <span className="icon-tile icon-tile-lg" aria-hidden="true"><Icon name={icon} /></span>
      <Heading className="empty-title">{title}</Heading>
      {text ? <p className="empty-text">{text}</p> : null}
      {extra ? <div className="empty-actions">{extra}</div> : null}
    </div>
  );
}
