// Tasks, polls and files share the same registered workspace/meeting audience.
// Reuse one authorized stream per scope to avoid exhausting browser HTTP connections.
type Binding = { source: EventSource; listeners: Set<() => void> };
const bindings = new Map<string, Binding>();
export function subscribeArtifactEvents(url: string, listener: () => void) {
  let binding = bindings.get(url);
  if (!binding) {
    const source = new EventSource(url),
      listeners = new Set<() => void>();
    const changed = () => {
      for (const notify of listeners) notify();
    };
    source.onopen = changed;
    source.onmessage = changed;
    source.addEventListener('agenda.reconcile', changed);
    binding = { source, listeners };
    bindings.set(url, binding);
  }
  binding.listeners.add(listener);
  return () => {
    binding!.listeners.delete(listener);
    if (!binding!.listeners.size) {
      binding!.source.close();
      bindings.delete(url);
    }
  };
}
export function artifactEventsUrl(workspaceId: string, meetingId?: string, occurrenceId?: string) {
  return `/api/business/workspaces/${encodeURIComponent(workspaceId)}/tasks/events?${new URLSearchParams({ ...(meetingId ? { meetingId } : {}), ...(occurrenceId ? { occurrenceId } : {}) })}`;
}
