'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import Icon from './ui/Icon';
import Button from './ui/Button';
import Modal from './ui/Modal';
import SearchBox from './ui/SearchBox';
import EmptyState from './ui/EmptyState';
import { useLanguage } from '../lib/LanguageContext';
import { CATEGORY_ICONS, PROJECT_CATEGORIES, SAMPLE_PROJECTS, budgetLabel, fold, pick } from './landing/data';

// Featured projects: search + category chips filter the sample listings, "Details" opens a dialog, applying needs an account.
// The data is illustrative (lib/sampleProjects.js) and the section says so. "View all projects" carries the current filters to /projects.
export default function ProjectExplorer() {
  const { t, language } = useLanguage();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [openId, setOpenId] = useState(null);

  const results = useMemo(() => {
    const q = fold(query.trim());
    return SAMPLE_PROJECTS.filter((p) => {
      if (category !== 'all' && p.category !== category) return false;
      if (!q) return true;
      return fold([pick(p.title, language), pick(p.summary, language), ...p.skills].join(' ')).includes(q);
    });
  }, [query, category, language]);

  const selected = SAMPLE_PROJECTS.find((p) => p.id === openId) || null;
  const filtered = query.trim() !== '' || category !== 'all';
  const clear = () => { setQuery(''); setCategory('all'); };

  const params = new URLSearchParams();
  if (query.trim()) params.set('q', query.trim());
  if (category !== 'all') params.set('category', category);
  const viewAll = params.toString() ? `/projects?${params.toString()}` : '/projects';

  return (
    <section className="lp-section" id="projects" aria-labelledby="projects-title">
      <div className="container">
        <header className="lp-head lp-head-stack">
          <h2 id="projects-title" className="section-title">{t('projects.title')}</h2>
          <p className="section-lead">{t('projects.lead')}</p>
        </header>

        <div className="lp-toolbar">
          <div className="lp-toolbar-search">
            <SearchBox
              variant="field"
              value={query}
              onChange={setQuery}
              onSubmit={() => {}}
              placeholder={t('projects.search')}
              label={t('projects.searchLabel')}
            />
          </div>
          <div className="chips" role="group" aria-label={t('projects.category')}>
            {['all', ...PROJECT_CATEGORIES].map((c) => (
              <button key={c} type="button" className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>
                {c !== 'all' ? <Icon name={CATEGORY_ICONS[c]} /> : null}
                {t(`cat.${c}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="lp-meta">
          <p className="lp-count" aria-live="polite">{results.length} {t('projects.count')}</p>
          <p className="lp-note"><Icon name="info" />{t('projects.sample')}</p>
        </div>

        {results.length === 0 ? (
          <EmptyState
            icon="search"
            title={t('projects.empty')}
            actions={filtered ? <Button variant="secondary" size="sm" onClick={clear}>{t('projects.clear')}</Button> : null}
          />
        ) : (
          <ul className="lp-proj-grid">
            {results.map((p) => (
              <li key={p.id} className="lp-proj">
                <div className="lp-proj-top">
                  <span className="icon-tile" aria-hidden="true"><Icon name={CATEGORY_ICONS[p.category]} /></span>
                  <p className="lp-proj-cat">{t(`cat.${p.category}`)} · {pick(p.duration, language)}</p>
                </div>
                <h3 className="lp-proj-title">{pick(p.title, language)}</h3>
                <p className="lp-proj-sum">{pick(p.summary, language)}</p>
                <ul className="tags">
                  {p.skills.map((s) => <li key={s} className="tag">{s}</li>)}
                </ul>
                <div className="lp-proj-foot">
                  <p className="lp-proj-budget">
                    <strong>{budgetLabel(p)}</strong>
                    <span>{p.budget.unit === 'hour' ? t('projects.hourly') : t('projects.fixed')}</span>
                  </p>
                  <button
                    type="button"
                    className="btn btn-soft btn-sm btn-pill"
                    aria-haspopup="dialog"
                    aria-label={t('projects.detailsFor', { title: pick(p.title, language) })}
                    onClick={() => setOpenId(p.id)}
                  >
                    {t('projects.details')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="lp-more">
          <Link className="btn btn-secondary btn-pill" href={viewAll}>
            {t('projects.viewAll')}
            <Icon name="arrow-right" />
          </Link>
        </div>
      </div>

      {selected && (
        <Modal
          open
          onClose={() => setOpenId(null)}
          title={pick(selected.title, language)}
          description={`${t(`cat.${selected.category}`)} · ${pick(selected.duration, language)}`}
          footer={(
            <>
              <Button variant="secondary" onClick={() => setOpenId(null)}>{t('ui.close')}</Button>
              <Button href="/signup" variant="primary">{t('projects.apply')}</Button>
            </>
          )}
        >
          <div className="lp-detail">
            <p>{pick(selected.detail, language)}</p>
            <dl className="lp-facts">
              <div><dt>{t('projects.budget')}</dt><dd>{budgetLabel(selected)} · {selected.budget.unit === 'hour' ? t('projects.hourly') : t('projects.fixed')}</dd></div>
              <div><dt>{t('projects.duration')}</dt><dd>{pick(selected.duration, language)}</dd></div>
              <div><dt>{t('projects.skills')}</dt><dd>{selected.skills.join(', ')}</dd></div>
            </dl>
            <p className="lp-detail-note"><Icon name="shield-check" />{t('projects.applyNote')}</p>
            <p className="lp-note"><Icon name="info" />{t('projects.sample')}</p>
          </div>
        </Modal>
      )}
    </section>
  );
}
