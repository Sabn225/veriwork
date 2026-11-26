'use client';
import { Suspense } from 'react';
import ProjectWizard from '../../../../../components/finance/employer/ProjectWizard';
import { usePageTitle } from '../../../../../lib/usePageTitle';

// The five-step project wizard. `?draft=<id>` carries on with a saved draft. useSearchParams needs a Suspense boundary above it.
export default function NewProjectPage() {
  usePageTitle('fin.emp.wizard.title');
  return (
    <Suspense fallback={null}>
      <ProjectWizard />
    </Suspense>
  );
}
