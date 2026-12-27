/** Serializable room state shared by clients. LiveKit track objects stay in each SDK adapter. */
export type RoomConnection =
  | 'idle'
  | 'preparing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'recovering'
  | 'disconnecting'
  | 'disconnected'
  | 'failed';
export type RoomRole = 'HOST' | 'CO_HOST' | 'PARTICIPANT' | 'GUEST';
export type RoomTrackSource =
  | 'microphone'
  | 'camera'
  | 'screen_share'
  | 'screen_share_audio'
  | 'unknown';
export type RoomTrack = {
  sid: string;
  participantIdentity: string;
  source: RoomTrackSource;
  kind: 'audio' | 'video';
  muted: boolean;
  subscribed: boolean;
  subscriptionError?: boolean;
};
export type RoomParticipant = {
  identity: string;
  name: string;
  role?: RoomRole;
  local: boolean;
  speaking: boolean;
};
export type RoomSnapshot = { participants: RoomParticipant[]; tracks: RoomTrack[] };
export type RoomState = {
  meetingId: string;
  connection: RoomConnection;
  participants: Record<string, RoomParticipant>;
  tracks: Record<string, RoomTrack>;
  ended: boolean;
  terminal?: 'access' | 'replaced';
  error?: 'access' | 'network' | 'media' | 'unknown';
};
export type RoomEvent =
  | { type: 'connection'; state: RoomConnection }
  | { type: 'participant.upsert'; participant: RoomParticipant }
  | { type: 'participant.left'; identity: string }
  | { type: 'speakers.changed'; identities: string[] }
  | { type: 'track.upsert'; track: RoomTrack }
  | { type: 'track.left'; sid: string }
  | { type: 'snapshot'; snapshot: RoomSnapshot }
  | { type: 'meeting.ended' }
  | { type: 'access.revoked'; reason: 'access' | 'replaced' }
  | { type: 'error'; error: NonNullable<RoomState['error']> };

const transitions: Record<RoomConnection, readonly RoomConnection[]> = {
  idle: ['preparing', 'disconnected'],
  // A handoff conflict can end the token request before an SDK room exists.
  preparing: ['connecting', 'disconnecting', 'disconnected', 'failed'],
  connecting: ['connected', 'reconnecting', 'disconnecting', 'disconnected', 'failed'],
  connected: ['recovering', 'reconnecting', 'disconnecting', 'disconnected', 'failed'],
  reconnecting: ['recovering', 'connected', 'disconnecting', 'disconnected', 'failed'],
  recovering: ['connected', 'reconnecting', 'disconnecting', 'disconnected', 'failed'],
  disconnecting: ['disconnected'],
  disconnected: ['preparing'],
  failed: ['preparing', 'disconnecting', 'disconnected'],
};

export function initialRoomState(meetingId: string): RoomState {
  return { meetingId, connection: 'idle', participants: {}, tracks: {}, ended: false };
}

/** The caller must reject stale SDK generations before dispatching. */
export function reduceRoom(state: RoomState, event: RoomEvent): RoomState {
  if (event.type === 'meeting.ended')
    return { ...state, ended: true, connection: 'disconnected', participants: {}, tracks: {} };
  if (event.type === 'access.revoked')
    return {
      ...state,
      terminal: event.reason,
      connection: 'disconnected',
      participants: {},
      tracks: {},
    };
  if (state.ended || state.terminal) return state;
  switch (event.type) {
    case 'connection':
      if (state.connection === event.state || !transitions[state.connection].includes(event.state))
        return state;
      return {
        ...state,
        connection: event.state,
        ...(event.state === 'connected' ? { error: undefined } : {}),
      };
    case 'participant.upsert':
      return {
        ...state,
        participants: { ...state.participants, [event.participant.identity]: event.participant },
      };
    case 'participant.left': {
      const { [event.identity]: _gone, ...participants } = state.participants;
      const tracks = Object.fromEntries(
        Object.entries(state.tracks).filter(
          ([, track]) => track.participantIdentity !== event.identity,
        ),
      );
      return { ...state, participants, tracks };
    }
    case 'speakers.changed': {
      const active = new Set(event.identities);
      return {
        ...state,
        participants: Object.fromEntries(
          Object.entries(state.participants).map(([identity, participant]) => [
            identity,
            { ...participant, speaking: active.has(identity) },
          ]),
        ),
      };
    }
    case 'track.upsert':
      return { ...state, tracks: { ...state.tracks, [event.track.sid]: event.track } };
    case 'track.left': {
      const { [event.sid]: _gone, ...tracks } = state.tracks;
      return { ...state, tracks };
    }
    case 'snapshot':
      return {
        ...state,
        participants: Object.fromEntries(event.snapshot.participants.map((p) => [p.identity, p])),
        tracks: Object.fromEntries(event.snapshot.tracks.map((t) => [t.sid, t])),
      };
    case 'error':
      return { ...state, error: event.error };
  }
}

/** Business event envelopes must be validated at the client boundary. */
export function parseRoomControlEvent(value: unknown, meetingId: string): RoomEvent | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as Record<string, unknown>;
  if (data.version !== 1 || data.meetingId !== meetingId) return null;
  if (data.type === 'meeting.ended') return { type: 'meeting.ended' };
  if (
    data.type === 'participant.removed' &&
    typeof data.identity === 'string' &&
    data.identity.length > 0
  )
    return { type: 'participant.left', identity: data.identity };
  return null;
}
