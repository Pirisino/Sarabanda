/**
 * Link between the two windows.
 * The DJ sends public states, plus the buzzer test, which leaves no trace in the state.
 * The TV never sends commands. Each side tells the other it is there.
 */

const CHANNEL = 'sarabanda_state';
const DJ_KEY = 'sarabanda_dj_private';
const DJ_BACKUP_KEY = 'sarabanda_dj_private_backup';
const TV_KEY = 'sarabanda_tv_public';
const DB_NAME = 'sarabanda';
const DB_STORE = 'state';
/** A stuck browser profile must not keep the console from starting. */
const DB_TIMEOUT_MS = 3000;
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

/* ---------- Crash-proof copy ---------- */

/*
 * Chrome writes localStorage to disk late, and ever more rarely as saves pile up:
 * a crash or a dead battery would lose most of the evening. IndexedDB with strict
 * durability writes at once. localStorage stays, for when IndexedDB is unavailable.
 */

const settled = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

let database = null;

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE);
    settled(request).then(resolve, reject);
  });
  return database;
}

async function readDurable() {
  const db = await openDatabase();
  return (await settled(db.transaction(DB_STORE).objectStore(DB_STORE).get(DJ_KEY))) ?? null;
}

async function writeDurable(state) {
  const db = await openDatabase();
  const transaction = db.transaction(DB_STORE, 'readwrite', { durability: 'strict' });
  transaction.objectStore(DB_STORE).put(state, DJ_KEY);
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error); // Also reached when the write itself fails.
  });
}

/**
 * Full state, answers included: for dj.js only. Picks the newer of the two copies.
 * `uncertain` means the crash-proof one could not be read, so `saved` may be old:
 * saving it again would overwrite the good copy.
 */
export async function loadPrivateState() {
  const quick = readKey(DJ_KEY);
  try {
    const timeout = new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Tempo scaduto')), DB_TIMEOUT_MS);
    });
    const durable = await Promise.race([readDurable(), timeout]);
    const newer = (durable?.savedAt ?? 0) > (quick?.savedAt ?? 0);
    return { saved: newer ? durable : quick, uncertain: false };
  } catch (error) {
    console.error('Copia di sicurezza non leggibile', error);
    return { saved: quick, uncertain: true };
  }
}

/** Sets aside a saved state that cannot be restored; false when there was none. */
export function backupPrivateState() {
  const raw = localStorage.getItem(DJ_KEY);
  if (raw === null) return false;
  localStorage.setItem(DJ_BACKUP_KEY, raw);
  return true;
}

/** Tells when the other window appears or goes away: `seen` at every sign of life, `gone` when it says goodbye. */
function watchPresence(onPresence) {
  let lastSeen = 0;
  let connected = false;
  const set = (value) => {
    if (value === connected) return;
    connected = value;
    onPresence(value);
  };
  setInterval(() => {
    if (Date.now() - lastSeen > PRESENCE_TIMEOUT_MS) set(false);
  }, 1000);
  return {
    seen() {
      lastSeen = Date.now();
      set(true);
    },
    gone: () => set(false),
  };
}

/**
 * @param {object} options
 * @param {(connected: boolean) => void} options.onPresence called when the TV appears or goes away
 */
export function createDjLink({ onPresence }) {
  const channel = new BroadcastChannel(CHANNEL);
  const tv = watchPresence(onPresence);
  let lastPublic = null;
  let durableFailed = false;

  channel.addEventListener('message', ({ data }) => {
    if (data?.type === 'bye') tv.gone();
    if (data?.type !== 'hello' && data?.type !== 'ping') return;
    tv.seen();
    if (data.type === 'hello' && lastPublic) channel.postMessage({ type: 'state', state: lastPublic });
    else channel.postMessage({ type: 'dj' });
  });
  window.addEventListener('pagehide', () => channel.postMessage({ type: 'dj-bye' }));

  return {
    /** Lights up a team in the lobby for a moment. */
    buzz: (teamId) => channel.postMessage({ type: 'buzz', teamId }),
    /** Sends first, saves after: a full disk must not stop the TV. Throws if saving fails. */
    publish(privateState, publicState) {
      lastPublic = publicState;
      channel.postMessage({ type: 'state', state: publicState });
      const saved = { ...privateState, savedAt: Date.now() };
      writeDurable(saved).catch((error) => {
        if (!durableFailed) console.error('Copia di sicurezza non scritta', error);
        durableFailed = true;
      });
      localStorage.setItem(DJ_KEY, JSON.stringify(saved));
      localStorage.setItem(TV_KEY, JSON.stringify(publicState));
    },
  };
}

/**
 * @param {object} options
 * @param {(state: object) => void} options.onState called with each public state
 * @param {(teamId: string) => void} options.onBuzz called when a team tries its buzzer
 * @param {(connected: boolean) => void} options.onPresence called when the console appears or goes away
 */
export function createTvLink({ onState, onBuzz, onPresence }) {
  const channel = new BroadcastChannel(CHANNEL);
  const dj = watchPresence((connected) => {
    // A console that has just opened learns at once that the TV is here.
    if (connected) channel.postMessage({ type: 'ping' });
    onPresence(connected);
  });
  channel.addEventListener('message', ({ data }) => {
    if (data?.type === 'dj-bye') dj.gone();
    if (data?.type === 'state' || data?.type === 'dj') dj.seen();
    if (data?.type === 'state') onState(data.state);
    if (data?.type === 'buzz') onBuzz(data.teamId);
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
