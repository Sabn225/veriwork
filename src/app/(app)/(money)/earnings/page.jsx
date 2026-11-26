'use client';
import EarningsPage from '../../../../components/finance/worker/EarningsPage';
import { usePageTitle } from '../../../../lib/usePageTitle';

export default function WorkerEarningsRoute() {
  usePageTitle('fin.earn.pageTitle');
  return <EarningsPage />;
}
