import { VerifyEmailClient } from './verify-email-client';
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  return <VerifyEmailClient invalid={Boolean((await searchParams).error)} />;
}
