'use client';
import { useId, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import * as session from '../../lib/finance/demo/session';
import { DEMO_ROLES } from '../../lib/finance/demo/runtime';
import { useLanguage } from '../../lib/LanguageContext';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Icon from '../ui/Icon';
import { useToast } from '../ui/Toast';
import { ROLE_HOME, areaAllows } from './areas';
import { useFinance } from './context';
import { localeOf } from '../../lib/languages';

const BANK_MODES = ['AUTO', 'PROCESSING', 'MANUAL', 'FAIL_NEXT'];

// The strip above every money screen. It says, in words, what is simulated; it lets a visitor become any role, move the demo clock and
// steer the pretend bank; and it can start the story again. A real deployment has none of this: the engine behind it is the same.
export default function DemoBar() {
  const { t, language } = useLanguage();
  const { status, roleKey, now } = useFinance();
  const router = useRouter();
  const pathname = usePathname() || '';
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const panelId = useId();
  const ready = status === 'ready';
  const date = now != null ? new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : localeOf(language), { dateStyle: 'medium' }).format(now) : '–';
  const bank = ready ? session.payoutBehaviour() : 'AUTO';

  const chooseRole = (key) => {
    session.setRole(key);
    if (!areaAllows(pathname, key)) router.push(ROLE_HOME[key]);          // a worker does not stay on the employer's page: go to where that role starts
  };
  const move = async (days) => {
    setBusy(true);
    try {
      await session.advanceDays(days);
      toast.info(t('fin.demo.clockMoved', { days }));
    } finally { setBusy(false); }
  };
  const chooseBank = async (mode) => {
    await session.setPayoutBehaviour(mode);
    toast.info(t('fin.demo.bankSet', { mode: t(`fin.demo.bank.${mode}`) }));
  };
  const restart = async () => {
    setBusy(true);
    try {
      await session.reset();
      router.push(ROLE_HOME[roleKey]);
      toast.success(t('fin.demo.resetDone'));
    } finally { setBusy(false); }
  };

  return (
    <section className="demo-bar" aria-label={t('fin.demo.title')}>
      <div className="demo-row">
        <Badge tone="pending" icon="info">{t('fin.demo.title')}</Badge>
        <label className="demo-field">
          <span className="demo-field-label">{t('fin.demo.viewAs')}</span>
          <select className="control control-sm demo-select" value={roleKey} disabled={!ready} onChange={(e) => chooseRole(e.target.value)}>
            {DEMO_ROLES.map((r) => <option key={r.key} value={r.key}>{t(r.label)}</option>)}
          </select>
        </label>
        <p className="demo-date">
          <Icon name="calendar" />
          <span className="demo-date-label">{t('fin.demo.date')}</span>
          <strong>{date}</strong>
        </p>
        <Button
          variant="ghost" size="sm" icon="settings" iconEnd={open ? 'chevron-up' : 'chevron-down'} className="demo-toggle"
          aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}
        >
          {t('fin.demo.controls')}
        </Button>
      </div>
      <p className="demo-note">{t('fin.demo.honest')}</p>
      {open ? (
        <div id={panelId} className="demo-panel">
          <div className="demo-group">
            <p className="demo-group-title">{t('fin.demo.advance')}</p>
            <div className="demo-actions">
              <Button size="sm" variant="outline" icon="timer" disabled={!ready} loading={busy} onClick={() => move(1)}>{t('fin.demo.plusDay')}</Button>
              <Button size="sm" variant="outline" icon="timer" disabled={!ready} loading={busy} onClick={() => move(7)}>{t('fin.demo.plusWeek')}</Button>
            </div>
            <p className="demo-hint">{t('fin.demo.clockNote')}</p>
          </div>
          <div className="demo-group">
            <label className="demo-group-title" htmlFor={`${panelId}-bank`}>{t('fin.demo.bank')}</label>
            <select id={`${panelId}-bank`} className="control control-sm" value={bank} disabled={!ready} onChange={(e) => chooseBank(e.target.value)}>
              {BANK_MODES.map((mode) => <option key={mode} value={mode}>{t(`fin.demo.bank.${mode}`)}</option>)}
            </select>
          </div>
          <div className="demo-group">
            <Button size="sm" variant="danger-outline" icon="refresh" disabled={!ready} loading={busy} onClick={restart}>{t('fin.demo.reset')}</Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
