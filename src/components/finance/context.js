'use client';
import { createContext, useContext } from 'react';

// What every money screen can read:
//   const { engine, actor, roleKey, role, directory, now, version, status } = useFinance();
//   engine     the real finance engine running in this tab (engine.<module>.<command>(actor, input))
//   actor      who the demo is currently showing (a fixed demo person per role)
//   directory  { id: { id, name, role } } for showing a name next to an opaque id
//   now        the demo clock, in ms, as of the last refresh
//   version    changes whenever anything in the demo changed: queries reload on it
export const FinanceContext = createContext(null);

export function useFinance() {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance() must be used inside <FinanceProvider>');
  return ctx;
}
