import { AudioSession, VideoTrack } from '@livekit/react-native';
import { useRoomContext, useTracks, type TrackReference } from '@livekit/components-react';
import { RoomContext } from '@livekit/components-react';
import { Track, RoomEvent, ConnectionState, Room } from 'livekit-client';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { DiagnosticEvent, SpikeState } from './types';

const MAX_EVENTS = 30;
const startedAt = globalThis.performance?.now?.() ?? Date.now();

function safeErrorMessage(_error: unknown) {
  return 'Connection or media action failed. Check the server URL, temporary token, network, and device permissions.';
}

function validServerUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'wss:' || url.protocol === 'ws:';
  } catch {
    return false;
  }
}

export function LiveKitSpikeScreen() {
  const [serverUrl, setServerUrl] = useState('');
  const [token, setToken] = useState('');
  const [session, setSession] = useState<{ serverUrl: string; token: string } | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [state, setState] = useState<SpikeState>('idle');
  const [error, setError] = useState('');
  const [events, setEvents] = useState<DiagnosticEvent[]>([]);
  const audioStarted = useRef(false);
  const attempt = useRef(0);
  const connectInProgress = useRef(false);
  const sessionRef = useRef(session);
  const roomRef = useRef<Room | null>(null);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const addEvent = useCallback((name: string, detail?: string) => {
    const elapsedMs = Math.max(
      0,
      Math.round((globalThis.performance?.now?.() ?? Date.now()) - startedAt),
    );
    setEvents((current) =>
      [{ id: `${elapsedMs}-${name}`, elapsedMs, name, detail }, ...current].slice(0, MAX_EVENTS),
    );
  }, []);

  const stopAudio = useCallback(async () => {
    if (!audioStarted.current) return;
    audioStarted.current = false;
    try {
      await AudioSession.stopAudioSession();
      addEvent('audio_session_stopped');
    } catch {
      addEvent('audio_session_stop_failed');
    }
  }, [addEvent]);

  const disconnect = useCallback(async () => {
    if (!sessionRef.current && state !== 'connecting') return;
    attempt.current += 1;
    setState('disconnecting');
    const activeRoom = roomRef.current;
    roomRef.current = null;
    try {
      if (activeRoom) await activeRoom.disconnect();
    } catch {
      addEvent('room_disconnect_failed', 'Details redacted');
    } finally {
      setRoom(null);
      setSession(null);
      sessionRef.current = null;
      setToken('');
      addEvent('room_disconnected');
      await stopAudio();
      if (!connectInProgress.current) setState('disconnected');
    }
  }, [addEvent, state, stopAudio]);

  const disconnectRef = useRef(disconnect);

  useEffect(() => {
    disconnectRef.current = disconnect;
  }, [disconnect]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (appState) => {
      // iOS may enter `inactive` while showing the system microphone/camera
      // permission prompt. Keep the room alive until the app actually backgrounds.
      if (appState === 'background') {
        addEvent('background_disconnect_requested');
        void disconnectRef.current();
      }
    });
    return () => {
      subscription.remove();
      attempt.current += 1;
      sessionRef.current = null;
      const activeRoom = roomRef.current;
      roomRef.current = null;
      if (activeRoom) {
        void activeRoom
          .disconnect()
          .catch(() => undefined)
          .finally(() => void stopAudio());
      } else void stopAudio();
    };
  }, [addEvent, stopAudio]);

  const connect = async () => {
    if (connectInProgress.current || state === 'connecting' || session) return;
    if (!validServerUrl(serverUrl)) {
      setError(
        'Enter a valid LiveKit WebSocket URL beginning with wss:// (or ws:// for local development).',
      );
      return;
    }
    if (!token.trim()) {
      setError('Paste a short-lived participant token.');
      return;
    }

    const currentAttempt = ++attempt.current;
    connectInProgress.current = true;
    setError('');
    setState('connecting');
    addEvent('connection_started');
    let audioSessionStarted = false;
    try {
      await AudioSession.startAudioSession();
      audioStarted.current = true;
      audioSessionStarted = true;
      if (currentAttempt !== attempt.current) {
        await stopAudio();
        connectInProgress.current = false;
        setState('disconnected');
        return;
      }
      addEvent('audio_session_started');
      const newRoom = new Room();
      roomRef.current = newRoom;
      newRoom.on(RoomEvent.Disconnected, () => {
        if (roomRef.current !== newRoom) return;
        roomRef.current = null;
        setRoom(null);
        setSession(null);
        sessionRef.current = null;
        setToken('');
        setState('disconnected');
        addEvent('room_disconnected');
        void stopAudio();
      });
      setRoom(newRoom);
      setSession({ serverUrl: serverUrl.trim(), token: token.trim() });
      await newRoom.connect(serverUrl.trim(), token.trim());
      if (currentAttempt === attempt.current) {
        connectInProgress.current = false;
        setState('connected');
        setError('');
        addEvent('room_connected');
      }
    } catch {
      const activeRoom = roomRef.current;
      roomRef.current = null;
      if (activeRoom) {
        try {
          await activeRoom.disconnect();
        } catch {
          addEvent('room_disconnect_failed', 'Details redacted');
        }
      }
      setRoom(null);
      setSession(null);
      sessionRef.current = null;
      setToken('');
      connectInProgress.current = false;
      await stopAudio();
      if (currentAttempt !== attempt.current) {
        setState('disconnected');
        return;
      }
      setState('failed');
      setError(
        audioSessionStarted
          ? safeErrorMessage(null)
          : 'Could not start the device audio session. No room connection was made.',
      );
      addEvent(
        audioSessionStarted ? 'connection_failed' : 'audio_session_start_failed',
        'Details redacted',
      );
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-canvas dark:bg-dark-canvas">
      <ScrollView className="flex-1" contentContainerClassName="gap-5 px-5 py-5">
        <View className="flex-row items-center justify-between">
          <Text className="text-2xl font-semibold text-text-primary dark:text-dark-text-primary">
            LiveKit spike
          </Text>
          <Text className="text-xs text-text-secondary dark:text-dark-text-secondary">
            Development only
          </Text>
        </View>

        {!session ? (
          <View className="gap-3 rounded-2xl border border-border-subtle bg-surface p-4 dark:border-dark-border-subtle dark:bg-dark-surface">
            <Text className="font-semibold text-text-primary dark:text-dark-text-primary">
              Connect to a test room
            </Text>
            <TextInput
              accessibilityLabel="LiveKit server WebSocket URL"
              autoCapitalize="none"
              autoCorrect={false}
              className="min-h-12 rounded-xl border border-border-subtle px-3 text-text-primary dark:border-dark-border-subtle dark:text-dark-text-primary"
              onChangeText={setServerUrl}
              placeholder="wss://your-project.livekit.cloud"
              value={serverUrl}
            />
            <TextInput
              accessibilityLabel="Short-lived participant token"
              autoCapitalize="none"
              autoCorrect={false}
              className="min-h-12 rounded-xl border border-border-subtle px-3 text-text-primary dark:border-dark-border-subtle dark:text-dark-text-primary"
              onChangeText={setToken}
              placeholder="Paste a short-lived participant token"
              secureTextEntry
              value={token}
            />
            <Text className="text-xs text-text-secondary dark:text-dark-text-secondary">
              Token stays in memory, is never logged, and is cleared after disconnect.
            </Text>
            <ActionButton
              label="Connect"
              disabled={state === 'connecting'}
              onPress={() => void connect()}
            />
            {state === 'connecting' && <ActivityIndicator accessibilityLabel="Connecting" />}
          </View>
        ) : room ? (
          <RoomContext.Provider value={room}>
            <RoomDiagnostics
              onDisconnect={() => void disconnect()}
              onEvent={addEvent}
              onMediaError={setError}
              onState={setState}
              state={state}
            />
          </RoomContext.Provider>
        ) : (
          <ActivityIndicator accessibilityLabel="Connecting" />
        )}

        <View className="rounded-2xl border border-border-subtle bg-surface p-4 dark:border-dark-border-subtle dark:bg-dark-surface">
          <Text className="mb-2 font-semibold text-text-primary dark:text-dark-text-primary">
            Session
          </Text>
          <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
            Connection: {state}
          </Text>
          {error ? (
            <Text accessibilityRole="alert" className="mt-2 text-sm text-red-700">
              {error}
            </Text>
          ) : null}
        </View>

        <View className="rounded-2xl border border-border-subtle bg-surface p-4 dark:border-dark-border-subtle dark:bg-dark-surface">
          <Text className="mb-2 font-semibold text-text-primary dark:text-dark-text-primary">
            Diagnostics (local only)
          </Text>
          {events.length === 0 ? (
            <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
              Events will appear here. Tokens and raw SDK errors are excluded.
            </Text>
          ) : (
            events.map((event) => (
              <Text
                key={event.id}
                className="text-xs text-text-secondary dark:text-dark-text-secondary"
              >
                +{event.elapsedMs}ms · {event.name}
                {event.detail ? ` · ${event.detail}` : ''}
              </Text>
            ))
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function RoomDiagnostics({
  onDisconnect,
  onEvent,
  onMediaError,
  onState,
  state,
}: {
  onDisconnect: () => void;
  onEvent: (name: string, detail?: string) => void;
  onMediaError: (message: string) => void;
  onState: (state: SpikeState) => void;
  state: SpikeState;
}) {
  const room = useRoomContext();
  const videoTracks = useTracks([Track.Source.Camera]);
  const [micBusy, setMicBusy] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [micCaptureStatus, setMicCaptureStatus] = useState('not requested');
  const [cameraCaptureStatus, setCameraCaptureStatus] = useState('not requested');
  const micPublication = room.localParticipant.getTrackPublication(Track.Source.Microphone);
  const cameraPublication = room.localParticipant.getTrackPublication(Track.Source.Camera);
  const micEnabled = Boolean(micPublication && !micPublication.isMuted);
  const cameraEnabled = Boolean(cameraPublication && !cameraPublication.isMuted);

  useEffect(() => {
    const onReconnecting = () => onEvent('room_reconnecting');
    const onReconnected = () => onEvent('room_reconnected');
    const onParticipantConnected = () => onEvent('participant_joined');
    const onParticipantDisconnected = () => onEvent('participant_left');
    const onTrackSubscribed = () => onEvent('track_subscribed');
    const onTrackUnsubscribed = () => onEvent('track_unsubscribed');
    const onTrackPublished = () => onEvent('track_published');
    const onTrackUnpublished = () => onEvent('track_unpublished');
    const onTrackSubscriptionFailed = () => onEvent('track_subscription_failed');
    const onConnectionQualityChanged = () => onEvent('connection_quality_changed');
    const onConnectionState = (connectionState: ConnectionState) => {
      if (connectionState === ConnectionState.Connected) onState('connected');
      else if (connectionState === ConnectionState.Reconnecting) onState('reconnecting');
      else if (connectionState === ConnectionState.Disconnected) onState('disconnected');
    };
    room.on(RoomEvent.Reconnecting, onReconnecting);
    room.on(RoomEvent.Reconnected, onReconnected);
    room.on(RoomEvent.ParticipantConnected, onParticipantConnected);
    room.on(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
    room.on(RoomEvent.TrackSubscribed, onTrackSubscribed);
    room.on(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
    room.on(RoomEvent.TrackPublished, onTrackPublished);
    room.on(RoomEvent.TrackUnpublished, onTrackUnpublished);
    room.on(RoomEvent.TrackSubscriptionFailed, onTrackSubscriptionFailed);
    room.on(RoomEvent.ConnectionQualityChanged, onConnectionQualityChanged);
    room.on(RoomEvent.ConnectionStateChanged, onConnectionState);
    return () => {
      room.off(RoomEvent.Reconnecting, onReconnecting);
      room.off(RoomEvent.Reconnected, onReconnected);
      room.off(RoomEvent.ParticipantConnected, onParticipantConnected);
      room.off(RoomEvent.ParticipantDisconnected, onParticipantDisconnected);
      room.off(RoomEvent.TrackSubscribed, onTrackSubscribed);
      room.off(RoomEvent.TrackUnsubscribed, onTrackUnsubscribed);
      room.off(RoomEvent.TrackPublished, onTrackPublished);
      room.off(RoomEvent.TrackUnpublished, onTrackUnpublished);
      room.off(RoomEvent.TrackSubscriptionFailed, onTrackSubscriptionFailed);
      room.off(RoomEvent.ConnectionQualityChanged, onConnectionQualityChanged);
      room.off(RoomEvent.ConnectionStateChanged, onConnectionState);
    };
  }, [onEvent, onState, room]);

  const toggleMic = async () => {
    if (micBusy) return;
    setMicBusy(true);
    setMicCaptureStatus(micEnabled ? 'disabled' : 'requesting');
    try {
      await room.localParticipant.setMicrophoneEnabled(!micEnabled);
      setMicCaptureStatus(!micEnabled ? 'enabled' : 'disabled');
      onMediaError('');
      onEvent(!micEnabled ? 'microphone_enabled' : 'microphone_disabled');
    } catch {
      setMicCaptureStatus('permission or capture unavailable');
      onEvent('media_capture_unavailable', 'Microphone');
      onEvent('media_action_failed', 'Microphone');
      onMediaError(
        'Microphone permission or capture could not start. You can stay connected receive-only, then allow microphone access in system Settings and retry.',
      );
    } finally {
      setMicBusy(false);
    }
  };

  const toggleCamera = async () => {
    if (cameraBusy) return;
    setCameraBusy(true);
    setCameraCaptureStatus(cameraEnabled ? 'disabled' : 'requesting');
    try {
      await room.localParticipant.setCameraEnabled(!cameraEnabled);
      setCameraCaptureStatus(!cameraEnabled ? 'enabled' : 'disabled');
      onMediaError('');
      onEvent(!cameraEnabled ? 'camera_enabled' : 'camera_disabled');
    } catch {
      setCameraCaptureStatus('permission or capture unavailable');
      onEvent('media_capture_unavailable', 'Camera');
      onEvent('media_action_failed', 'Camera');
      onMediaError(
        'Camera permission or capture could not start. You can stay connected without video, then allow camera access in system Settings and retry.',
      );
    } finally {
      setCameraBusy(false);
    }
  };

  const switchCamera = () => {
    const mediaTrack = cameraPublication?.track?.mediaStreamTrack as
      | (MediaStreamTrack & { _switchCamera?: () => void })
      | undefined;
    if (mediaTrack?._switchCamera) {
      mediaTrack._switchCamera();
      onEvent('camera_switched');
    } else {
      onEvent('camera_switch_unavailable');
    }
  };

  return (
    <View className="gap-4 rounded-2xl border border-border-subtle bg-surface p-4 dark:border-dark-border-subtle dark:bg-dark-surface">
      <View>
        <Text className="font-semibold text-text-primary dark:text-dark-text-primary">Room</Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          State: {room.state} · Local identity: {room.localParticipant.identity || 'pending'}
        </Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          Remote participants: {room.remoteParticipants.size}
        </Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          Local connection quality: {room.localParticipant.connectionQuality}
        </Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          Mic publication:{' '}
          {micPublication ? (micEnabled ? 'published / active' : 'published / muted') : 'none'}
        </Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          Camera publication:{' '}
          {cameraPublication
            ? cameraEnabled
              ? 'published / active'
              : 'published / muted'
            : 'none'}
        </Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          Microphone capture: {micCaptureStatus}
        </Text>
        <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
          Camera capture: {cameraCaptureStatus}
        </Text>
        {(micCaptureStatus === 'permission or capture unavailable' ||
          cameraCaptureStatus === 'permission or capture unavailable') && (
          <ActionButton label="Open device settings" onPress={() => void Linking.openSettings()} />
        )}
      </View>

      <View className="flex-row flex-wrap gap-2">
        <ActionButton
          label={micEnabled ? 'Turn mic off' : 'Turn mic on'}
          disabled={micBusy || state !== 'connected'}
          onPress={() => void toggleMic()}
        />
        <ActionButton
          label={cameraEnabled ? 'Turn camera off' : 'Turn camera on'}
          disabled={cameraBusy || state !== 'connected'}
          onPress={() => void toggleCamera()}
        />
        <ActionButton label="Switch camera" disabled={!cameraEnabled} onPress={switchCamera} />
        <ActionButton label="Leave room" onPress={onDisconnect} />
      </View>

      <View className="flex-row flex-wrap gap-3">
        {videoTracks.length ? (
          videoTracks.map((track) => (
            <ParticipantVideo
              key={`${track.participant.identity}-${track.publication?.trackSid ?? 'camera'}`}
              track={track as TrackReference}
            />
          ))
        ) : (
          <View className="h-40 w-full items-center justify-center rounded-xl bg-gray-200 dark:bg-gray-800">
            <Text className="text-sm text-text-secondary dark:text-dark-text-secondary">
              No camera tracks published
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

function ParticipantVideo({ track }: { track: TrackReference }) {
  return (
    <View className="h-40 w-full overflow-hidden rounded-xl bg-gray-200 dark:bg-gray-800">
      <VideoTrack
        trackRef={track}
        style={{ flex: 1 }}
        mirror={track.source === Track.Source.Camera && track.participant.isLocal}
      />
      <Text className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-xs text-white">
        {track.participant.identity}
      </Text>
    </View>
  );
}

function ActionButton({
  disabled = false,
  label,
  onPress,
}: {
  disabled?: boolean;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      className={`min-h-11 items-center justify-center rounded-xl px-4 ${disabled ? 'bg-gray-300 dark:bg-gray-700' : 'bg-action-primary dark:bg-dark-action-primary'}`}
      disabled={disabled}
      onPress={onPress}
    >
      <Text
        className={
          disabled ? 'font-medium text-gray-600 dark:text-gray-300' : 'font-semibold text-white'
        }
      >
        {label}
      </Text>
    </Pressable>
  );
}
