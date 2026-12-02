import type { components } from '@vaartiva/contracts/business-api';
import { accountRequest, businessRequest } from './account-api';

export type Workspace = components['schemas']['Workspace'];
export type WorkspaceList = components['schemas']['WorkspaceList'];

const base = '/api/business/workspaces';

export function initializePersonalWorkspace() {
  return accountRequest<Workspace>('/workspaces/initialize', { method: 'POST' });
}

export async function listAllWorkspaces(): Promise<Workspace[]> {
  const workspaces: Workspace[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?limit=100&cursor=${encodeURIComponent(cursor)}` : '?limit=100';
    const page: WorkspaceList = await businessRequest<WorkspaceList>(`${base}${query}`);
    workspaces.push(...page.workspaces);
    cursor = page.nextCursor;
  } while (cursor);
  return workspaces;
}

export function getWorkspace(id: string) {
  return businessRequest<Workspace>(`${base}/${encodeURIComponent(id)}`);
}

export function saveWorkspaceName(id: string, name: string) {
  return businessRequest<Workspace>(`${base}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function createOrganization(name: string) {
  return businessRequest<Workspace>(base, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
}

export function selectedWorkspaceKey(userId: string) {
  return `vaartiva-selected-workspace:v1:${userId}`;
}

export function restoreSelectedWorkspace(
  userId: string,
  workspaces: Workspace[],
): Workspace | undefined {
  const stored = localStorage.getItem(selectedWorkspaceKey(userId));
  return (
    workspaces.find((workspace) => workspace.id === stored) ??
    workspaces.find((workspace) => workspace.type === 'PERSONAL') ??
    workspaces[0]
  );
}
