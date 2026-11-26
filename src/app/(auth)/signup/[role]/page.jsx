import { notFound } from 'next/navigation';
import SignupForm from '../../../../components/auth/SignupForm';
import { ROLES } from '../../../../lib/accounts/rules';

export const generateStaticParams = () => ROLES.map((role) => ({ role }));

export default async function Page({ params }) {
  const { role } = await params;
  if (!ROLES.includes(role)) notFound();
  return <SignupForm role={role} />;
}
