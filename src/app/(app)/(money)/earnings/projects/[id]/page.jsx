'use client';
import WorkerProject from '../../../../../../components/finance/worker/WorkerProject';
import { usePageTitle } from '../../../../../../lib/usePageTitle';

export default function WorkerProjectRoute() {
  usePageTitle('fin.earn.project.pageTitle');
  return <WorkerProject />;
}
