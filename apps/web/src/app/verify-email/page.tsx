import { VerifyEmailClient } from './verify-email-client';

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; verified?: string }>;
}) {
  const params = await searchParams;
  return <VerifyEmailClient initialEmail={params.email || ''} verified={params.verified === '1'} />;
}
