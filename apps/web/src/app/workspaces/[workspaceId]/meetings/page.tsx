import { MeetingDirectory } from '../../../../components/meeting-directory';

export default async function WorkspaceMeetingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceId } = await params;
  const query = await searchParams;
  const search = typeof query.search === 'string' ? query.search.slice(0, 120) : '';
  const scope =
    typeof query.scope === 'string' &&
    ['all', 'upcoming', 'active', 'previous'].includes(query.scope)
      ? (query.scope as 'all' | 'upcoming' | 'active' | 'previous')
      : 'all';
  const sort = query.sort === 'oldest' ? 'oldest' : 'newest';
  const cursor =
    typeof query.cursor === 'string' && /^[0-9a-f-]{36}$/i.test(query.cursor) ? query.cursor : null;
  return (
    <MeetingDirectory
      key={`${workspaceId}:${search}:${scope}:${sort}:${cursor ?? ''}`}
      workspaceId={workspaceId}
      initial={{ search, scope, sort, cursor }}
    />
  );
}
