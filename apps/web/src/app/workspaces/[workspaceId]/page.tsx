import { WorkspaceExperience } from '../../../components/workspace-experience';

export default async function WorkspacePage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  return <WorkspaceExperience key={workspaceId} mode="detail" workspaceId={workspaceId} />;
}
