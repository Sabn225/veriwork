'use client';
import ProjectRoom from '../../../../../../components/finance/employer/ProjectRoom';
import { usePageTitle } from '../../../../../../lib/usePageTitle';

export default function EmployerProjectPage() {
  usePageTitle('fin.emp.room.pageTitle');
  return <ProjectRoom />;
}
