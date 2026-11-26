'use client';
import { useLanguage } from '../../../lib/LanguageContext';
import Alert from '../../ui/Alert';
import { Skeleton } from '../../ui/Skeleton';
import { Section } from '../../app/Common';
import { useFinanceQuery, useFormat } from '../hooks';
import '../employer/employer.css';

const short = (hash) => `${String(hash || '').slice(0, 10)}…`;

// The books, read-only: the integrity checks, the double-entry ledger and the audit trail. Both trails are append-only and hash-chained,
// so a past entry cannot be edited or removed without the chain check below failing.
export default function RecordsTab() {
  const { t } = useLanguage();
  const f = useFormat();
  const { data: inv } = useFinanceQuery('invariants', ({ engine, actor }) => engine.analytics.checkInvariants(actor));
  const { data: led } = useFinanceQuery('ledger-trail', ({ engine, actor }) => engine.views.ledger(actor, { limit: 20 }));
  const { data: aud } = useFinanceQuery('audit-trail', ({ engine, actor }) => engine.views.audit(actor, { limit: 20 }));
  return (
    <div className="fin-stack">
      <Section id="checks" title={t('fin.adm.rec.checks')} lead={t('fin.adm.rec.checksLead')}>
        {!inv ? <Skeleton height={60} radius="14px" /> : inv.ok ? (
          <Alert tone="success">{t('fin.adm.rec.allHold', { n: inv.checks.length })}</Alert>
        ) : (
          <Alert tone="danger">
            {t('fin.adm.rec.failed', { failed: inv.failed.length, n: inv.checks.length })}
            <ul className="fin-bullets">{inv.failed.slice(0, 8).map((c) => <li key={c.name}><span className="fin-code">{c.name}</span></li>)}</ul>
          </Alert>
        )}
      </Section>

      <Section id="ledger" title={t('fin.adm.rec.ledger')} lead={t('fin.adm.rec.ledgerLead')}>
        {!led ? <Skeleton height={140} radius="14px" /> : (
          <>
            <p className="fin-faint">{t('fin.adm.rec.chain', { total: led.total, state: led.verify.ok ? t('fin.adm.rec.chainOk') : t('fin.adm.rec.chainBroken') })}</p>
            <div className="table-wrap">
              <table className="table">
                <caption className="fin-sr">{t('fin.adm.rec.ledger')}</caption>
                <thead><tr><th scope="col">#</th><th scope="col">{t('fin.adm.rec.when')}</th><th scope="col">{t('fin.adm.rec.kind')}</th><th scope="col">{t('fin.adm.rec.memo')}</th><th scope="col" className="num">{t('fin.common.amount')}</th><th scope="col">{t('fin.adm.rec.hash')}</th></tr></thead>
                <tbody>
                  {led.entries.map((e) => (
                    <tr key={e.id}>
                      <td className="num">{e.seq}</td>
                      <td>{f.dateTime(e.createdAt)}</td>
                      <td><span className="fin-code">{e.kind}</span></td>
                      <td>{e.memo}</td>
                      <td className="num">{f.money(e.lines.filter((l) => l.side === 'DEBIT').reduce((s, l) => s + l.amount, 0))}</td>
                      <td><span className="fin-hash">{short(e.hash)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>

      <Section id="audit" title={t('fin.adm.rec.audit')} lead={t('fin.adm.rec.auditLead')}>
        {!aud ? <Skeleton height={140} radius="14px" /> : (
          <>
            <p className="fin-faint">{t('fin.adm.rec.chain', { total: aud.total, state: aud.verify.ok ? t('fin.adm.rec.chainOk') : t('fin.adm.rec.chainBroken') })}</p>
            <div className="table-wrap">
              <table className="table">
                <caption className="fin-sr">{t('fin.adm.rec.audit')}</caption>
                <thead><tr><th scope="col">#</th><th scope="col">{t('fin.adm.rec.when')}</th><th scope="col">{t('fin.adm.rec.who')}</th><th scope="col">{t('fin.adm.rec.action')}</th><th scope="col">{t('fin.adm.rec.entity')}</th><th scope="col">{t('fin.adm.rec.hash')}</th></tr></thead>
                <tbody>
                  {aud.entries.map((e) => (
                    <tr key={e.id}>
                      <td className="num">{e.seq}</td>
                      <td>{f.dateTime(e.at)}</td>
                      <td>{f.nameOf(e.actorId)} <span className="fin-faint">({e.actorRole})</span></td>
                      <td><span className="fin-code">{e.action}</span></td>
                      <td><span className="fin-code">{e.entity}</span></td>
                      <td><span className="fin-hash">{short(e.hash)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Section>
    </div>
  );
}
