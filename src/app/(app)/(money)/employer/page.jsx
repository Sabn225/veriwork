'use client';
import { useState } from 'react';
import Link from 'next/link';
import '../../../../components/finance/employer/employer.css';
import Alert from '../../../../components/ui/Alert';
import Button from '../../../../components/ui/Button';
import EmptyState from '../../../../components/ui/EmptyState';
import Icon from '../../../../components/ui/Icon';
import { Skeleton } from '../../../../components/ui/Skeleton';
import { PageHeader, StatTile } from '../../../../components/app/Common';
import { Money } from '../../../../components/finance/Money';
import StatusPill from '../../../../components/finance/StatusPill';
import { useFinanceQuery, useFormat } from '../../../../components/finance/hooks';
import { useLanguage } from '../../../../lib/LanguageContext';
import { usePageTitle } from '../../../../lib/usePageTitle';

const GROUPS = {
  setup: ['DRAFT', 'PENDING_FUNDING', 'FUNDED'],
  running: ['OPEN', 'IN_PROGRESS', 'ROUND_1_REVIEW', 'ROUND_2_REVIEW', 'FINAL_DELIVERY', 'UNDER_DISPUTE'],
  finished: ['COMPLETED', 'CANCELLED'],
};
const FILTERS = ['all', 'setup', 'running', 'finished'];
const PAID_IN = ['CONFIRMED', 'ALLOCATED', 'PAYOUT_PENDING', 'PROCESSING', 'PAID', 'DISPUTED', 'REFUND_PENDING', 'REFUNDED'];

// What the employer should do next, in one line, for each state a project can be in.
function nextStep(item, f, t) {
  const { project, payment, counts, activeRound } = item;
  const href = `/employer/projects/${project.id}`;
  switch (project.status) {
    case 'DRAFT': return { icon: 'edit', text: t('fin.emp.next.DRAFT'), href: `/employer/new?draft=${project.id}`, cta: t('fin.emp.next.DRAFT.cta') };
    case 'PENDING_FUNDING': return { icon: 'timer', text: t('fin.emp.next.PENDING_FUNDING', { amount: f.money(payment ? payment.amount : 0) }), href, cta: t('fin.emp.next.PENDING_FUNDING.cta') };
    case 'FUNDED': return { icon: 'check-circle', text: t('fin.emp.next.FUNDED'), href, cta: t('fin.emp.next.FUNDED.cta') };
    case 'OPEN': return { icon: 'users', text: counts.applied + counts.accepted ? t('fin.emp.next.OPEN.some', { applied: counts.applied, accepted: counts.accepted }) : t('fin.emp.next.OPEN.none'), href, cta: t('fin.emp.next.OPEN.cta') };
    case 'IN_PROGRESS':
      return { icon: 'play', text: activeRound ? t('fin.emp.next.round', { round: activeRound.round, left: f.remaining(activeRound.deadline) }) : t('fin.emp.next.IN_PROGRESS'), href, cta: t('fin.emp.next.view') };
    case 'ROUND_1_REVIEW':
    case 'ROUND_2_REVIEW':
    case 'FINAL_DELIVERY':
      return { icon: 'list-checks', text: activeRound && activeRound.status !== 'OPEN' ? t('fin.emp.next.review', { round: activeRound.round, left: f.remaining(activeRound.reviewDeadline) }) : t('fin.emp.next.FINAL_DELIVERY'), href, cta: t('fin.emp.next.review.cta') };
    case 'UNDER_DISPUTE': return { icon: 'flag', text: t('fin.emp.next.UNDER_DISPUTE'), href, cta: t('fin.emp.next.view') };
    default: return null;
  }
}

function ProjectCard({ item }) {
  const { t } = useLanguage();
  const f = useFormat();
  const { project, snapshot, payment, counts } = item;
  const next = nextStep(item, f, t);
  const total = snapshot ? snapshot.employerTotalPayable : null;
  return (
    <li className="emp-card">
      <div className="emp-card-head">
        <div>
          <h3 className="emp-card-title"><Link href={`/employer/projects/${project.id}`}>{project.title}</Link></h3>
          <p className="emp-card-meta">{project.category ? t(`fin.cat.${project.category}`) : '–'} · {t('fin.emp.card.created', { date: f.date(project.createdAt) })}</p>
        </div>
        <div className="emp-card-badges">
          <StatusPill kind="project" status={project.status} />
          {payment ? <StatusPill kind="payment" status={payment.status} simulated={payment.providerId === 'simulated'} /> : null}
        </div>
      </div>
      <dl className="emp-card-grid">
        <div><dt>{t('fin.money.talentBudget')}</dt><dd><Money value={project.talentBudget} /></dd></div>
        <div><dt>{t('fin.money.totalPayable')}</dt><dd>{total === null ? <span className="money-none">{t('fin.emp.card.notQuoted')}</span> : <Money value={total} />}</dd></div>
        <div><dt>{t('fin.emp.card.participants')}</dt><dd>{t('fin.emp.card.participantsValue', { accepted: counts.accepted, applied: counts.applied })}</dd></div>
        <div><dt>{t('fin.common.deadline')}</dt><dd>{f.date(project.deadlineAt)}</dd></div>
      </dl>
      {next ? (
        <div className="emp-next">
          <Icon name={next.icon} />
          <span>{next.text}</span>
          <Button size="sm" variant="soft" href={next.href} iconEnd="arrow-right">{next.cta}</Button>
        </div>
      ) : null}
    </li>
  );
}

export default function EmployerProjectsPage() {
  const { t } = useLanguage();
  const f = useFormat();
  usePageTitle('fin.emp.list.title');
  const [filter, setFilter] = useState('all');
  const { data, error, loading } = useFinanceQuery('employer-projects', ({ engine, actor }) => engine.views.employerProjects(actor));

  const items = data || [];
  const shown = filter === 'all' ? items : items.filter((i) => GROUPS[filter].includes(i.project.status));
  const running = items.filter((i) => GROUPS.running.includes(i.project.status)).length;
  const waiting = items.filter((i) => i.project.status === 'PENDING_FUNDING');
  const waitingAmount = waiting.reduce((sum, i) => sum + (i.payment ? i.payment.amount : 0), 0);
  const paidIn = items.reduce((sum, i) => sum + (i.payment && PAID_IN.includes(i.payment.status) ? (i.payment.confirmedAmount || 0) : 0), 0);

  return (
    <div className="app-page">
      <PageHeader
        eyebrow={t('fin.emp.eyebrow')}
        title={t('fin.emp.list.title')}
        lead={t('fin.emp.list.lead')}
        actions={<Button href="/employer/new" icon="plus">{t('fin.emp.list.new')}</Button>}
      />

      {error ? <Alert tone="danger">{t('fin.err.UNKNOWN')}</Alert> : null}

      <section className="stat-grid" aria-label={t('fin.emp.list.stats')}>
        <StatTile icon="briefcase" label={t('fin.emp.stat.projects')} value={items.length} hint={t('fin.emp.stat.projectsHint', { running })} />
        <StatTile icon="play" label={t('fin.emp.stat.running')} value={running} hint={t('fin.emp.stat.runningHint')} />
        <StatTile icon="timer" label={t('fin.emp.stat.awaiting')} value={waiting.length} hint={waiting.length ? t('fin.emp.stat.awaitingHint', { amount: f.money(waitingAmount) }) : t('fin.emp.stat.awaitingNone')} />
        <StatTile icon="banknote" label={t('fin.emp.stat.paidIn')} value={f.money(paidIn)} hint={t('fin.emp.stat.paidInHint')} />
      </section>

      <section className="stack-sm" aria-label={t('fin.emp.list.projects')}>
        <div className="emp-filters">
          <div className="segmented" role="group" aria-label={t('fin.emp.filter.label')}>
            {FILTERS.map((id) => (
              <button key={id} type="button" className="segmented-btn" aria-pressed={filter === id} onClick={() => setFilter(id)}>
                {t(`fin.emp.filter.${id}`)}
                <span className="tab-count">{id === 'all' ? items.length : items.filter((i) => GROUPS[id].includes(i.project.status)).length}</span>
              </button>
            ))}
          </div>
        </div>
        {loading && !data ? (
          <div className="emp-list" aria-busy="true"><Skeleton height={190} radius="16px" /><Skeleton height={190} radius="16px" /></div>
        ) : shown.length ? (
          <ul className="emp-list" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {shown.map((item) => <ProjectCard key={item.project.id} item={item} />)}
          </ul>
        ) : (
          <EmptyState
            icon="briefcase"
            title={items.length ? t('fin.emp.list.emptyFiltered') : t('fin.emp.list.empty')}
            text={items.length ? t('fin.emp.list.emptyFilteredText') : t('fin.emp.list.emptyText')}
            actions={<Button href="/employer/new" icon="plus">{t('fin.emp.list.new')}</Button>}
          />
        )}
      </section>
    </div>
  );
}
