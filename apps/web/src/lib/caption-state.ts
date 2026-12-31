import type { components } from '@vaartiva/contracts/business-api';
export type FinalCaption = components['schemas']['CaptureStoredEvent'];
export type PartialCaption = components['schemas']['CaptionPartial'];
export function orderedTranscript(events: FinalCaption[]) {
  const unique = new Map(events.map((e) => [e.id, e]));
  return [...unique.values()].sort(
    (a, b) =>
      Date.parse(a.startedAt ?? a.createdAt) - Date.parse(b.startedAt ?? b.createdAt) ||
      a.id.localeCompare(b.id),
  );
}
export function ownCaptionDraft(events: FinalCaption[], identity: string, now: number) {
  if (!/^[ra]_/.test(identity)) return null;
  const latest = orderedTranscript(events.filter((event) => event.identity === identity)).at(-1);
  if (!latest || latest.kind !== 'FINAL' || !latest.endedAt || !latest.text) return null;
  const age = now - Date.parse(latest.endedAt);
  const text = latest.text.trim();
  return age >= 0 && age <= 12000 && text && Array.from(text).length <= 2000
    ? { text, expiresAt: Date.parse(latest.endedAt) + 12000 }
    : null;
}
export function reconcileCaptions(
  previous: PartialCaption[],
  incoming: PartialCaption[],
  finals: FinalCaption[],
  now: number,
) {
  const done = new Set(finals.filter((e) => e.kind === 'FINAL').map((e) => e.id));
  const old = new Map(previous.map((p) => [`${p.streamId}:${p.id}`, p]));
  return incoming
    .filter((p) => !done.has(p.id) && Date.parse(p.expiresAt) > now)
    .map((p) => {
      const prior = old.get(`${p.streamId}:${p.id}`);
      return prior && prior.revision > p.revision ? prior : p;
    })
    .slice(-96);
}
export function transcriptTime(time: string | null, origin: string | null) {
  if (!time || !origin) return 'Time unavailable';
  const seconds = Math.max(0, Math.floor((Date.parse(time) - Date.parse(origin)) / 1000));
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

type CaptureStatus = components['schemas']['CaptureStatus'];
const activityText: Record<NonNullable<CaptureStatus['captureActivity']>, string> = {
  CONNECTING: 'Connecting to the transcription service…',
  WAITING_FOR_AUDIO: 'Waiting for an eligible, unmuted microphone.',
  RECONNECTING: 'Transcription interrupted. Reconnecting…',
  PROVIDER_BILLING: 'Speech provider billing is unavailable. Contact your administrator.',
  PROVIDER_AUTHORIZATION:
    'Speech provider access was denied. Ask an administrator to check the credentials.',
  PROVIDER_RATE_LIMIT: 'Speech provider rate limit reached. Waiting before retrying.',
  PROVIDER_FAILURE: 'The speech provider could not process audio.',
  USAGE_LIMIT: 'The approved transcription usage limit has been reached.',
  CAPACITY_LIMIT: 'Transcription capacity reached. Waiting for a free stream.',
  RETRY_REQUIRED: 'Transcription stopped. A host can retry in Meeting privacy.',
  UNCONFIRMED:
    'The transcription worker has not confirmed this request. A host can retry in Meeting privacy.',
};

export function captureStatusText(status: CaptureStatus) {
  const reasons = new Set(status.unavailableReasons);
  if (reasons.has('OPERATOR_APPROVAL_REQUIRED'))
    return 'Transcription approval is missing or expired. Contact your administrator.';
  if (reasons.has('WORKSPACE_DISABLED')) return 'Transcription is off in workspace settings.';
  if (reasons.has('PROVIDER_NOT_CONFIGURED')) return 'Speech provider credentials are missing.';
  if (reasons.has('PROVIDER_MISMATCH'))
    return 'The speech provider differs from the approved provider.';
  if (reasons.has('REGIONAL_VALIDATION_REQUIRED'))
    return 'Speech provider region and privacy settings need verification.';
  if (reasons.has('WORKER_UNAVAILABLE')) return 'The transcription service is unreachable.';
  if (reasons.has('RUNTIME_DISABLED'))
    return 'The transcription service is disabled for this deployment.';
  if (!status.providerAvailable) return 'Transcription provider is unavailable.';
  if (!status.requested) return 'A host can request transcription in Meeting privacy.';
  if (status.roomConsentReady === false || status.state !== 'ACTIVE') {
    if (reasons.has('PARTICIPANT_CONSENT_REQUIRED'))
      return 'Review your transcription consent in Meeting privacy.';
    if (status.roomConsentReady === false)
      return 'Waiting for whole-room consent and eligible participants.';
  }
  if (status.state === 'ACTIVE')
    return 'Live transcription is active. Listening to eligible microphones.';
  if (status.captureActivity) return activityText[status.captureActivity];
  if (status.interruption === 'CAPACITY_LIMIT')
    return 'Transcription capacity or usage limit reached.';
  if (status.interruption === 'TEMPORARILY_INTERRUPTED')
    return 'Transcription was temporarily interrupted.';
  return 'Waiting for eligible audio.';
}
