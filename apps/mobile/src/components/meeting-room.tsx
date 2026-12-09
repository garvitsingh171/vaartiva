import {
  AudioSession,
  LiveKitRoom,
  VideoTrack,
  isTrackReference,
  useConnectionState,
  useRoomContext,
  useTracks,
} from '@livekit/react-native';
import {
  initialRoomState,
  reduceRoom,
  type RoomParticipant,
  type RoomTrack,
} from '@vaartiva/contracts';
import {
  ConnectionState,
  RoomEvent,
  Track,
  type Participant,
  type TrackPublication,
} from 'livekit-client';
import { useEffect, useState } from 'react';
import { AppState, Button, FlatList, Text, View } from 'react-native';
import type { MediaCredential } from '../lib/api';

function RoomContents({
  meetingId,
  credential,
  onLeave,
}: {
  meetingId: string;
  credential: MediaCredential;
  onLeave: () => void;
}) {
  const room = useRoomContext();
  const connection = useConnectionState();
  const videos = useTracks([Track.Source.Camera, Track.Source.ScreenShare], {
    onlySubscribed: true,
  }).filter(isTrackReference);
  const [state, setState] = useState(() => initialRoomState(meetingId));
  const [microphone, setMicrophone] = useState(false);
  const [camera, setCamera] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const sync = () => {
      const participants: RoomParticipant[] = [
        room.localParticipant,
        ...room.remoteParticipants.values(),
      ].map((p: Participant) => ({
        identity: p.identity,
        name: p.name || (p.identity === credential.participant.identity ? 'You' : 'Participant'),
        local: p.identity === credential.participant.identity,
        speaking: p.isSpeaking,
      }));
      const tracks: RoomTrack[] = [];
      for (const participant of room.remoteParticipants.values())
        for (const publication of participant.trackPublications.values()) {
          const p = publication as TrackPublication;
          tracks.push({
            sid: p.trackSid,
            participantIdentity: participant.identity,
            source:
              p.source === Track.Source.Microphone
                ? 'microphone'
                : p.source === Track.Source.Camera
                  ? 'camera'
                  : p.source === Track.Source.ScreenShare
                    ? 'screen_share'
                    : p.source === Track.Source.ScreenShareAudio
                      ? 'screen_share_audio'
                      : 'unknown',
            kind: p.kind === Track.Kind.Audio ? 'audio' : 'video',
            muted: p.isMuted,
            subscribed: p.isSubscribed,
          });
        }
      setState((old) => reduceRoom(old, { type: 'snapshot', snapshot: { participants, tracks } }));
      setMicrophone(room.localParticipant.isMicrophoneEnabled);
      setCamera(room.localParticipant.isCameraEnabled);
    };
    const events = [
      RoomEvent.ParticipantConnected,
      RoomEvent.ParticipantDisconnected,
      RoomEvent.TrackPublished,
      RoomEvent.TrackUnpublished,
      RoomEvent.TrackSubscribed,
      RoomEvent.TrackUnsubscribed,
      RoomEvent.TrackMuted,
      RoomEvent.TrackUnmuted,
    ];
    for (const event of events) room.on(event, sync);
    const speakers = (active: { identity: string }[]) =>
      setState((old) =>
        reduceRoom(old, {
          type: 'speakers.changed',
          identities: active.map((item) => item.identity),
        }),
      );
    room.on(RoomEvent.ActiveSpeakersChanged, speakers);
    sync();
    return () => {
      for (const event of events) room.off(event, sync);
      room.off(RoomEvent.ActiveSpeakersChanged, speakers);
    };
  }, [room, credential.participant.identity]);

  async function toggle(kind: 'microphone' | 'camera', enabled: boolean) {
    try {
      if (kind === 'microphone') {
        await room.localParticipant.setMicrophoneEnabled(enabled);
        setMicrophone(room.localParticipant.isMicrophoneEnabled);
      } else {
        await room.localParticipant.setCameraEnabled(enabled);
        setCamera(room.localParticipant.isCameraEnabled);
      }
      if (
        enabled &&
        !(kind === 'microphone'
          ? room.localParticipant.isMicrophoneEnabled
          : room.localParticipant.isCameraEnabled)
      )
        throw new Error('Device unavailable');
      setError('');
    } catch {
      setError(
        `Could not ${enabled ? 'enable' : 'disable'} ${kind}. Check device permission and availability.`,
      );
    }
  }
  return (
    <View style={{ flex: 1, padding: 16 }}>
      <Text accessibilityRole="header" style={{ fontSize: 24, fontWeight: '600' }}>
        Meeting room
      </Text>
      <Text accessibilityLiveRegion="polite">
        {connection === ConnectionState.Reconnecting
          ? 'Reconnecting…'
          : connection === ConnectionState.Connected
            ? 'Connected'
            : 'Connecting…'}
      </Text>
      <FlatList
        data={Object.values(state.participants)}
        keyExtractor={(item) => item.identity}
        renderItem={({ item }) => {
          const participantVideos = videos.filter(
            (video) => video.participant.identity === item.identity,
          );
          return (
            <View
              style={{
                marginVertical: 8,
                padding: 12,
                backgroundColor: '#17212f',
                borderRadius: 12,
              }}
            >
              <Text style={{ color: 'white', marginBottom: 8 }}>
                {item.name}
                {item.local ? ' (you)' : ''}
                {item.speaking ? ' · Speaking' : ''}
              </Text>
              {participantVideos.length ? (
                participantVideos.map((video) => (
                  <VideoTrack
                    key={video.publication.trackSid}
                    trackRef={video}
                    style={{ height: 180, width: '100%' }}
                  />
                ))
              ) : (
                <View style={{ height: 180, justifyContent: 'center', alignItems: 'center' }}>
                  <Text style={{ color: 'white' }}>Camera off</Text>
                </View>
              )}
              <Text style={{ color: 'white' }}>
                {item.local
                  ? microphone
                    ? 'Microphone on'
                    : 'Microphone off'
                  : Object.values(state.tracks).some(
                        (track) =>
                          track.participantIdentity === item.identity &&
                          track.source === 'microphone' &&
                          !track.muted,
                      )
                    ? 'Microphone on'
                    : 'Microphone off'}
              </Text>
            </View>
          );
        }}
      />
      {error ? <Text accessibilityRole="alert">{error}</Text> : null}
      <Button
        title={microphone ? 'Turn microphone off' : 'Turn microphone on'}
        disabled={!credential.participant.permissions.canPublishMicrophone}
        onPress={() => void toggle('microphone', !microphone)}
      />
      <Button
        title={camera ? 'Turn camera off' : 'Turn camera on'}
        disabled={!credential.participant.permissions.canPublishCamera}
        onPress={() => void toggle('camera', !camera)}
      />
      <Button title="Leave meeting" onPress={onLeave} />
    </View>
  );
}

export function MeetingRoom({
  meetingId,
  credential,
  onLeave,
}: {
  meetingId: string;
  credential: MediaCredential;
  onLeave: () => void;
}) {
  useEffect(() => {
    let active = true;
    void AudioSession.startAudioSession()
      .then(() => {
        if (!active) void AudioSession.stopAudioSession();
      })
      .catch(() => {
        if (active) onLeave();
      });
    const lifecycle = AppState.addEventListener('change', (state) => {
      if (state === 'background') onLeave();
    });
    return () => {
      active = false;
      lifecycle.remove();
      void AudioSession.stopAudioSession();
    };
  }, [onLeave]);
  return (
    <LiveKitRoom
      serverUrl={credential.media.serverUrl}
      token={credential.media.token}
      connect
      audio={false}
      video={false}
      options={{ adaptiveStream: true }}
      onDisconnected={onLeave}
      onError={onLeave}
    >
      <RoomContents meetingId={meetingId} credential={credential} onLeave={onLeave} />
    </LiveKitRoom>
  );
}
