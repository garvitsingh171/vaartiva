export type TaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'CANCELED';
export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
export const taskStatuses: readonly TaskStatus[];
export const taskPriorities: readonly TaskPriority[];
export const taskTransitions: Record<TaskStatus, readonly TaskStatus[]>;
export interface Task {
  id: string;
  workspaceId: string;
  meetingId: string | null;
  occurrenceId: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  creatorMembershipId: string;
  assigneeMembershipId: string | null;
  assignee: { id: string; name: string; active: boolean } | null;
  decisionId: string | null;
  agendaItemId: string | null;
  position: number;
  revision: number;
  dueAt: string | null;
  completedAt: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  capabilities: { update: boolean; manage: boolean; transition: boolean };
}
export interface TaskPage {
  tasks: Task[];
  nextOffset: number | null;
  counts: Record<TaskStatus, number>;
  capabilities: { create: boolean; manage: boolean };
  members: { id: string; name: string }[];
  myMembershipId: string;
}
