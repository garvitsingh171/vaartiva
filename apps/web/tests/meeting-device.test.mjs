import { test, expect } from 'bun:test';
import { applyMeetingDeviceSelection } from '../src/components/meeting-device.ts';

test('changing a muted microphone or camera still updates the LiveKit publication', async () => {
  const calls = [];
  const room = {
    switchActiveDevice: async (...args) => {
      calls.push(args);
      return true;
    },
  };
  expect(await applyMeetingDeviceSelection(room, 'microphone', 'new-mic')).toBe(true);
  expect(await applyMeetingDeviceSelection(room, 'camera', 'new-camera')).toBe(true);
  expect(calls).toEqual([
    ['audioinput', 'new-mic', true],
    ['videoinput', 'new-camera', true],
  ]);
});

test('the default option resolves the browser default for both device kinds', async () => {
  const calls = [];
  const room = {
    switchActiveDevice: async (...args) => {
      calls.push(args);
      return true;
    },
  };
  await applyMeetingDeviceSelection(room, 'microphone', '', [
    { deviceId: 'default', groupId: 'g' },
    { deviceId: 'physical-mic', groupId: 'g' },
  ]);
  await applyMeetingDeviceSelection(room, 'camera', '', [
    { deviceId: 'physical-camera', groupId: 'c' },
  ]);
  expect(calls).toEqual([
    ['audioinput', 'physical-mic', true],
    ['videoinput', 'physical-camera', true],
  ]);
  await applyMeetingDeviceSelection(room, 'camera', '');
  expect(calls.at(-1)).toEqual(['videoinput', 'default', false]);
});
