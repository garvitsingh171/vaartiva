import { VerifyEmailClient } from './verify-email-client';

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; verified?: string; error?: string }>;
}) {
  const params = await searchParams;
  return (
    <VerifyEmailClient
      initialEmail={params.email || ''}
      invalid={Boolean(params.error)}
      verified={!params.error && params.verified === '1'}
    />
  );
}
