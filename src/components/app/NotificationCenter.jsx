'use client';
import Link from 'next/link';
import Dropdown from '../ui/Dropdown';
import Icon from '../ui/Icon';
import { useLanguage } from '../../lib/LanguageContext';
import { loc } from '../../lib/sampleApp';
import { useApp } from './AppState';

const KIND_ICON = { verification: 'shield-check', application: 'send', match: 'sparkles', tip: 'lightbulb', system: 'info' };

// Bell in the header with a panel of recent notifications. They are sample items held in AppState: reading them,
// "mark all as read" and clearing the list work; nothing is sent to or received from a server.
export default function NotificationCenter() {
  const { t, language } = useLanguage();
  const { state, dispatch, counts } = useApp();
  const list = state.notifications;
  const unread = counts.unread;

  return (
    <Dropdown
      align="end"
      role="disclosure"
      panelClassName="notif-panel"
      trigger={({ props }) => (
        <button
          {...props}
          type="button"
          className="icon-btn app-bell"
          aria-label={unread ? t('app.notif.buttonUnread', { count: unread }) : t('app.notifications')}
        >
          <Icon name="bell" />
          {unread > 0 ? <span className="bell-dot" aria-hidden="true">{unread > 9 ? '9+' : unread}</span> : null}
        </button>
      )}
    >
      {() => (
        <div className="notif">
          <div className="notif-head">
            <h2 className="notif-title">{t('app.notifications')}</h2>
            <button type="button" className="text-link notif-markall" disabled={unread === 0} onClick={() => dispatch({ type: 'notifReadAll' })}>
              {t('app.notif.markAll')}
            </button>
          </div>
          {list.length === 0 ? (
            <div className="notif-empty">
              <Icon name="bell" />
              <p>{t('app.notif.empty')}</p>
            </div>
          ) : (
            <ul className="notif-list">
              {list.map((n) => (
                <li key={n.id}>
                  <Link
                    href={n.href || '/dashboard'}
                    className="notif-item"
                    data-unread={!n.read || undefined}
                    onClick={() => dispatch({ type: 'notifRead', id: n.id })}
                  >
                    <span className="notif-icon" data-kind={n.kind} aria-hidden="true"><Icon name={KIND_ICON[n.kind] || 'info'} /></span>
                    <span className="notif-copy">
                      <span className="notif-item-title">{loc(n.title, language)}</span>
                      <span className="notif-item-text">{loc(n.text, language)}</span>
                      <span className="notif-when">{loc(n.when, language)}</span>
                    </span>
                    {!n.read ? <span className="notif-unread"><span className="visually-hidden">{t('app.notif.unread')}</span></span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <div className="notif-foot">
            <span className="notif-note"><Icon name="info" />{t('app.notif.sample')}</span>
            <div className="notif-foot-actions">
              {list.length > 0 ? (
                <button type="button" className="text-link" onClick={() => dispatch({ type: 'notifClear' })}>{t('app.notif.clear')}</button>
              ) : null}
              <Link href="/settings?tab=notifications" className="text-link">{t('app.notif.settings')}</Link>
            </div>
          </div>
        </div>
      )}
    </Dropdown>
  );
}
