/**
 * Link between the two windows.
 * The DJ sends public states only; the TV answers with a presence signal, never with commands.
 */

const CHANNEL = 'sarabanda_state';
const DJ_KEY = 'sarabanda_dj_private';
const DJ_BACKUP_KEY = 'sarabanda_dj_private_backup';
const TV_KEY = 'sarabanda_tv_public';
const PING_MS = 1500;
const PRESENCE_TIMEOUT_MS = 5000;

function readKey(key) {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch (error) {
    console.error(`Stato salvato illeggibile (${key}), ignorato`, error);
    return null;
  }
}

/** Full state, answers included: for dj.js only. */
export const loadPrivateState = () => readKey(DJ_KEY);

/** Sets aside a saved state that cannot be restored; false when there was none. */
export function backupPrivateState() {
  const raw = localStorage.getItem(DJ_KEY);
  if (raw === null) return false;
  localStorage.setItem(DJ_BACKUP_KEY, raw);
  return true;
}

/**
 * @param {object} options
 * @param {(connected: boolean) => void} options.onPresence called when the TV appears or goes away
 */
export function createDjLink({ onPresence }) {
  const channel = new BroadcastChannel(CHANNEL);
  let lastPublic = null;
  let lastSeen = 0;
  let connected = false;

  const setConnected = (value) => {
    if (value === connected) return;
    connected = value;
    onPresence(value);
  };

  channel.addEventListener('message', ({ data }) => {
    if (data?.type === 'bye') {
      setConnected(false);
      return;
    }
    if (data?.type !== 'hello' && data?.type !== 'ping') return;
    lastSeen = Date.now();
    setConnected(true);
    if (data.type === 'hello' && lastPublic) channel.postMessage({ type: 'state', state: lastPublic });
  });
  setInterval(() => {
    if (Date.now() - lastSeen > PRESENCE_TIMEOUT_MS) setConnected(false);
  }, 1000);

  return {
    /** Sends first, saves after: a full disk must not stop the TV. Throws if saving fails. */
    publish(privateState, publicState) {
      lastPublic = publicState;
      channel.postMessage({ type: 'state', state: publicState });
      localStorage.setItem(DJ_KEY, JSON.stringify(privateState));
      localStorage.setItem(TV_KEY, JSON.stringify(publicState));
    },
  };
}

/**
 * @param {object} options
 * @param {(state: object) => void} options.onState called with each public state
 */
export function createTvLink({ onState }) {
  const channel = new BroadcastChannel(CHANNEL);
  channel.addEventListener('message', ({ data }) => {
    if (data?.type === 'state') onState(data.state);
  });

  // Last known picture, in case the console is closed or reloading right now.
  const saved = readKey(TV_KEY);
  if (saved) onState(saved);

  channel.postMessage({ type: 'hello' });
  setInterval(() => channel.postMessage({ type: 'ping' }), PING_MS);
  window.addEventListener('pagehide', () => channel.postMessage({ type: 'bye' }));
  // Back from the browser's page cache: ask for the current state again.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) channel.postMessage({ type: 'hello' });
  });
}
