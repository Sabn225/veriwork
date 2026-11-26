'use client';
import AdminFinance from '../../../../../components/finance/admin/AdminFinance';
import { usePageTitle } from '../../../../../lib/usePageTitle';

export default function AdminFinanceRoute() {
  usePageTitle('fin.adm.pageTitle');
  return <AdminFinance />;
}
