import type {
  ExternalArtifactRef,
  ExternalMeetingRef,
} from '@vaartiva/contracts/integration-lifecycle';
import { ProductivityOAuth } from './productivity-oauth.js';
import type { ProductivitySecret } from './productivity-contracts.js';
import type { ExternalMeetingAdapter } from './external-meetings.js';
import { providerJson, record, string } from './provider-http.js';
import { ActionFailure } from './execution-policy.js';
export function meetName(
  value: unknown,
  kind: 'space' | 'occurrence' | 'transcript' | 'recording',
) {
  const name = string(value, 200),
    token = '[-A-Za-z0-9_]{1,100}';
  const pattern =
    kind === 'space'
      ? `^spaces/${token}$`
      : kind === 'occurrence'
        ? `^conferenceRecords/${token}$`
        : `^conferenceRecords/${token}/${kind === 'transcript' ? 'transcripts' : 'recordings'}/${token}$`;
  if (!new RegExp(pattern).test(name)) throw new ActionFailure('VALIDATION');
  return name;
}
function time(value: unknown) {
  const t = string(value, 50);
  if (!Number.isFinite(Date.parse(t))) throw new ActionFailure('PERMANENT');
  return t;
}
export class GoogleMeetAdapter extends ProductivityOAuth implements ExternalMeetingAdapter {
  readonly provider = 'google-meet' as const;
  private headers(secret: ProductivitySecret) {
    return { Authorization: `Bearer ${secret.accessToken}` };
  }
  private async get(secret: ProductivitySecret, path: string, signal: AbortSignal) {
    return record(
      await providerJson(this.transport, `https://meet.googleapis.com/v2/${path}`, {
        headers: this.headers(secret),
        signal,
      }),
    );
  }
  async space(secret: ProductivitySecret, name: string, signal: AbortSignal) {
    const selected = meetName(name, 'space'),
      space = await this.get(secret, selected, signal),
      canonical = meetName(space.name, 'space');
    // A meeting-code alias may resolve to a canonical provider space; never infer an internal meeting.
    return { id: canonical };
  }
  async occurrence(
    secret: ProductivitySecret,
    connectionId: string,
    name: string,
    spaceId: string,
    signal: AbortSignal,
  ): Promise<ExternalMeetingRef> {
    const selected = meetName(name, 'occurrence'),
      r = await this.get(secret, selected, signal);
    if (r.name !== selected || r.space !== spaceId || !r.endTime)
      throw new ActionFailure('AUTHORIZATION');
    const startTime = time(r.startTime),
      endTime = time(r.endTime);
    if (Date.parse(startTime) > Date.parse(endTime) || Date.parse(endTime) > Date.now())
      throw new ActionFailure('AUTHORIZATION');
    return {
      schemaVersion: 1,
      provider: 'google-meet',
      connectionId,
      spaceId,
      occurrenceId: selected,
      title: `Completed conference ${selected.split('/')[1]}`,
      startTime,
      endTime,
    };
  }
  async completed(
    secret: ProductivitySecret,
    connectionId: string,
    spaceId: string,
    pageToken: string | undefined,
    signal: AbortSignal,
  ) {
    const space = await this.space(secret, spaceId, signal),
      url = new URL('https://meet.googleapis.com/v2/conferenceRecords');
    url.searchParams.set('pageSize', '100');
    url.searchParams.set('filter', `space.name = "${space.id}"`);
    if (pageToken) url.searchParams.set('pageToken', string(pageToken, 500));
    const r = record(
      await providerJson(this.transport, url.toString(), { headers: this.headers(secret), signal }),
    );
    if (
      !Array.isArray(r.conferenceRecords ?? []) ||
      ((r.conferenceRecords ?? []) as unknown[]).length > 100
    )
      throw new ActionFailure('PERMANENT');
    const items: ExternalMeetingRef[] = [];
    for (const value of (r.conferenceRecords ?? []) as unknown[]) {
      const row = record(value);
      if (row.endTime && row.space === space.id)
        items.push(
          await this.occurrence(
            secret,
            connectionId,
            meetName(row.name, 'occurrence'),
            space.id,
            signal,
          ),
        );
    }
    return {
      items,
      nextPage: typeof r.nextPageToken === 'string' ? string(r.nextPageToken, 500) : null,
    };
  }
  async artifacts(
    secret: ProductivitySecret,
    connectionId: string,
    occurrenceId: string,
    pageToken: string | undefined,
    signal: AbortSignal,
  ) {
    const occurrence = meetName(occurrenceId, 'occurrence');
    // Two independent paginated resources use an explicit kind tag, never a provider-controlled URL.
    let kind: 'transcript' | 'recording' = 'transcript',
      token: string | undefined;
    if (pageToken) {
      try {
        const parsed = JSON.parse(Buffer.from(pageToken, 'base64url').toString('utf8')) as {
          kind: string;
          token?: string;
        };
        if (
          !['transcript', 'recording'].includes(parsed.kind) ||
          (parsed.token && parsed.token.length > 500)
        )
          throw new Error();
        kind = parsed.kind as 'transcript' | 'recording';
        token = parsed.token;
      } catch {
        throw new ActionFailure('VALIDATION');
      }
    }
    const url = new URL(
      `https://meet.googleapis.com/v2/${occurrence}/${kind === 'transcript' ? 'transcripts' : 'recordings'}`,
    );
    url.searchParams.set('pageSize', '100');
    if (token) url.searchParams.set('pageToken', token);
    const r = record(
        await providerJson(this.transport, url.toString(), {
          headers: this.headers(secret),
          signal,
        }),
      ),
      values = r[kind === 'transcript' ? 'transcripts' : 'recordings'] ?? [];
    if (!Array.isArray(values) || values.length > 100) throw new ActionFailure('PERMANENT');
    const items: ExternalArtifactRef[] = values.map((v) => {
      const row = record(v),
        name = meetName(row.name, kind);
      if (!name.startsWith(occurrence + '/')) throw new ActionFailure('AUTHORIZATION');
      const available = row.state === 'FILE_GENERATED';
      return {
        schemaVersion: 1,
        provider: 'google-meet',
        connectionId,
        occurrenceId: occurrence,
        id: name,
        kind,
        revision: row.endTime ? time(row.endTime) : String(row.state),
        state: kind === 'recording' ? 'UNSUPPORTED' : available ? 'AVAILABLE' : 'PENDING',
        importEligibility:
          kind === 'recording'
            ? 'UNSUPPORTED'
            : this.transport.mode === 'mock'
              ? 'SYNTHETIC_ONLY'
              : 'CONSENT_POLICY_REQUIRED',
      };
    });
    const next =
      typeof r.nextPageToken === 'string'
        ? { kind, token: string(r.nextPageToken, 500) }
        : kind === 'transcript'
          ? { kind: 'recording' }
          : null;
    return {
      items,
      nextPage: next ? Buffer.from(JSON.stringify(next)).toString('base64url') : null,
    };
  }
  async artifact(
    secret: ProductivitySecret,
    connectionId: string,
    name: string,
    signal: AbortSignal,
  ): Promise<ExternalArtifactRef> {
    const id = meetName(name, 'transcript'),
      row = await this.get(secret, id, signal);
    if (row.name !== id || row.state !== 'FILE_GENERATED' || !row.endTime)
      throw new ActionFailure('AUTHORIZATION');
    return {
      schemaVersion: 1,
      provider: 'google-meet',
      connectionId,
      occurrenceId: id.split('/').slice(0, 2).join('/'),
      id,
      kind: 'transcript',
      revision: time(row.endTime),
      state: 'AVAILABLE',
      importEligibility:
        this.transport.mode === 'mock' ? 'SYNTHETIC_ONLY' : 'CONSENT_POLICY_REQUIRED',
    };
  }
  async transcript(secret: ProductivitySecret, artifact: ExternalArtifactRef, signal: AbortSignal) {
    // No real transcript-purpose/participant consent mapping is approved.
    if (
      this.transport.mode !== 'mock' ||
      artifact.kind !== 'transcript' ||
      artifact.state !== 'AVAILABLE'
    )
      throw new ActionFailure('AUTHORIZATION');
    meetName(artifact.id, 'transcript');
    const lines: string[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 10; page++) {
      const url = new URL(`https://meet.googleapis.com/v2/${artifact.id}/entries`);
      url.searchParams.set('pageSize', '100');
      if (pageToken) url.searchParams.set('pageToken', pageToken);
      const r = record(
          await providerJson(this.transport, url.toString(), {
            headers: this.headers(secret),
            signal,
          }),
        ),
        entries = r.transcriptEntries ?? [];
      if (!Array.isArray(entries) || entries.length > 100) throw new ActionFailure('PERMANENT');
      for (const v of entries) {
        const e = record(v),
          participant = string(e.participant, 200);
        if (
          !participant.startsWith(artifact.occurrenceId + '/participants/') ||
          !/^[A-Za-z0-9_/-]+$/.test(participant)
        )
          throw new ActionFailure('AUTHORIZATION');
        lines.push(
          `[${time(e.startTime)} – ${time(e.endTime)}] ${participant}\n${string(e.text, 12000)}`,
        );
        if (lines.join('\n').length > 12000) throw new ActionFailure('VALIDATION');
      }
      pageToken = typeof r.nextPageToken === 'string' ? string(r.nextPageToken, 500) : undefined;
      if (!pageToken) {
        if (!lines.length) throw new ActionFailure('AUTHORIZATION');
        return Buffer.from(lines.join('\n'), 'utf8');
      }
    }
    throw new ActionFailure('VALIDATION');
  }
}
