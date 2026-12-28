import type { components } from '@vaartiva/contracts/business-api';
import { accountRequest, businessRequest } from './account-api';

export type Workspace = components['schemas']['Workspace'];
export type WorkspaceList = components['schemas']['WorkspaceList'];
export type WorkspaceAiSettings = components['schemas']['WorkspaceAiSettings'];
export type WorkspaceAiPatch = components['schemas']['WorkspaceAiPatch'];

export function getWorkspaceAiSettings(id: string, signal?: AbortSignal) {
  return businessRequest<WorkspaceAiSettings>(`${base}/${encodeURIComponent(id)}/settings/ai`, {
    signal,
  });
}

export function saveWorkspaceAiSettings(id: string, patch: WorkspaceAiPatch) {
  return businessRequest<WorkspaceAiSettings>(`${base}/${encodeURIComponent(id)}/settings/ai`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
}

export function getWorkspaceAiHistory(id: string, signal?: AbortSignal) {
  return businessRequest<components['schemas']['WorkspaceAiHistory']>(
    `${base}/${encodeURIComponent(id)}/settings/ai/history`,
    { signal },
  );
}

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

export function rememberWorkspace(userId: string, workspaceId: string) {
  try {
    localStorage.setItem(selectedWorkspaceKey(userId), workspaceId);
  } catch {
    // The URL remains usable even if the browser disallows saved preferences.
  }
}

export function restoreSelectedWorkspace(
  userId: string,
  workspaces: Workspace[],
): Workspace | undefined {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(selectedWorkspaceKey(userId));
  } catch {
    // Fall back to an accessible personal workspace.
  }
  return (
    workspaces.find((workspace) => workspace.id === stored) ??
    workspaces.find((workspace) => workspace.type === 'PERSONAL') ??
    workspaces[0]
  );
}
