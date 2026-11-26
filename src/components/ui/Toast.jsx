'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Icon from './Icon';
import { useLanguage } from '../../lib/LanguageContext';

const ToastContext = createContext(null);
const TONE_ICON = { success: 'check', error: 'alert', warning: 'alert', info: 'info' };
const MAX_VISIBLE = 3;

function ToastItem({ item, onDismiss }) {
  const { t } = useLanguage();
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!item.duration || paused) return undefined;
    const timer = setTimeout(() => onDismiss(item.id), item.duration);
    return () => clearTimeout(timer);
  }, [item.duration, item.id, onDismiss, paused]);

  return (
    <div
      className="toast"
      data-tone={item.tone}
      role={item.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-icon" aria-hidden="true"><Icon name={TONE_ICON[item.tone] || 'info'} /></span>
      <div className="toast-body">
        {item.title ? <p className="toast-title">{item.title}</p> : null}
        {item.message ? <p className="toast-msg">{item.message}</p> : null}
      </div>
      <button type="button" className="icon-btn icon-btn-sm toast-close" aria-label={t('ui.dismiss')} onClick={() => onDismiss(item.id)}>
        <Icon name="close" />
      </button>
    </div>
  );
}

// Mounted once in app/layout.jsx (components/Providers.jsx), so every area can raise a toast.
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const counter = useRef(0);

  const dismiss = useCallback((id) => setItems((list) => list.filter((x) => x.id !== id)), []);
  const push = useCallback((options) => {
    counter.current += 1;
    const id = counter.current;
    setItems((list) => [...list.slice(-(MAX_VISIBLE - 1)), { id, tone: 'info', duration: 5000, ...options }]);
    return id;
  }, []);

  // toast.success('Saved')  ·  toast.error(msg, { title })  ·  toast.show({ tone, title, message, duration })  ·  toast.dismiss(id)
  const api = useMemo(() => ({
    show: (options) => push(typeof options === 'string' ? { message: options } : options),
    success: (message, extra) => push({ tone: 'success', message, ...extra }),
    error: (message, extra) => push({ tone: 'error', message, duration: 7000, ...extra }),
    warning: (message, extra) => push({ tone: 'warning', message, ...extra }),
    info: (message, extra) => push({ tone: 'info', message, ...extra }),
    dismiss,
  }), [push, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      {items.length > 0 && (
        <div className="toast-region">
          {items.map((item) => <ToastItem key={item.id} item={item} onDismiss={dismiss} />)}
        </div>
      )}
    </ToastContext.Provider>
  );
}

const NOOP = { show: () => 0, success: () => 0, error: () => 0, warning: () => 0, info: () => 0, dismiss: () => {} };

// const toast = useToast();  toast.success('Saved in this preview.')
export function useToast() {
  return useContext(ToastContext) || NOOP;
}
