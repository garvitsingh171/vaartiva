import { randomUUID } from 'node:crypto';

export type AdmissionEvent = {
  id: string;
  type: string;
  occurredAt: string;
  meetingId: string;
  admissionId: string;
  status: string;
  version: number;
};
type Subscriber = (event: AdmissionEvent) => void;
const listeners = new Map<string, Set<Subscriber>>();

export function subscribeAdmission(key: string, listener: Subscriber): () => void {
  const set = listeners.get(key) ?? new Set<Subscriber>();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
    if (!set.size) listeners.delete(key);
  };
}

export function publishAdmissionEvent(
  input: Omit<AdmissionEvent, 'id' | 'occurredAt'> & {
    participantUserId?: string;
    participantGuestId?: string;
  },
): AdmissionEvent {
  const { participantUserId, participantGuestId, ...safe } = input;
  const event = { ...safe, id: randomUUID(), occurredAt: new Date().toISOString() };
  for (const key of [
    `host:${input.meetingId}`,
    ...(participantUserId ? [`user:${participantUserId}:${input.admissionId}`] : []),
    ...(participantGuestId ? [`guest:${participantGuestId}`] : []),
  ]) {
    for (const listener of listeners.get(key) ?? []) {
      try {
        listener(event);
      } catch {
        console.warn('Admission event delivery failed.');
      }
    }
  }
  return event;
}
