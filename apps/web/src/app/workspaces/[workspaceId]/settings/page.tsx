import { WorkspaceExperience } from '../../../../components/workspace-experience';

export default async function WorkspaceSettingsPage({
  params,
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
  params: Promise<{ workspaceId: string }>;
}) {
  const { workspaceId } = await params;
  const { view } = await searchParams;
  const section = view === 'integrations' ? 'integrations' : view === 'ai' ? 'ai' : 'home';
  return (
    <WorkspaceExperience
      key={workspaceId}
      mode="settings"
      section={section}
      workspaceId={workspaceId}
    />
  );
}
