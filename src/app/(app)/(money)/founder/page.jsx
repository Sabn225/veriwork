'use client';
import FounderDashboard from '../../../../components/finance/founder/FounderDashboard';
import { usePageTitle } from '../../../../lib/usePageTitle';

export default function FounderRoute() {
  usePageTitle('fin.fnd.pageTitle');
  return <FounderDashboard />;
}
