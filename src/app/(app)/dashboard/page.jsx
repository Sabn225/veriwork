'use client';
import Link from 'next/link';
import './dashboard.css';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import { Icon, PageHeader, Progress, Section, StatTile, StatusBadge, formatDate } from '../../../components/app/Common';
import { useApp } from '../../../components/app/AppState';
import { CATEGORY_ICONS, budgetLabel, matchedSkills } from '../../../components/app/projectUtils';
import { useLanguage } from '../../../lib/LanguageContext';
import { ACTIVE_PROJECTS, ACTIVITY, SAMPLE_REFERENCE, loc } from '../../../lib/sampleApp';
import { SAMPLE_PROJECTS } from '../../../lib/sampleProjects';
import { usePageTitle } from '../../../lib/usePageTitle';

export default function DashboardPage() {
  const { t, language } = useLanguage();
  usePageTitle('app.nav.dashboard');
  const { state, counts, checklist } = useApp();

  const done = checklist.filter((step) => step.done).length;
  const inReview = state.applications.filter((a) => a.status === 'review' || a.status === 'submitted').length;
  const paused = state.services.filter((s) => s.status === 'paused').length;

  const applied = new Set(state.applications.filter((a) => a.status !== 'withdrawn').map((a) => a.projectId));
  const recommended = SAMPLE_PROJECTS
    .filter((p) => !applied.has(p.id))
    .map((project) => ({ project, match: matchedSkills(project, state.skills) }))
    .sort((a, b) => b.match.length - a.match.length)
    .slice(0, 3);
  const openApplications = state.applications.filter((a) => a.status !== 'withdrawn').slice(0, 4);

  return (
    <div className="app-page">
      <PageHeader
        title={t('dash.title', { name: state.user.name })}
        lead={t('dash.lead')}
        actions={(
          <>
            <Button href="/projects" icon="search">{t('dash.findProjects')}</Button>
            <Button href="/profile" variant="outline">{t('dash.viewProfile')}</Button>
          </>
        )}
      />

      <section className="stat-grid" aria-label={t('dash.stats')}>
        <StatTile icon="verified" label={t('dash.stat.verified')} value={counts.verified} hint={t('dash.stat.verifiedHint', { self: counts.self, pending: counts.pending })} href="/profile#experience" />
        <StatTile icon="send" label={t('dash.stat.applications')} value={counts.applications} hint={t('dash.stat.applicationsHint', { count: inReview })} href="/projects?tab=applications" />
        <StatTile icon="bookmark" label={t('dash.stat.saved')} value={counts.saved} hint={t('dash.stat.savedHint')} href="/projects?tab=saved" />
        <StatTile icon="package" label={t('dash.stat.services')} value={counts.services} hint={t('dash.stat.servicesHint', { count: paused })} href="/services" />
      </section>

      <div className="split">
        <div className="stack">
          <Section
            id="next-steps"
            title={t('dash.next.title')}
            lead={t('dash.next.progress', { done, total: checklist.length })}
          >
            <Progress value={done} max={checklist.length} label={t('dash.next.progress', { done, total: checklist.length })} />
            {done === checklist.length ? (
              <p className="hint-box dash-gap"><Icon name="check-circle" />{t('dash.next.allDone')}</p>
            ) : null}
            <ul className="checklist dash-gap">
              {checklist.map((step) => (
                <li key={step.id}>
                  <Link href={step.href} className="check-row" data-done={step.done || undefined}>
                    <span className="check-mark" aria-hidden="true"><Icon name="check" /></span>
                    <span className="check-text">{t(step.label)}</span>
                    {step.done ? <span className="visually-hidden">({t('status.done')})</span> : <Icon name="chevron-right" className="icon-go" />}
                  </Link>
                </li>
              ))}
            </ul>
          </Section>

          <Section
            id="recommended"
            title={t('dash.recommended.title')}
            lead={t('dash.recommended.lead')}
            actions={<Link href="/projects" className="link-arrow">{t('common.viewAll')}<Icon name="arrow-right" /></Link>}
          >
            {recommended.length === 0 ? (
              <p className="text-muted">{t('dash.recommended.empty')}</p>
            ) : (
              <ul className="rows">
                {recommended.map(({ project, match }) => (
                  <li key={project.id} className="row">
                    <span className="icon-tile" aria-hidden="true"><Icon name={CATEGORY_ICONS[project.category]} /></span>
                    <div className="row-main">
                      <p className="row-title">{loc(project.title, language)}</p>
                      <p className="row-meta">
                        {t(`pj.category.${project.category}`)} · {budgetLabel(project, t)} · {loc(project.duration, language)}
                      </p>
                      <div className="tags dash-tags">
                        {project.skills.map((skill) => (
                          <span key={skill} className={`tag${match.includes(skill) ? ' tag-match' : ''}`}>{skill}</span>
                        ))}
                      </div>
                    </div>
                    <div className="row-actions">
                      <Button href={`/projects?project=${project.id}`} variant="outline" size="sm">{t('dash.view')}</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section id="activity" title={t('dash.activity.title')} lead={t('common.sample')}>
            <ol className="dash-timeline">
              {ACTIVITY.map((event) => (
                <li key={event.id}>
                  <p>{loc(event.text, language)}</p>
                  <p className="dash-when">{loc(event.when, language)}</p>
                </li>
              ))}
            </ol>
          </Section>
        </div>

        <div className="stack">
          <Section id="active-projects" title={t('dash.active.title')}>
            {ACTIVE_PROJECTS.length === 0 ? (
              <p className="text-muted">{t('dash.active.empty')}</p>
            ) : (
              <ul className="rows">
                {ACTIVE_PROJECTS.map((item) => (
                  <li key={item.id} className="row">
                    <div className="row-main">
                      <div className="row-line">
                        <p className="row-title">{loc(item.title, language)}</p>
                        <StatusBadge status="inprogress" />
                      </div>
                      <p className="row-meta">{loc(item.client, language)} · {t('dash.active.due', { date: formatDate(item.due, language) })}</p>
                      <p className="row-text">{t('dash.active.next', { step: loc(item.next, language) })}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section
            id="applications"
            title={t('dash.apps.title')}
            actions={<Link href="/projects?tab=applications" className="link-arrow">{t('common.viewAll')}<Icon name="arrow-right" /></Link>}
          >
            {openApplications.length === 0 ? (
              <p className="text-muted">{t('dash.apps.empty')}</p>
            ) : (
              <ul className="rows">
                {openApplications.map((application) => {
                  const project = SAMPLE_PROJECTS.find((p) => p.id === application.projectId);
                  return (
                    <li key={application.id} className="row">
                      <div className="row-main">
                        <p className="row-title">{project ? loc(project.title, language) : application.projectId}</p>
                        <p className="row-meta">{t('dash.apps.applied', { date: formatDate(application.when, language) })}</p>
                      </div>
                      <StatusBadge status={application.status} />
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <section className="dash-credential" aria-labelledby="dash-credential-title">
            <div className="row-line">
              <span className="icon-tile" aria-hidden="true"><Icon name="qr" /></span>
              <h2 id="dash-credential-title" className="panel-title">{t('dash.credential.title')}</h2>
              <Badge tone="neutral">{t('common.sample')}</Badge>
            </div>
            <p className="dash-code" translate="no">{SAMPLE_REFERENCE}</p>
            <p className="dash-credential-text">{t('dash.credential.text')}</p>
            <p className="dash-credential-note"><Icon name="info" />{t('dash.credential.sample')}</p>
            <Button href="/trust" variant="outline" block>{t('dash.credential.open')}</Button>
          </section>
        </div>
      </div>
    </div>
  );
}
