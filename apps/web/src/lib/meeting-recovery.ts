/** One owner for business recovery; media and document transports keep their SDK owners. */
export function retryDelay(attempt: number, random = Math.random): number | null {
  return attempt >= 5 ? null : Math.round(Math.min(8000, 500 * 2 ** attempt) * (0.5 + random()));
}

export function isTerminalAccess(status: number): boolean {
  return [401, 403, 404, 409, 410].includes(status);
}

export async function recoverMeetingAccess(
  operation: () => Promise<number>,
  signal: AbortSignal,
  wait: (milliseconds: number, signal: AbortSignal) => Promise<void> = abortableDelay,
): Promise<'ready' | 'revoked' | 'replaced' | 'exhausted' | 'cancelled'> {
  const started = Date.now();
  const report = (event: string, retryCount: number) =>
    console.info(JSON.stringify({ event, retryCount, durationMs: Date.now() - started }));
  for (let attempt = 0; !signal.aborted; attempt++) {
    let status = 0;
    try {
      status = await operation();
    } catch {
      if (signal.aborted) return 'cancelled';
    }
    if (signal.aborted) return 'cancelled';
    if (status >= 200 && status < 300) {
      if (attempt > 0) report('meeting.recovery.completed', attempt);
      return 'ready';
    }
    if (isTerminalAccess(status)) {
      report('meeting.recovery.terminal', attempt);
      return status === 409 ? 'replaced' : 'revoked';
    }
    if (attempt === 0) report('meeting.recovery.started', 0);
    const delay = retryDelay(attempt);
    if (delay === null) {
      report('meeting.recovery.exhausted', attempt);
      return 'exhausted';
    }
    try {
      await wait(delay, signal);
    } catch {
      return 'cancelled';
    }
  }
  return 'cancelled';
}

function abortableDelay(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });
}
