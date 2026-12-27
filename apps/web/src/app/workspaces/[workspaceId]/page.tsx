import { WorkspaceExperience } from '../../../components/workspace-experience';

export default async function WorkspacePage({
  params,
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  const { view } = await searchParams;
  const section = view === 'collaboration' || view === 'knowledge' ? view : 'home';
  return (
    <WorkspaceExperience
      key={workspaceId}
      mode="detail"
      section={section}
      workspaceId={workspaceId}
    />
  );
}
