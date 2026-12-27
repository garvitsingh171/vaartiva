import { MeetingLobby } from '../../../components/meeting-lobby';
export const metadata = { title: 'Meeting · Vaartiva' };
export default async function MeetingPage({
  params,
  searchParams,
}: {
  params: Promise<{ meetingId: string }>;
  searchParams: Promise<{ occurrence?: string | string[] }>;
}) {
  const { meetingId } = await params;
  const { occurrence } = await searchParams;
  const occurrenceId = typeof occurrence === 'string' ? occurrence : undefined;
  return (
    <MeetingLobby
      key={meetingId + ':' + (occurrenceId ?? '')}
      meetingId={meetingId}
      occurrenceId={occurrenceId}
    />
  );
}
