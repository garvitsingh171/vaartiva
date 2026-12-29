// Original, nonmusical UI effects. Each entry defines one damped impact,
// with a short frequency sweep. Only the browser output is connected.
const meeting = (from: number, to: number, ms: number) => ({
  category: 'meeting' as const,
  from,
  to,
  ms,
});
const workspace = (from: number, to: number, ms: number) => ({
  category: 'workspace' as const,
  from,
  to,
  ms,
});
export const cues = {
  joined: meeting(330, 790, 155),
  left: meeting(560, 225, 130),
  arrived: meeting(445, 685, 88),
  departed: meeting(415, 270, 85),
  request: meeting(580, 940, 190),
  admitted: meeting(310, 840, 210),
  hand: meeting(455, 780, 138),
  chat: meeting(710, 510, 95),
  poll: meeting(350, 700, 165),
  results: meeting(900, 620, 175),
  interrupted: meeting(420, 155, 240),
  restored: meeting(245, 640, 170),
  ended: meeting(575, 115, 290),
  notification: workspace(800, 580, 175),
  assigned: workspace(490, 920, 155),
  reminder: workspace(590, 820, 200),
  success: workspace(385, 605, 120),
  attention: workspace(370, 180, 200),
};
export type Cue = keyof typeof cues;
export const defaults = { enabled: true, meeting: true, workspace: true, volume: 35 };
const preferencesKey = 'vaartiva.sounds.v1';
const recentKey = 'vaartiva.sound-events.v1';
let preferences = defaults;
let context: AudioContext | undefined;
let last = 0;
const cooldown = new Map<Cue, number>();
export function readSounds() {
  try {
    const value = JSON.parse(localStorage.getItem(preferencesKey) ?? 'null');
    if (
      value &&
      typeof value.enabled === 'boolean' &&
      typeof value.meeting === 'boolean' &&
      typeof value.workspace === 'boolean' &&
      Number.isInteger(value.volume) &&
      value.volume >= 0 &&
      value.volume <= 100
    )
      preferences = {
        enabled: value.enabled,
        meeting: value.meeting,
        workspace: value.workspace,
        volume: value.volume,
      };
  } catch {
    /* Private browsing may restrict storage. */
  }
  return preferences;
}
export function saveSounds(value: typeof defaults) {
  preferences = value;
  try {
    localStorage.setItem(preferencesKey, JSON.stringify(value));
  } catch {
    /* Use tab memory. */
  }
  window.dispatchEvent(new Event('vaartiva:sounds'));
}
function unlock() {
  try {
    if (
      !preferences.enabled ||
      !preferences.volume ||
      (!preferences.meeting && !preferences.workspace)
    )
      return;
    if (!context || context.state === 'closed') context = new AudioContext();
    if (context.state === 'suspended') void context.resume().catch(() => {});
  } catch {
    /* Audio support is optional. */
  }
}
export function listenForSounds() {
  readSounds();
  const dispose = () => {
    void context?.close().catch(() => {});
    context = undefined;
  };
  window.addEventListener('storage', readSounds);
  window.addEventListener('pointerdown', unlock, true);
  window.addEventListener('keydown', unlock, true);
  window.addEventListener('pagehide', dispose);
  return () => {
    window.removeEventListener('storage', readSounds);
    window.removeEventListener('pointerdown', unlock, true);
    window.removeEventListener('keydown', unlock, true);
    window.removeEventListener('pagehide', dispose);
    dispose();
  };
}
// The ledger contains only opaque event IDs, never message text or participant names.
let memory: Record<string, number> = {};
function claim(key: string, now: number) {
  try {
    memory = JSON.parse(localStorage.getItem(recentKey) ?? '{}') ?? {};
  } catch {
    /* Keep the tab cache. */
  }
  if (memory[key] > now) return false;
  memory = Object.fromEntries(
    Object.entries(memory)
      .filter(([, until]) => until > now)
      .slice(-63),
  );
  memory[key] = now + 120000;
  try {
    localStorage.setItem(recentKey, JSON.stringify(memory));
  } catch {
    /* Tab-only deduplication. */
  }
  return true;
}
export async function playCue(id: Cue, eventId?: string, preview = false): Promise<boolean> {
  try {
    if (preview) unlock();
    const audio = context;
    if (!audio || audio.state !== 'running') return false;
    const emit = () => {
      const { category, from, to, ms } = cues[id];
      const now = Date.now();
      if (
        !preferences.enabled ||
        !preferences[category] ||
        !preferences.volume ||
        audio.state !== 'running'
      )
        return false;
      if (!preview && (now - last < 320 || now - (cooldown.get(id) ?? 0) < 1600)) return false;
      if (eventId && !claim(id + '.' + eventId, now)) return false;
      last = now;
      cooldown.set(id, now);
      const at = audio.currentTime;
      const length = ms / 1000;
      const hit = audio.createOscillator();
      const envelope = audio.createGain();
      hit.frequency.setValueAtTime(from, at);
      hit.frequency.exponentialRampToValueAtTime(to, at + length * 0.8);
      envelope.gain.setValueAtTime(0, at);
      envelope.gain.linearRampToValueAtTime(preferences.volume * 0.0013, at + 0.009);
      envelope.gain.exponentialRampToValueAtTime(0.00001, at + length);
      hit.connect(envelope);
      envelope.connect(audio.destination);
      hit.onended = () => {
        hit.disconnect();
        envelope.disconnect();
      };
      hit.start(at);
      hit.stop(at + length);
      return true;
    };
    return eventId && navigator.locks ? await navigator.locks.request(recentKey, emit) : emit();
  } catch {
    return false;
  }
}
