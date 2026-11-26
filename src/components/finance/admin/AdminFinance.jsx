'use client';
import { useState } from 'react';
import { useLanguage } from '../../../lib/LanguageContext';
import Tabs, { panelId, tabId } from '../../ui/Tabs';
import { PageHeader } from '../../app/Common';
import OperationsTab from './OperationsTab';
import PoliciesTab from './PoliciesTab';
import RecordsTab from './RecordsTab';
import '../employer/employer.css';

// The Financial Control Panel: the rules in force, the work that needs a person, and the books. Every action is checked again by the engine
// (role, second reviewer, amounts); the buttons only ask. In this demo the engine runs in the browser with a simulated payment provider.
export default function AdminFinance() {
  const { t } = useLanguage();
  const [tab, setTab] = useState('operations');
  const tabs = [
    { id: 'operations', label: t('fin.adm.tab.operations'), icon: 'shield-check' },
    { id: 'policies', label: t('fin.adm.tab.policies'), icon: 'file' },
    { id: 'records', label: t('fin.adm.tab.records'), icon: 'list-checks' },
  ];
  return (
    <div className="app-page">
      <PageHeader eyebrow={t('fin.adm.eyebrow')} title={t('fin.adm.title')} lead={t('fin.adm.lead')} />
      <Tabs idPrefix="adm" label={t('fin.adm.tabs')} tabs={tabs} value={tab} onChange={setTab} variant="pill" />
      <div role="tabpanel" id={panelId('adm', tab)} aria-labelledby={tabId('adm', tab)} tabIndex={0}>
        {tab === 'operations' ? <OperationsTab /> : tab === 'policies' ? <PoliciesTab /> : <RecordsTab />}
      </div>
    </div>
  );
}
