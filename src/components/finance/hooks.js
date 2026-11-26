'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TRANSLATIONS } from '../../lib/dictionary';
import { useLanguage } from '../../lib/LanguageContext';
import { refresh } from '../../lib/finance/demo/session';
import { DAY_MS } from '../../lib/finance/clock';
import { bpsToPercent, formatAmount } from '../../lib/finance/money';
import { useToast } from '../ui/Toast';
import { useFinance } from './context';
import { localeOf } from '../../lib/languages';

// Reads from the engine and keeps the screen current. `fn({ engine, actor, rt })` runs again whenever anything in the demo changes or the
// role changes. While it reloads, the previous answer stays on screen (no flicker); a different `key` or role starts from nothing.
//   const { data, error, loading } = useFinanceQuery(`workspace:${id}`, ({ engine, actor }) => engine.views.workspace(actor, id));
export function useFinanceQuery(key, fn, { enabled = true } = {}) {
  const { engine, actor, rt, roleKey, version } = useFinance();
  const fnRef = useRef(fn);
  useEffect(() => { fnRef.current = fn; });                  // declared first, so the query below always sees the latest function
  const [result, setResult] = useState(null);
  const scope = `${roleKey}|${key}`;
  const token = `${scope}|${version}`;
  useEffect(() => {
    if (!engine || !actor || !enabled) return undefined;
    let live = true;
    Promise.resolve()
      .then(() => fnRef.current({ engine, actor, rt }))
      .then(
        (data) => { if (live) setResult({ scope, token, data, error: null }); },
        (error) => { if (live) setResult({ scope, token, data: null, error }); },
      );
    return () => { live = false; };
  }, [engine, actor, rt, scope, token, enabled]);
  const current = result && result.scope === scope ? result : null;
  return { data: current ? current.data : null, error: current ? current.error : null, loading: !result || result.token !== token };
}

// The price while the employer types. The ENGINE works it out (the fee rule in force for this employer and category, the charge of the chosen payment
// method, tax, the three round pools): the screen only asks, so the number shown is the number that will be locked. The last answer stays on screen
// while the next one is worked out. `roundBps` may be null (the split is not valid yet): the fee does not depend on it.
//   const { quote, feeRule, pending, error } = useLiveQuote({ talentBudget, category, roundBps, providerId });
export function useLiveQuote({ talentBudget, category = null, roundBps = null, providerId = null }) {
  const { engine, actor, version } = useFinance();
  const usable = Number.isSafeInteger(talentBudget) && talentBudget > 0;
  const bpsKey = roundBps ? roundBps.join('-') : '';
  const bps = useMemo(() => (bpsKey ? bpsKey.split('-').map(Number) : null), [bpsKey]);
  const actorId = actor ? actor.id : '';
  const key = `${talentBudget}|${category || ''}|${bpsKey}|${providerId || ''}|${actorId}|${version}`;
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!engine || !actor || !usable) return undefined;
    let live = true;
    Promise.resolve()
      .then(() => engine.previewQuote({ talentBudget, category: category || null, employerId: actor.role === 'employer' ? actor.id : null, providerId: providerId || null, roundBps: bps }))
      .then((out) => { if (live) setState({ key, out, error: null }); }, (error) => { if (live) setState({ key, out: null, error }); });
    return () => { live = false; };
  }, [engine, actor, usable, talentBudget, category, bps, providerId, key]);
  if (!usable) return { quote: null, feeRule: null, pending: false, error: null };
  return { quote: state?.out?.quote || null, feeRule: state?.out?.feeRule || null, pending: !state || state.key !== key, error: state && state.key === key ? state.error : null };
}

// The words a person reads when a command is refused: the translated message for the error code, else the engine's own message.
export function errorMessage(t, error) {
  const code = error && error.code;
  if (code && TRANSLATIONS.en[`fin.err.${code}`]) return t(`fin.err.${code}`);
  return (error && error.message) || t('fin.err.UNKNOWN');
}

// Runs one command for a button: busy state, a toast for success, a readable toast for refusal. Nothing throws into the page.
//   const { run, busy } = useFinanceAction();
//   const out = await run(({ engine, actor }) => engine.participation.apply(actor, {...}), { success: t(KEY) });   // out.ok, out.result
export function useFinanceAction() {
  const { engine, actor, rt } = useFinance();
  const { t } = useLanguage();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn, { success = null, silent = false } = {}) => {
    setBusy(true);
    try {
      const result = await fn({ engine, actor, rt });
      if (success) toast.success(success);
      return { ok: true, result };
    } catch (error) {
      const message = errorMessage(t, error);
      if (!silent) toast.error(message);
      return { ok: false, error, message };
    } finally {
      setBusy(false);
      refresh();
    }
  }, [engine, actor, rt, t, toast]);
  return { run, busy };
}

// Names, dates and money in the language of the page.
export function useFormat() {
  const { language, t } = useLanguage();
  const { directory, now } = useFinance();
  return useMemo(() => {
    const locale = language === 'en' ? 'en-GB' : localeOf(language);
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    const time = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const asMs = (v) => (typeof v === 'number' ? v : Date.parse(v));
    return {
      language,
      money: (amount, currency = 'VND') => formatAmount(amount, currency, language),
      pct: (bps) => `${bpsToPercent(bps)}%`,
      date: (v) => (v ? day.format(asMs(v)) : '–'),
      dateTime: (v) => (v ? time.format(asMs(v)) : '–'),
      nameOf: (id) => (directory && directory[id] ? directory[id].name : id),
      // "3 day(s) left" / "Passed", measured on the demo clock
      remaining: (v) => {
        if (!v || now == null) return '';
        const ms = asMs(v) - now;
        if (ms <= 0) return t('fin.common.passed');
        return ms < DAY_MS ? t('fin.common.hoursLeft', { n: Math.max(1, Math.ceil(ms / 3_600_000)) }) : t('fin.common.daysLeft', { n: Math.ceil(ms / DAY_MS) });
      },
    };
  }, [language, directory, now, t]);
}
