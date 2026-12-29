import { test, expect } from 'bun:test';
import { defaults, listenForSounds, playCue, saveSounds } from '../src/lib/sounds.ts';

test('application effects respect gesture, mute, volume, cooldown, replay, denial and cleanup', async () => {
  const globals = ['AudioContext', 'window', 'localStorage'].map((key) => [
    key,
    Object.getOwnPropertyDescriptor(globalThis, key),
  ]);
  const now = Date.now;
  let clock = 5000;
  Date.now = () => clock;
  let starts = 0,
    closed = 0,
    denied = false;
  const destination = {};
  const volume = [];
  const parameter = {
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime(n) {
      volume.push(n);
    },
  };
  const connections = [];
  const storage = new Map();
  let dispose;
  try {
    Object.assign(globalThis, {
      window: new EventTarget(),
      localStorage: {
        getItem: (key) => storage.get(key),
        setItem: (key, value) => storage.set(key, value),
      },
      AudioContext: class {
        state = denied ? 'suspended' : 'running';
        destination = destination;
        currentTime = 0;
        resume() {
          return Promise.reject(new Error('denied'));
        }
        async close() {
          closed++;
        }
        createOscillator() {
          return {
            frequency: parameter,
            connect() {},
            start() {
              starts++;
            },
            stop() {
              this.onended();
            },
            disconnect() {},
          };
        }
        createGain() {
          return { gain: parameter, connect: (node) => connections.push(node), disconnect() {} };
        }
      },
    });
    dispose = listenForSounds();
    expect(await playCue('joined')).toBeFalse();
    window.dispatchEvent(new Event('keydown'));
    expect(await playCue('request', 'a')).toBeTrue();
    expect(await playCue('request', 'b')).toBeFalse();
    clock += 2000;
    expect(await playCue('request', 'a')).toBeFalse();
    saveSounds({ ...defaults, meeting: false, volume: 10 });
    expect(await playCue('joined')).toBeFalse();
    expect(await playCue('assigned', 'assignment')).toBeTrue();
    expect(volume[1]).toBeCloseTo(0.013);
    clock += 2000;
    saveSounds({ ...defaults, workspace: false });
    expect(await playCue('assigned', 'new')).toBeFalse();
    saveSounds({ ...defaults, enabled: false });
    expect(await playCue('joined', undefined, true)).toBeFalse();
    saveSounds({ ...defaults, volume: 0 });
    expect(await playCue('left')).toBeFalse();
    saveSounds(defaults);
    expect(await playCue('left', undefined, true)).toBeTrue();
    expect(connections).toEqual([destination, destination, destination]);
    window.dispatchEvent(new Event('pagehide'));
    expect(closed).toBe(1);
    denied = true;
    window.dispatchEvent(new Event('pointerdown'));
    expect(await playCue('joined', undefined, true)).toBeFalse();
    expect(starts).toBe(3);
  } finally {
    dispose?.();
    Date.now = now;
    for (const [key, descriptor] of globals) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});
