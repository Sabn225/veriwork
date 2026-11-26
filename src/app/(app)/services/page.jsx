'use client';
import { useState } from 'react';
import './services.css';
import Button from '../../../components/ui/Button';
import EmptyState from '../../../components/ui/EmptyState';
import Modal from '../../../components/ui/Modal';
import Tabs, { panelId, tabId } from '../../../components/ui/Tabs';
import { useToast } from '../../../components/ui/Toast';
import FormDialog from '../../../components/app/FormDialog';
import { Icon, PageHeader, StatusBadge } from '../../../components/app/Common';
import { useApp } from '../../../components/app/AppState';
import { useLanguage } from '../../../lib/LanguageContext';
import { loc } from '../../../lib/sampleApp';
import { usePageTitle } from '../../../lib/usePageTitle';

const FILTERS = ['all', 'active', 'paused'];
const AVAILABILITY = ['open', 'limited'];
const dollars = (amount) => `$${Number(amount).toLocaleString('en-US')}`;

export default function ServicesPage() {
  const { t, language } = useLanguage();
  usePageTitle('app.nav.services');
  const toast = useToast();
  const { state, dispatch } = useApp();
  const [filter, setFilter] = useState('all');
  const [editing, setEditing] = useState(null); // null | 'new' | a service
  const [deleting, setDeleting] = useState(null);

  const services = state.services;
  const counts = {
    all: services.length,
    active: services.filter((s) => s.status === 'active').length,
    paused: services.filter((s) => s.status === 'paused').length,
  };
  const shown = filter === 'all' ? services : services.filter((s) => s.status === filter);
  const tabs = FILTERS.map((id) => ({ id, label: t(`svc.tab.${id}`), count: counts[id] }));

  const fields = [
    { name: 'title', label: t('svc.field.title'), hint: t('svc.field.titleHint'), required: true, maxLength: 90 },
    { name: 'description', label: t('svc.field.description'), hint: t('svc.field.descriptionHint'), as: 'textarea', rows: 4, required: true, maxLength: 500 },
    { name: 'skills', label: t('svc.field.skills'), hint: t('svc.field.skillsHint'), optional: true, maxLength: 120 },
    { name: 'price', label: t('svc.field.price'), type: 'number', inputMode: 'numeric', min: 1, step: 1, required: true, validate: (v) => (Number(v) >= 1 ? null : t('svc.err.price')) },
    { name: 'deliveryDays', label: t('svc.field.delivery'), type: 'number', inputMode: 'numeric', min: 1, step: 1, required: true, validate: (v) => (Number.isInteger(Number(v)) && Number(v) >= 1 ? null : t('svc.err.delivery')) },
    { name: 'availability', label: t('svc.field.availability'), as: 'select', options: AVAILABILITY.map((id) => ({ value: id, label: t(`svc.availability.${id}`) })) },
  ];
  const isNew = editing === 'new';
  const initial = editing && !isNew
    ? {
      title: loc(editing.title, language),
      description: loc(editing.description, language),
      skills: editing.skills.join(', '),
      price: String(editing.price),
      deliveryDays: String(editing.deliveryDays),
      availability: editing.availability,
    }
    : { availability: 'open' };

  const save = (values) => {
    const item = {
      title: values.title,
      description: values.description,
      skills: values.skills.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 8),
      price: Number(values.price),
      deliveryDays: Number(values.deliveryDays),
      availability: values.availability || 'open',
    };
    if (isNew) {
      dispatch({ type: 'add', list: 'services', item: { ...item, status: 'active', portfolio: [] } });
      toast.success(t('svc.toast.added'));
    } else {
      dispatch({ type: 'update', list: 'services', id: editing.id, patch: item });
      toast.success(t('svc.toast.updated'));
    }
  };

  const toggle = (service) => {
    const next = service.status === 'active' ? 'paused' : 'active';
    dispatch({ type: 'update', list: 'services', id: service.id, patch: { status: next } });
    toast.info(next === 'paused' ? t('svc.toast.paused') : t('svc.toast.resumed'));
  };

  const confirmDelete = () => {
    dispatch({ type: 'remove', list: 'services', id: deleting.id });
    toast.info(t('svc.toast.deleted'));
    setDeleting(null);
  };

  return (
    <div className="app-page">
      <PageHeader
        title={t('svc.title')}
        lead={t('svc.lead')}
        actions={<Button icon="plus" onClick={() => setEditing('new')}>{t('svc.add')}</Button>}
      />

      <p className="hint-box"><Icon name="info" />{t('svc.sampleNote')}</p>

      {services.length === 0 ? (
        <EmptyState as="h2" icon="package" title={t('svc.empty.title')} text={t('svc.empty.text')} actions={<Button icon="plus" onClick={() => setEditing('new')}>{t('svc.add')}</Button>} />
      ) : (
        <>
          <Tabs idPrefix="svc" label={t('svc.views')} tabs={tabs} value={filter} onChange={setFilter} variant="pill" />
          <div role="tabpanel" id={panelId('svc', filter)} aria-labelledby={tabId('svc', filter)} tabIndex={-1} className="stack">
            <p className="svc-count" role="status">{shown.length === 1 ? t('svc.countOne') : t('svc.count', { count: shown.length })}</p>
            {shown.length === 0 ? (
              <EmptyState as="h2" icon={filter === 'paused' ? 'timer' : 'package'} title={t(`svc.empty${filter === 'paused' ? 'Paused' : 'Active'}.title`)} text={t(`svc.empty${filter === 'paused' ? 'Paused' : 'Active'}.text`)} />
            ) : (
              <ul className="svc-grid">
                {shown.map((service) => {
                  const title = loc(service.title, language);
                  const paused = service.status === 'paused';
                  return (
                    <li key={service.id}>
                      <article className="svc-card" data-paused={paused || undefined}>
                        <div className="svc-head">
                          <h2 className="svc-title">{title}</h2>
                          <StatusBadge status={service.status} />
                        </div>
                        <p className="svc-desc">{loc(service.description, language)}</p>
                        {service.skills.length > 0 ? (
                          <div className="tags">{service.skills.map((skill) => <span key={skill} className="tag">{skill}</span>)}</div>
                        ) : null}
                        <ul className="svc-facts">
                          <li><Icon name="banknote" /><strong>{t('svc.from', { price: dollars(service.price) })}</strong></li>
                          <li><Icon name="clock" />{service.deliveryDays === 1 ? t('svc.deliveryOne') : t('svc.delivery', { count: service.deliveryDays })}</li>
                          <li><Icon name={service.availability === 'open' ? 'check-circle' : 'hourglass'} />{t(`svc.availability.${service.availability}`)}</li>
                          {service.portfolio.length > 0 ? <li><Icon name="folder" />{t('svc.portfolio', { count: service.portfolio.length })}</li> : null}
                        </ul>
                        <div className="svc-actions">
                          <Button variant="outline" size="sm" icon="edit" onClick={() => setEditing(service)} aria-label={`${t('svc.edit')}: ${title}`}>{t('svc.edit')}</Button>
                          <Button variant="ghost" size="sm" icon={paused ? 'play' : 'timer'} onClick={() => toggle(service)} aria-label={`${paused ? t('svc.resume') : t('svc.pause')}: ${title}`}>{paused ? t('svc.resume') : t('svc.pause')}</Button>
                          <Button variant="ghost" size="sm" iconOnly icon="trash" className="svc-delete" onClick={() => setDeleting(service)} aria-label={`${t('svc.delete')}: ${title}`} title={t('svc.delete')} />
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}

      <FormDialog
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={isNew ? t('svc.dialog.addTitle') : t('svc.dialog.editTitle')}
        description={isNew ? t('svc.dialog.addText') : t('svc.dialog.editText')}
        fields={fields}
        initial={initial}
        submitLabel={isNew ? t('svc.add') : t('common.save')}
        onSubmit={save}
      />

      <Modal
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        role="alertdialog"
        size="sm"
        title={t('svc.deleteTitle')}
        description={deleting ? t('svc.deleteText', { title: loc(deleting.title, language) }) : undefined}
        footer={(
          <>
            <Button variant="ghost" onClick={() => setDeleting(null)} data-autofocus>{t('common.cancel')}</Button>
            <Button variant="danger" onClick={confirmDelete}>{t('svc.deleteConfirm')}</Button>
          </>
        )}
      />
    </div>
  );
}
