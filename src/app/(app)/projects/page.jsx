'use client';
import { Suspense, useRef, useState } from 'react';
import './projects.css';
import Badge from '../../../components/ui/Badge';
import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import Modal from '../../../components/ui/Modal';
import { SkeletonCard } from '../../../components/ui/Skeleton';
import Tabs from '../../../components/ui/Tabs';
import { panelId, tabId } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/Toast';
import Field from '../../../components/Field';
import { Icon, PageHeader, StatusBadge, fold, formatDate } from '../../../components/app/Common';
import { todayISO, useApp } from '../../../components/app/AppState';
import { CATEGORY_ICONS, budgetLabel, budgetMid, matchedSkills } from '../../../components/app/projectUtils';
import { useUrlParams } from '../../../components/app/useUrlParams';
import { useLanguage } from '../../../lib/LanguageContext';
import { loc } from '../../../lib/sampleApp';
import { PROJECT_CATEGORIES, SAMPLE_PROJECTS } from '../../../lib/sampleProjects';
import { usePageTitle } from '../../../lib/usePageTitle';

const TABS = ['browse', 'saved', 'applications'];
const SORTS = ['match', 'budgetHigh', 'budgetLow', 'title'];

export default function ProjectsPage() {
  return (
    <Suspense fallback={<ProjectsSkeleton />}>
      <ProjectsView />
    </Suspense>
  );
}

function ProjectsSkeleton() {
  const { t } = useLanguage();
  return (
    <div className="app-page" aria-busy="true" aria-label={t('pj.loading')}>
      <PageHeader title={t('pj.title')} lead={t('pj.lead')} />
      <div className="pj-grid">
        <SkeletonCard lines={3} />
        <SkeletonCard lines={3} />
        <SkeletonCard lines={3} />
      </div>
    </div>
  );
}

function ProjectsView() {
  const { t, language } = useLanguage();
  usePageTitle('app.nav.projects');
  const toast = useToast();
  const { state, dispatch } = useApp();
  const [params, setParams] = useUrlParams();

  // Committed filters live in the URL; only the text box keeps a local draft so typing stays instant.
  const urlQuery = params.get('q') || '';
  const category = PROJECT_CATEGORIES.includes(params.get('category')) ? params.get('category') : '';
  const sort = SORTS.includes(params.get('sort')) ? params.get('sort') : 'match';
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'browse';
  const openId = params.get('project');

  const [draft, setDraft] = useState(urlQuery);
  const [seenQuery, setSeenQuery] = useState(urlQuery);
  if (urlQuery !== seenQuery) { // the URL changed: follow it, unless it is just our own debounced write coming back
    setSeenQuery(urlQuery);
    if (urlQuery !== draft.trim()) setDraft(urlQuery);
  }
  const debounce = useRef(null);
  const onSearch = (event) => {
    const value = event.target.value;
    setDraft(value);
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => setParams({ q: value.trim() }), 250);
  };

  const [withdrawing, setWithdrawing] = useState(null);

  const activeApplication = (projectId) => state.applications.find((a) => a.projectId === projectId && a.status !== 'withdrawn');
  const isSaved = (id) => state.saved.includes(id);

  const terms = fold(draft).split(/\s+/).filter(Boolean);
  const rows = SAMPLE_PROJECTS
    .map((project) => ({ project, match: matchedSkills(project, state.skills) }))
    .filter(({ project }) => {
      if (category && project.category !== category) return false;
      if (tab === 'saved' && !isSaved(project.id)) return false;
      if (!terms.length) return true;
      const haystack = fold([
        loc(project.title, language), loc(project.summary, language), loc(project.detail, language),
        project.skills.join(' '), t(`pj.category.${project.category}`),
      ].join(' '));
      return terms.every((term) => haystack.includes(term));
    });
  rows.sort((a, b) => {
    if (sort === 'budgetHigh') return budgetMid(b.project) - budgetMid(a.project);
    if (sort === 'budgetLow') return budgetMid(a.project) - budgetMid(b.project);
    if (sort === 'title') return loc(a.project.title, language).localeCompare(loc(b.project.title, language), language);
    return b.match.length - a.match.length;
  });

  const filtered = Boolean(category || terms.length);
  const clearFilters = () => { clearTimeout(debounce.current); setDraft(''); setParams({ q: '', category: '' }); };

  const toggleSave = (project) => {
    const saved = isSaved(project.id);
    dispatch({ type: 'toggleSaved', id: project.id });
    toast.info(saved ? t('pj.toast.unsaved') : t('pj.toast.saved'));
  };

  const applyTo = (project, note) => {
    dispatch({ type: 'apply', projectId: project.id, when: todayISO(), note });
    dispatch({ type: 'notify', item: { kind: 'application', title: t('pj.notify.title'), text: t('pj.notify.text', { title: loc(project.title, language) }), when: t('common.justNow'), href: '/projects?tab=applications' } });
    toast.success(t('pj.toast.applied'));
  };

  const withdraw = () => {
    dispatch({ type: 'withdraw', id: withdrawing.id });
    toast.info(t('pj.toast.withdrawn'));
    setWithdrawing(null);
  };

  const openProject = SAMPLE_PROJECTS.find((p) => p.id === openId);
  const openDetails = (project) => setParams({ project: project.id });
  const closeDetails = () => setParams({ project: '' });

  const savedCount = state.saved.length;
  const applicationCount = state.applications.length;
  const tabs = [
    { id: 'browse', label: t('pj.tab.browse'), icon: 'search' },
    { id: 'saved', label: t('pj.tab.saved'), icon: 'bookmark', count: savedCount },
    { id: 'applications', label: t('pj.tab.applications'), icon: 'send', count: applicationCount },
  ];

  return (
    <div className="app-page">
      <PageHeader title={t('pj.title')} lead={t('pj.lead')} />

      <p className="hint-box"><Icon name="info" />{t('pj.sampleNote')}</p>

      <Tabs idPrefix="pj" label={t('pj.views')} tabs={tabs} value={tab} onChange={(id) => setParams({ tab: id === 'browse' ? '' : id })} variant="pill" />

      <div role="tabpanel" id={panelId('pj', tab)} aria-labelledby={tabId('pj', tab)} tabIndex={-1} className="stack">
        {tab !== 'applications' && (
          <div className="pj-toolbar">
            <div className="search-field pj-search">
              <Icon name="search" />
              <input type="search" value={draft} onChange={onSearch} placeholder={t('pj.searchPlaceholder')} aria-label={t('pj.search')} autoComplete="off" />
            </div>
            <label className="pj-sort">
              <span>{t('pj.sort')}</span>
              <select className="control control-sm" value={sort} onChange={(e) => setParams({ sort: e.target.value === 'match' ? '' : e.target.value })}>
                {SORTS.map((id) => <option key={id} value={id}>{t(`pj.sort.${id}`)}</option>)}
              </select>
            </label>
            <div className="chips pj-chips" role="group" aria-label={t('pj.categories')}>
              <button type="button" className="chip" aria-pressed={!category} onClick={() => setParams({ category: '' })}>{t('pj.category.all')}</button>
              {PROJECT_CATEGORIES.map((id) => (
                <button key={id} type="button" className="chip" aria-pressed={category === id} onClick={() => setParams({ category: category === id ? '' : id })}>
                  <Icon name={CATEGORY_ICONS[id]} />{t(`pj.category.${id}`)}
                </button>
              ))}
            </div>
          </div>
        )}

        {tab === 'applications' ? (
          <ApplicationList
            applications={state.applications}
            onOpen={openDetails}
            onWithdraw={setWithdrawing}
            empty={(
              <EmptyState as="h2" icon="send" title={t('pj.emptyApps.title')} text={t('pj.emptyApps.text')} actions={<Button onClick={() => setParams({ tab: '' })}>{t('pj.browse')}</Button>} />
            )}
          />
        ) : (
          <>
            <p className="pj-count" role="status">{t('pj.results', { count: rows.length })}</p>
            {rows.length === 0 ? (
              tab === 'saved' && !filtered ? (
                <EmptyState as="h2" icon="bookmark" title={t('pj.emptySaved.title')} text={t('pj.emptySaved.text')} actions={<Button onClick={() => setParams({ tab: '' })}>{t('pj.browse')}</Button>} />
              ) : (
                <EmptyState as="h2" icon="search" title={t('pj.empty.title')} text={t('pj.empty.text')} actions={<Button variant="outline" onClick={clearFilters}>{t('pj.clear')}</Button>} />
              )
            ) : (
              <ul className="pj-grid">
                {rows.map(({ project, match }) => (
                  <li key={project.id}>
                    <ProjectCard
                      project={project}
                      match={match}
                      saved={isSaved(project.id)}
                      applied={Boolean(activeApplication(project.id))}
                      onSave={() => toggleSave(project)}
                      onDetails={() => openDetails(project)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>

      {openId && !openProject ? <p className="hint-box"><Icon name="info" />{t('pj.notFound')}</p> : null}
      {openProject ? (
        <ProjectDialog
          project={openProject}
          match={matchedSkills(openProject, state.skills)}
          application={activeApplication(openProject.id)}
          onClose={closeDetails}
          onApply={(note) => applyTo(openProject, note)}
          onWithdraw={setWithdrawing}
        />
      ) : null}

      <Modal
        open={Boolean(withdrawing)}
        onClose={() => setWithdrawing(null)}
        role="alertdialog"
        size="sm"
        title={t('pj.withdrawTitle')}
        description={t('pj.withdrawText')}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setWithdrawing(null)} data-autofocus>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={withdraw}>{t('pj.withdraw')}</Button>
          </>
        )}
      />
    </div>
  );
}

function ProjectCard({ project, match, saved, applied, onSave, onDetails }) {
  const { t, language } = useLanguage();
  const title = loc(project.title, language);
  return (
    <article className="pj-card">
      <div className="pj-card-top">
        <span className="icon-tile" aria-hidden="true"><Icon name={CATEGORY_ICONS[project.category]} /></span>
        <div className="pj-card-kind">
          <span className="pj-card-cat">{t(`pj.category.${project.category}`)}</span>
          <span className="pj-card-pricing">{project.budget.unit === 'hour' ? t('pj.hourly') : t('pj.fixedPrice')}</span>
        </div>
        <button
          type="button"
          className="icon-btn icon-btn-sm pj-save"
          aria-pressed={saved}
          aria-label={`${saved ? t('pj.unsave') : t('pj.save')}: ${title}`}
          onClick={onSave}
        >
          <Icon name="bookmark" filled={saved} />
        </button>
      </div>
      <h2 className="pj-card-title">{title}</h2>
      <p className="pj-card-summary">{loc(project.summary, language)}</p>
      <div className="tags">
        {project.skills.map((skill) => (
          <span key={skill} className={`tag${match.includes(skill) ? ' tag-match' : ''}`}>{skill}</span>
        ))}
      </div>
      {match.length > 0 ? (
        <p className="pj-match"><Icon name="sparkles" />{match.length === 1 ? t('pj.matchOne') : t('pj.matchCount', { count: match.length })}</p>
      ) : null}
      <div className="pj-card-foot">
        <div className="pj-card-facts">
          <span className="pj-budget">{budgetLabel(project, t)}</span>
          <span className="pj-duration"><Icon name="clock" />{loc(project.duration, language)}</span>
        </div>
        <div className="pj-card-actions">
          <Button variant="outline" size="sm" onClick={onDetails} aria-label={`${t('pj.details')}: ${title}`}>{t('pj.details')}</Button>
          {applied ? <Badge tone="verified" icon="check">{t('pj.applied')}</Badge> : (
            <Button size="sm" onClick={onDetails} aria-label={`${t('pj.apply')}: ${title}`}>{t('pj.apply')}</Button>
          )}
        </div>
      </div>
    </article>
  );
}

function ApplicationList({ applications, onOpen, onWithdraw, empty }) {
  const { t, language } = useLanguage();
  if (applications.length === 0) return empty;
  return (
    <section className="panel" aria-label={t('pj.tab.applications')}>
      <ul className="rows">
        {applications.map((application) => {
          const project = SAMPLE_PROJECTS.find((p) => p.id === application.projectId);
          if (!project) return null;
          const title = loc(project.title, language);
          return (
            <li key={application.id} className="row" data-muted={application.status === 'withdrawn' || undefined}>
              <span className="icon-tile" aria-hidden="true"><Icon name={CATEGORY_ICONS[project.category]} /></span>
              <div className="row-main">
                <div className="row-line">
                  <p className="row-title">{title}</p>
                  <StatusBadge status={application.status} />
                </div>
                <p className="row-meta">{t(`pj.category.${project.category}`)} · {budgetLabel(project, t)} · {t('pj.appliedOn', { date: formatDate(application.when, language) })}</p>
                {application.note ? <p className="row-text">“{application.note}”</p> : null}
              </div>
              <div className="row-actions">
                <Button variant="outline" size="sm" onClick={() => onOpen(project)} aria-label={`${t('pj.details')}: ${title}`}>{t('pj.details')}</Button>
                {application.status !== 'withdrawn' ? (
                  <Button variant="ghost" size="sm" onClick={() => onWithdraw(application)} aria-label={`${t('pj.withdraw')}: ${title}`}>{t('pj.withdraw')}</Button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Mounted only while open, so the note field starts empty every time.
function ProjectDialog({ project, match, application, onClose, onApply, onWithdraw }) {
  const { t, language } = useLanguage();
  const [note, setNote] = useState('');
  const submit = (event) => {
    event.preventDefault();
    onApply(note.trim());
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={loc(project.title, language)}
      description={`${t(`pj.category.${project.category}`)} · ${project.budget.unit === 'hour' ? t('pj.hourly') : t('pj.fixedPrice')}`}
      onSubmit={application ? undefined : submit}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('ui.close')}</Button>
          {application ? (
            <Button variant="danger-outline" onClick={() => { onClose(); onWithdraw(application); }}>{t('pj.withdraw')}</Button>
          ) : (
            <Button type="submit" icon="send">{t('pj.send')}</Button>
          )}
        </>
      )}
    >
      <div className="stack-sm">
        <dl className="pj-facts">
          <div><dt>{t('pj.budget')}</dt><dd>{budgetLabel(project, t)}</dd></div>
          <div><dt>{t('pj.duration')}</dt><dd>{loc(project.duration, language)}</dd></div>
        </dl>
        <div>
          <h3 className="pj-dialog-h">{t('pj.about')}</h3>
          <p className="pj-dialog-text">{loc(project.summary, language)} {loc(project.detail, language)}</p>
        </div>
        <div>
          <h3 className="pj-dialog-h">{t('pj.skills')}</h3>
          <div className="tags">
            {project.skills.map((skill) => <span key={skill} className={`tag${match.includes(skill) ? ' tag-match' : ''}`}>{skill}</span>)}
          </div>
        </div>
        {application ? (
          <p className="hint-box"><Icon name="check-circle" />{t('pj.appliedOn', { date: formatDate(application.when, language) })} · <StatusBadge status={application.status} /></p>
        ) : (
          <>
            <p className="pj-dialog-text">{t('pj.applyText')}</p>
            <Field as="textarea" rows={4} label={t('pj.note')} hint={t('pj.noteHint')} placeholder={t('pj.notePlaceholder')} value={note} onChange={(e) => setNote(e.target.value)} maxLength={400} controlProps={{ 'data-autofocus': true }} />
          </>
        )}
      </div>
    </Modal>
  );
}
