import { randomUUID } from 'node:crypto';

export type AgendaEvent = {
  id: string;
  type:
    | 'agenda.item.created'
    | 'agenda.item.updated'
    | 'agenda.item.deleted'
    | 'agenda.reordered'
    | 'notes.restored'
    | 'notes.checkpoint'
    | 'decision.changed'
    | 'task.changed'
    | 'poll.changed'
    | 'file.changed'
    | 'comment.changed'
    | 'meeting.scope.ended';
  occurredAt: string;
  meetingId: string;
  occurrenceId: string | null;
  revision: number;
  itemId?: string;
};

type Subscriber = (event: AgendaEvent) => void;
const listeners = new Map<string, Set<Subscriber>>();

export function agendaEventKey(meetingId: string, occurrenceId?: string | null) {
  return `agenda:${meetingId}:${occurrenceId ?? 'meeting'}`;
}

export function subscribeAgenda(key: string, listener: Subscriber): () => void {
  const set = listeners.get(key) ?? new Set<Subscriber>();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(key);
  };
}

export function publishAgendaEvent(input: Omit<AgendaEvent, 'id' | 'occurredAt'>): AgendaEvent {
  const event = { ...input, id: randomUUID(), occurredAt: new Date().toISOString() };
  for (const listener of listeners.get(agendaEventKey(event.meetingId, event.occurrenceId)) ?? []) {
    try {
      listener(event);
    } catch {
      console.warn('Agenda event delivery failed.');
    }
  }
  return event;
}
