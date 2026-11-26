'use client';
import Link from 'next/link';
import Icon from '../ui/Icon';
import Avatar from '../ui/Avatar';
import Badge from '../ui/Badge';
import { Progress } from '../ui/Progress';
import { useLanguage } from '../../lib/LanguageContext';

// Small pieces shared by the six workspace pages. Page layout classes (.page-head, .panel, .stat …) live in app.css.
export { Icon, Avatar, Progress };

// <PageHeader title lead actions eyebrow />  — the one <h1> of a workspace page.
export function PageHeader({ title, lead, actions, eyebrow, id = 'page-title' }) {
  return (
    <header className="page-head">
      <div className="page-head-copy">
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1 id={id} className="page-title">{title}</h1>
        {lead ? <p className="page-lead">{lead}</p> : null}
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

// <Section id title lead actions flush>…</Section>  — a titled card. `id` also becomes the in-page anchor (/profile#experience).
export function Section({ id, title, lead, actions, children, className = '', flush = false, as: Heading = 'h2' }) {
  const headId = id ? `${id}-title` : undefined;
  return (
    <section id={id} className={['panel', flush && 'panel-flush', className].filter(Boolean).join(' ')} aria-labelledby={title ? headId : undefined}>
      {(title || actions) && (
        <div className="panel-head">
          <div className="panel-head-copy">
            {title ? <Heading id={headId} className="panel-title">{title}</Heading> : null}
            {lead ? <p className="panel-lead">{lead}</p> : null}
          </div>
          {actions ? <div className="panel-actions">{actions}</div> : null}
        </div>
      )}
      {children}
    </section>
  );
}

// Every status is a label plus a shape or icon, never colour alone.
const STATUS = {
  verified: { tone: 'verified', icon: 'check' },
  self: { tone: 'self' },
  pending: { tone: 'pending' },
  review: { tone: 'pending' },
  submitted: { tone: 'primary', icon: 'send' },
  shortlisted: { tone: 'primary', icon: 'star' },
  inprogress: { tone: 'primary' },
  withdrawn: { tone: 'neutral' },
  closed: { tone: 'neutral' },
  paused: { tone: 'neutral', icon: 'timer' },
  active: { tone: 'verified', dot: true },
};

export function StatusBadge({ status, label }) {
  const { t } = useLanguage();
  const cfg = STATUS[status] || { tone: 'neutral' };
  return <Badge tone={cfg.tone} icon={cfg.icon} dot={cfg.dot}>{label || t(`status.${status}`)}</Badge>;
}

// <StatTile icon label value hint href />  — number cards at the top of the dashboard and trust page.
export function StatTile({ icon, label, value, hint, href, tone }) {
  const body = (
    <>
      <span className="icon-tile" aria-hidden="true" data-tone={tone}><Icon name={icon} /></span>
      <span className="stat-body">
        <span className="stat-label">{label}</span>
        <span className="stat-value">{value}</span>
        {hint ? <span className="stat-hint">{hint}</span> : null}
      </span>
    </>
  );
  if (href) return <Link href={href} className="stat stat-link">{body}</Link>;
  return <div className="stat">{body}</div>;
}

export { fold, formatDate } from '../../lib/text';
