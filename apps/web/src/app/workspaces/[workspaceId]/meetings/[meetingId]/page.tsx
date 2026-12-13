import { MeetingDetail } from '../../../../../components/meeting-detail';

export default async function WorkspaceMeetingPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string; meetingId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceId, meetingId } = await params;
  const query = await searchParams;
  const occurrenceId = typeof query.occurrence === 'string' ? query.occurrence : undefined;
  const returnParams = new URLSearchParams();
  for (const key of ['search', 'scope', 'sort', 'cursor']) {
    if (typeof query[key] === 'string') returnParams.set(key, query[key]);
  }
  return (
    <MeetingDetail
      key={`${workspaceId}:${meetingId}:${occurrenceId ?? ''}`}
      workspaceId={workspaceId}
      meetingId={meetingId}
      occurrenceId={occurrenceId}
      transcriptTarget={
        typeof query.transcriptSession === 'string' &&
        typeof query.transcriptSegment === 'string' &&
        typeof query.transcriptRevision === 'string' &&
        /^[1-9]\d{0,2}$/.test(query.transcriptRevision)
          ? {
              sessionId: query.transcriptSession,
              segmentId: query.transcriptSegment,
              revision: Number(query.transcriptRevision),
            }
          : undefined
      }
      returnQuery={returnParams.size ? `?${returnParams}` : ''}
    />
  );
}
