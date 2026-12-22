import { IntegrationManagement } from '../../../../components/integration-management';
import { WorkspaceExperience } from '../../../../components/workspace-experience';

export default async function WorkspaceSettingsPage({
  params,
}: {
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  return (
    <>
      <WorkspaceExperience key={workspaceId} mode="settings" workspaceId={workspaceId} />
      <IntegrationManagement key={`integrations-${workspaceId}`} workspaceId={workspaceId} />
    </>
  );
}
