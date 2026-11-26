'use client';
import { useEffect, useSyncExternalStore } from 'react';

// Who is signed in, shared by every component that asks. The server decides (an HttpOnly cookie the page cannot read);
// this is only a copy for what to show. Pages that hold real data must still be protected on the server.
//   const { status, user, connected, devMail } = useSession();     status: 'loading' | 'ready'
const LOADING = { status: 'loading', user: null, connected: false, devMail: false };
let state = LOADING;
let pending = null;
const listeners = new Set();
const publish = (next) => { state = next; listeners.forEach((fn) => fn()); };
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function refreshSession() {
  pending ||= fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : { connected: false, user: null }))
    .catch(() => ({ connected: false, user: null }))
    .then((data) => {
      publish({ status: 'ready', user: data.user || null, connected: Boolean(data.connected), devMail: Boolean(data.devMail) });
      pending = null;
      return state;
    });
  return pending;
}

export const setSession = (user) => publish({ ...state, status: 'ready', connected: true, user });
export const clearSession = () => publish({ ...state, status: 'ready', user: null });

export function useSession() {
  const value = useSyncExternalStore(subscribe, () => state, () => LOADING);
  useEffect(() => { if (state.status === 'loading') refreshSession(); }, []);
  return value;
}
