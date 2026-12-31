import { Temporal } from '@js-temporal/polyfill';
import { parseSchedule } from '../meeting/meeting-schedule.js';
import { calendarScopes } from './action-definitions.js';
import { ActionFailure } from './execution-policy.js';
import { providerJson, record, string, type ProviderTransport } from './provider-http.js';
export interface CalendarSecret {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string;
  scopes: string[];
}
export interface CalendarEventInput {
  calendarId: string;
  calendarName: string;
  title: string;
  description: string;
  start: string;
  end: string;
  timezone: string;
  attendees: string[];
  location: string;
  sendUpdates: 'all' | 'externalOnly' | 'none';
  eventId: string;
  availability: 'NOT_CHECKED' | 'FREE' | 'BUSY';
}
export function validateEvent(input: CalendarEventInput, allowPast = false) {
  try {
    if (
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(input.start) ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(input.end)
    )
      throw new Error('offset');
    const start = Temporal.ZonedDateTime.from(`${input.start}[${input.timezone}]`, {
        offset: 'reject',
      }),
      end = Temporal.ZonedDateTime.from(`${input.end}[${input.timezone}]`, { offset: 'reject' });
    const duration = (end.epochMilliseconds - start.epochMilliseconds) / 60000;
    parseSchedule(
      {
        localDate: start.toPlainDate().toString(),
        localTime: start.toPlainTime().toString({ smallestUnit: 'minute' }),
        timezone: input.timezone,
        durationMinutes: duration,
        disambiguation: 'earlier',
      },
      new Date(),
      allowPast,
    );
    if (
      (!allowPast && start.epochMilliseconds <= Date.now()) ||
      duration < 5 ||
      duration > 720 ||
      !Number.isInteger(duration) ||
      input.attendees.length > 20 ||
      new Set(input.attendees.map((e) => e.toLowerCase())).size !== input.attendees.length ||
      input.attendees.some((e) => !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(e))
    )
      throw new Error('invalid');
  } catch {
    throw new ActionFailure('VALIDATION');
  }
}
export class CalendarAdapter {
  constructor(
    readonly transport: ProviderTransport,
    private readonly config: { clientId: string; clientSecret: string; redirectUri: string },
  ) {}
  authorizationUrl(state: string, challenge: string) {
    if (!this.config.clientId || !this.config.clientSecret)
      throw new ActionFailure('AUTHORIZATION');
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    for (const [k, v] of Object.entries({
      client_id: this.config.clientId,
      redirect_uri: this.config.redirectUri,
      response_type: 'code',
      scope: calendarScopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }))
      url.searchParams.set(k, v);
    return url.toString();
  }
  async exchange(code: string, verifier: string, signal: AbortSignal): Promise<CalendarSecret> {
    return this.token(
      {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: this.config.redirectUri,
      },
      signal,
    );
  }
  private async token(
    params: Record<string, string>,
    signal: AbortSignal,
    previous?: CalendarSecret,
  ): Promise<CalendarSecret> {
    const r = record(
      await providerJson(this.transport, 'https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          ...params,
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
        }),
        signal,
      }),
    );
    const scopes = typeof r.scope === 'string' ? r.scope.split(' ') : (previous?.scopes ?? []);
    if (
      !calendarScopes.every((s) => scopes.includes(s)) ||
      scopes.some((s) => !calendarScopes.includes(s)) ||
      typeof r.expires_in !== 'number' ||
      r.expires_in < 1 ||
      r.expires_in > 86400
    )
      throw new ActionFailure('AUTHORIZATION');
    return {
      accessToken: string(r.access_token, 8192),
      refreshToken: typeof r.refresh_token === 'string' ? r.refresh_token : previous?.refreshToken,
      expiresAt: new Date(Date.now() + r.expires_in * 1000).toISOString(),
      scopes,
    };
  }
  refresh(secret: CalendarSecret, signal: AbortSignal) {
    if (!secret.refreshToken) throw new ActionFailure('AUTHORIZATION');
    return this.token(
      { grant_type: 'refresh_token', refresh_token: secret.refreshToken },
      signal,
      secret,
    );
  }
  private headers(secret: CalendarSecret) {
    return { Authorization: `Bearer ${secret.accessToken}`, 'Content-Type': 'application/json' };
  }
  async calendars(secret: CalendarSecret, signal: AbortSignal, pageToken = '') {
    const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList');
    url.searchParams.set('maxResults', '100');
    url.searchParams.set('minAccessRole', 'owner');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const r = record(
      await providerJson(this.transport, url.toString(), { headers: this.headers(secret), signal }),
    );
    const items = r.items ?? [];
    if (!Array.isArray(items) || items.length > 100) throw new ActionFailure('PERMANENT');
    return {
      items: items
        .map((v) => record(v))
        .filter((v) => v.accessRole === 'owner')
        .map((v) => ({
          id: string(v.id, 256),
          name: string(v.summary, 200),
          timezone: string(v.timeZone, 100),
          accessRole: 'owner',
        })),
      nextPage: typeof r.nextPageToken === 'string' ? r.nextPageToken : null,
    };
  }
  async target(secret: CalendarSecret, id: string, signal: AbortSignal) {
    const r = record(
      await providerJson(
        this.transport,
        `https://www.googleapis.com/calendar/v3/users/me/calendarList/${encodeURIComponent(id)}`,
        { headers: this.headers(secret), signal },
      ),
    );
    if (r.id !== id || r.accessRole !== 'owner') throw new ActionFailure('AUTHORIZATION');
    return { id, name: string(r.summary, 200) };
  }
  async availability(
    secret: CalendarSecret,
    input: CalendarEventInput,
    signal: AbortSignal,
  ): Promise<CalendarEventInput['availability']> {
    validateEvent(input);
    const query = new URLSearchParams({
      timeMin: input.start,
      timeMax: input.end,
      singleEvents: 'true',
      maxResults: '250',
      fields: 'nextPageToken,items(status,transparency)',
    });
    try {
      // Inspect only the selected owner's calendar. Never return titles or other attendees.
      const response = record(
        await providerJson(
          this.transport,
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(input.calendarId)}/events?${query}`,
          { headers: this.headers(secret), signal },
        ),
      );
      if (!Array.isArray(response.items) || response.items.length > 250) return 'NOT_CHECKED';
      for (const item of response.items) {
        const entry = record(item);
        if (entry.status === 'cancelled' || entry.transparency === 'transparent') continue;
        if (!['confirmed', 'tentative'].includes(String(entry.status))) return 'NOT_CHECKED';
        return 'BUSY';
      }
      // An incomplete page cannot establish that the slot is clear.
      return response.nextPageToken ? 'NOT_CHECKED' : 'FREE';
    } catch (error) {
      if (error instanceof ActionFailure && error.kind === 'AUTHORIZATION') throw error;
      return 'NOT_CHECKED';
    }
  }
  private body(input: CalendarEventInput) {
    return {
      id: input.eventId,
      summary: input.title,
      description: input.description,
      start: { dateTime: input.start, timeZone: input.timezone },
      end: { dateTime: input.end, timeZone: input.timezone },
      attendees: input.attendees.map((email) => ({ email })),
      location: input.location,
      extendedProperties: { private: { vaartivaEvent: input.eventId } },
    };
  }
  private verified(value: unknown, input: CalendarEventInput) {
    const r = record(value),
      start = record(r.start),
      end = record(r.end),
      ext = record(record(r.extendedProperties).private);
    const attendees = Array.isArray(r.attendees)
      ? r.attendees.map((v) => string(record(v).email, 254)).sort()
      : [];
    if (
      r.id !== input.eventId ||
      r.summary !== input.title ||
      (r.description ?? '') !== input.description ||
      (r.location ?? '') !== input.location ||
      ext.vaartivaEvent !== input.eventId ||
      Date.parse(String(start.dateTime)) !== Date.parse(input.start) ||
      Date.parse(String(end.dateTime)) !== Date.parse(input.end) ||
      start.timeZone !== input.timezone ||
      end.timeZone !== input.timezone ||
      JSON.stringify(attendees) !== JSON.stringify([...input.attendees].sort()) ||
      r.status === 'cancelled'
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    const url = string(r.htmlLink, 500),
      parsed = new URL(url);
    if (
      parsed.protocol !== 'https:' ||
      parsed.origin !== 'https://www.google.com' ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      !parsed.pathname.startsWith('/calendar/')
    )
      throw new ActionFailure('OUTCOME_UNKNOWN');
    return { id: input.eventId, url };
  }
  async createEvent(secret: CalendarSecret, input: CalendarEventInput, signal: AbortSignal) {
    validateEvent(input);
    const target = await this.target(secret, input.calendarId, signal);
    if (target.name !== input.calendarName) throw new ActionFailure('AUTHORIZATION');
    const r = await providerJson(
      this.transport,
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(input.calendarId)}/events?sendUpdates=${input.sendUpdates}`,
      {
        method: 'POST',
        headers: this.headers(secret),
        body: JSON.stringify(this.body(input)),
        signal,
      },
      true,
    );
    return this.verified(r, input);
  }
  async reconcileEvent(secret: CalendarSecret, input: CalendarEventInput, signal: AbortSignal) {
    await this.target(secret, input.calendarId, signal);
    try {
      return this.verified(
        await providerJson(
          this.transport,
          `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(input.calendarId)}/events/${input.eventId}`,
          { headers: this.headers(secret), signal },
        ),
        input,
      );
    } catch (error) {
      if (error instanceof ActionFailure) return null;
      throw error;
    }
  }
}
