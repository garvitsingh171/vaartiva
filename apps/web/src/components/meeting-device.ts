import type { Room } from 'livekit-client';

type Input = 'microphone' | 'camera';

/** LiveKit updates both active and muted publications through this operation. */
export function applyMeetingDeviceSelection(
  room: Pick<Room, 'switchActiveDevice'>,
  kind: Input,
  deviceId: string,
  devices: Pick<MediaDeviceInfo, 'deviceId' | 'groupId'>[] = [],
) {
  const first = devices[0];
  const defaultId =
    first?.deviceId === 'default'
      ? (devices.find((item) => item.deviceId !== 'default' && item.groupId === first.groupId)
          ?.deviceId ?? 'default')
      : (first?.deviceId ?? 'default');
  const target = deviceId || defaultId;
  return room.switchActiveDevice(
    kind === 'microphone' ? 'audioinput' : 'videoinput',
    target,
    target !== 'default',
  );
}
