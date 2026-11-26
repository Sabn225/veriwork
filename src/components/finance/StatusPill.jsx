'use client';
import Badge from '../ui/Badge';
import { useLanguage } from '../../lib/LanguageContext';

// One look for every status in the money screens: label + icon + tone, never colour alone.
// Green (success / verified) appears ONLY for a fact the payment provider (or a second human reviewer) has confirmed.
// A payment that is requested, pending or merely authorised is never green; see the tables below.
const T = {
  project: {
    DRAFT: ['neutral', 'edit'], PENDING_FUNDING: ['pending', 'timer'], FUNDED: ['primary', 'check'], OPEN: ['primary', 'users'], IN_PROGRESS: ['primary', 'play'],
    ROUND_1_REVIEW: ['pending', 'list-checks'], ROUND_2_REVIEW: ['pending', 'list-checks'], FINAL_DELIVERY: ['primary', 'package'], UNDER_DISPUTE: ['danger', 'flag'],
    COMPLETED: ['primary', 'check-circle'], CANCELLED: ['neutral', 'x-circle'],
  },
  payment: {
    CREATED: ['neutral', 'clock'], PENDING: ['pending', 'timer'], CONFIRMED: ['success', 'check'], ALLOCATED: ['success', 'check'], PAYOUT_PENDING: ['success', 'check'],
    PROCESSING: ['pending', 'timer'], PAID: ['success', 'check'], FAILED: ['danger', 'x-circle'], REFUND_PENDING: ['pending', 'undo'], REFUNDED: ['neutral', 'undo'],
    DISPUTED: ['danger', 'flag'], NONE: ['neutral', 'clock'],
  },
  round: {
    NOT_STARTED: ['neutral', 'clock'], OPEN: ['primary', 'play'], SUBMISSION_CLOSED: ['pending', 'lock'], UNDER_REVIEW: ['pending', 'list-checks'], APPROVED: ['primary', 'check'],
    PAYOUT_PENDING: ['pending', 'clock'], PAYOUT_PROCESSING: ['pending', 'timer'], PAID: ['success', 'check'], DISPUTED: ['danger', 'flag'], CANCELLED: ['neutral', 'x-circle'],
  },
  payout: {
    PAYOUT_PENDING: ['neutral', 'clock'], PROCESSING: ['pending', 'timer'], PAID: ['success', 'check'], FAILED: ['danger', 'alert'], DISPUTED: ['pending', 'flag'], NONE: ['neutral', 'minus'],
  },
  allocation: { ALLOCATED: ['primary', 'trophy'], PAID: ['success', 'check'] },
  participant: {
    APPLIED: ['neutral', 'send'], ACCEPTED: ['primary', 'user-check'], DECLINED: ['neutral', 'x-circle'], WITHDRAWN: ['neutral', 'undo'], FINALIST: ['primary', 'star'],
    ELIMINATED: ['neutral', 'minus'], WINNER: ['primary', 'trophy'], FAILED_DELIVERY: ['danger', 'x-circle'],
  },
  submission: { SUBMITTED: ['pending', 'clock'], VALID: ['success', 'check'], INVALID: ['danger', 'x-circle'], REVISION_REQUESTED: ['pending', 'refresh'], SUPERSEDED: ['neutral', 'layers'] },
  evaluation: { VALID: ['success', 'check'], INVALID: ['danger', 'x-circle'], REVISION: ['pending', 'refresh'] },
  dispute: { OPEN: ['pending', 'flag'], RESOLVED: ['neutral', 'check'] },
  approval: { PENDING: ['pending', 'users'], APPROVED: ['success', 'check'], REJECTED: ['danger', 'x-circle'], EXPIRED: ['neutral', 'clock'] },
  refund: { REFUND_PENDING: ['pending', 'undo'], REFUNDED: ['success', 'check'], FAILED: ['danger', 'alert'], DISPUTED: ['pending', 'flag'] },
  record: { ISSUED: ['verified', 'verified'], PENDING_SIGNATURE: ['pending', 'pen-line'], REVOKED: ['danger', 'x-circle'] },
  destination: { UNVERIFIED: ['pending', 'clock'], VERIFIED: ['verified', 'check'], REJECTED: ['danger', 'x-circle'] },
  exception: { OPEN: ['danger', 'alert'], RESOLVED: ['neutral', 'check'] },
};

export default function StatusPill({ kind, status, simulated = false, className = '' }) {
  const { t } = useLanguage();
  const [tone, icon] = (T[kind] && T[kind][status]) || ['neutral', null];
  const label = t(`fin.status.${kind}.${status}`);
  // a green pill that rests on a simulated confirmation says so
  const note = simulated && (tone === 'success' || tone === 'verified');
  return (
    <Badge tone={tone} icon={icon} className={className} title={note ? t('fin.money.simulatedNote') : undefined}>
      {label}
      {note ? <span className="pill-sim"> · {t('fin.demo.tag')}</span> : null}
    </Badge>
  );
}
