'use client';
import { useCallback } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

// The URL is the single source of truth for a page's filters (?q=, ?category=, ?tab= …), so filtered views can be shared,
// bookmarked and survive reloads. Writes use history.replaceState, which Next.js keeps in sync with useSearchParams:
// no navigation, no refetch, no extra history entries.
//
//   const [params, setParams] = useUrlParams();
//   params.get('tab')              read
//   setParams({ tab: 'saved', q: '' })   set; an empty value removes the parameter
//
// Pages that call this must render inside <Suspense> (Next requirement for useSearchParams).
export function useUrlParams() {
  const params = useSearchParams();
  const pathname = usePathname();
  const setParams = useCallback((patch) => {
    const next = new URLSearchParams(window.location.search);
    Object.entries(patch).forEach(([key, value]) => {
      if (value === undefined || value === null || value === '') next.delete(key);
      else next.set(key, value);
    });
    const qs = next.toString();
    // First argument must be null (or your own state): passing history.state back in carries Next's internal marker and makes
    // the router ignore the call, so useSearchParams would never update.
    window.history.replaceState(null, '', `${pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
  }, [pathname]);
  return [params, setParams];
}
