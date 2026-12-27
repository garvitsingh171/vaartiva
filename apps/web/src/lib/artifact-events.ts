// Tasks, polls and files share the same registered workspace/meeting audience.
// Reuse one authorized stream per scope to avoid exhausting browser HTTP connections.
type Binding = { source: EventSource; listeners: Set<() => void> };
const bindings = new Map<string, Binding>();
export function subscribeArtifactEvents(url: string, listener: () => void) {
  // A details tab and a room can exhaust the same HTTP/1 connection pool.
  // In the dedicated room tasks, polls and files also reconcile periodically,
  // on visibility changes and online. Retain push updates on the details page.
  // Keep sockets available for admission, private replies and immediate actions.
  const navigation = performance.getEntriesByType('navigation')[0];
  if (
    location.pathname.startsWith('/meet/') &&
    navigation instanceof PerformanceNavigationTiming &&
    navigation.nextHopProtocol.startsWith('http/1') &&
    url.includes('/tasks/events?') &&
    new URL(url, location.origin).searchParams.has('meetingId')
  ) {
    window.addEventListener('focus', listener);
    return () => window.removeEventListener('focus', listener);
  }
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
