/**
 * MP3 deck of the DJ console.
 * Files are fetched whole and played from a Blob: `python -m http.server` ignores
 * Range requests, and without them Chrome cannot seek (see DEC-001).
 */

const FADE_MS = 200;
const FADE_STEP_MS = 20;
/** Resuming this close to the cut must not trigger it again. */
const REARM_MARGIN_S = 0.05;

export class AudioDeck {
  #audio = new Audio();
  #blobs = new Map(); // url -> Promise<object URL>
  #loadId = 0;
  #url = null;
  #startAt = 0;
  #pauseAt = null;
  #cutArmed = false;
  #volume = 1;
  #fade = null;
  #frame = null;
  #handlers;

  /**
   * @param {object} handlers
   * @param {(playing: boolean) => void} handlers.onPlaying
   * @param {() => void} handlers.onTime playback position or duration changed
   * @param {(message: string) => void} handlers.onError file missing, unreadable or refused
   */
  constructor(handlers) {
    this.#handlers = handlers;
    const audio = this.#audio;
    audio.preload = 'auto';
    audio.addEventListener('playing', () => this.#watch());
    // The event is queued, so playback may have restarted meanwhile.
    audio.addEventListener('pause', () => audio.paused && handlers.onPlaying(false));
    audio.addEventListener('seeked', () => handlers.onTime());
    audio.addEventListener('durationchange', () => handlers.onTime());
    // Damage found while playing; errors at load time are reported by load().
    audio.addEventListener('error', () => {
      if (this.ready) handlers.onError('Il file MP3 è danneggiato');
    });
    // Safety net: animation frames stop when the window is hidden.
    audio.addEventListener('timeupdate', () => this.#checkCut());
  }

  get currentTime() { return this.ready ? this.#audio.currentTime : 0; }
  get duration() { return this.ready && Number.isFinite(this.#audio.duration) ? this.#audio.duration : 0; }
  get playing() { return !this.#audio.paused && this.#fade === null; }
  get ready() { return this.#url !== null; }

  /** Start and cut points of the track; the playback position does not change. */
  setCue({ startAt = 0, pauseAt = null }) {
    this.#startAt = startAt;
    this.#pauseAt = pauseAt;
    this.#armCut();
  }

  /** Loads a track at the current cue. Resolves to false if another load overtook this one or it failed. */
  async load(url) {
    this.unload();
    const id = this.#loadId;
    try {
      const source = await this.#fetchBlob(url);
      if (id !== this.#loadId) return false;
      await this.#open(source);
    } catch (error) {
      if (id !== this.#loadId) return false;
      console.error('Audio non caricato', url, error);
      this.#handlers.onError(error.message);
      return false;
    }
    if (id !== this.#loadId) return false;
    this.#url = url;
    this.restart();
    return true;
  }

  /** Stops at once and forgets the current track. */
  unload() {
    this.#loadId += 1;
    this.#url = null;
    this.#endFade();
    this.#audio.pause();
  }

  /** Fetches a track ahead of time; failures surface later, when it is really loaded. */
  preload(url) {
    this.#fetchBlob(url).catch((error) => console.warn('Precarico fallito', url, error));
  }

  /** Frees every file except the given ones. */
  keepOnly(urls) {
    for (const [url, pending] of this.#blobs) {
      if (urls.includes(url)) continue;
      this.#blobs.delete(url);
      pending.then((source) => URL.revokeObjectURL(source), () => { /* already reported */ });
    }
  }

  async play() {
    if (!this.ready) return;
    this.#endFade();
    if (this.#audio.ended) this.restart(); // The browser would start over from 0, not from the cue.
    this.#armCut();
    try {
      const started = this.#audio.play();
      this.#handlers.onPlaying(true);
      await started;
    } catch (error) {
      // A pause pressed right after play interrupts it: not an error.
      if (error.name === 'AbortError') return;
      this.#handlers.onPlaying(false);
      this.#handlers.onError(`Riproduzione rifiutata dal browser: ${error.message}`);
    }
  }

  /** Manual stop, with a short fade-out. */
  pause() {
    if (!this.playing) return;
    const steps = FADE_MS / FADE_STEP_MS;
    let left = steps;
    // A timer, not animation frames: the audio must stop even if the window is hidden.
    this.#fade = setInterval(() => {
      left -= 1;
      this.#audio.volume = this.#volume * Math.max(0, left / steps);
      if (left > 0) return;
      this.#audio.pause();
      this.#endFade();
    }, FADE_STEP_MS);
    this.#handlers.onPlaying(false);
  }

  toggle() {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Back to the start of the cue. */
  restart() {
    this.seek(this.#startAt);
  }

  seek(seconds) {
    if (!this.ready) return;
    this.#audio.currentTime = Math.min(Math.max(0, seconds), this.duration || seconds);
    this.#armCut();
    this.#handlers.onTime();
  }

  setVolume(volume) {
    this.#volume = volume;
    if (this.#fade === null) this.#audio.volume = volume;
  }

  #endFade() {
    clearInterval(this.#fade);
    this.#fade = null;
    this.#audio.volume = this.#volume;
  }

  /** The cut fires once: playing on after it lets the DJ check the sung verse. */
  #armCut() {
    this.#cutArmed = this.#pauseAt !== null && this.#audio.currentTime < this.#pauseAt - REARM_MARGIN_S;
  }

  #checkCut() {
    if (this.#cutArmed && !this.#audio.paused && this.#audio.currentTime >= this.#pauseAt) {
      this.#cutArmed = false;
      this.#audio.pause();
      this.#endFade();
    }
  }

  /** Per-frame check: `timeupdate` alone fires every 250 ms, too coarse for a word. */
  #watch() {
    cancelAnimationFrame(this.#frame);
    const tick = () => {
      this.#checkCut();
      this.#handlers.onTime();
      if (!this.#audio.paused) this.#frame = requestAnimationFrame(tick);
    };
    tick();
  }

  #open(source) {
    const audio = this.#audio;
    return new Promise((resolve, reject) => {
      const done = (action) => () => {
        audio.removeEventListener('loadedmetadata', onReady);
        audio.removeEventListener('error', onError);
        action();
      };
      const onReady = done(resolve);
      const onError = done(() => reject(new Error('Il file non è un MP3 leggibile')));
      // If another load takes over, its events settle this one too; the caller checks the id.
      audio.src = source;
      audio.addEventListener('loadedmetadata', onReady);
      audio.addEventListener('error', onError);
    });
  }

  #fetchBlob(url) {
    if (!this.#blobs.has(url)) {
      const pending = fetchObjectUrl(url);
      this.#blobs.set(url, pending);
      // Forget failures, so that a retry really retries.
      pending.catch(() => {
        if (this.#blobs.get(url) === pending) this.#blobs.delete(url);
      });
    }
    return this.#blobs.get(url);
  }
}

async function fetchObjectUrl(url) {
  let response;
  try {
    response = await fetch(url);
  } catch {
    throw new Error('Il server locale non risponde');
  }
  if (!response.ok) {
    throw new Error(response.status === 404 ? 'File MP3 non trovato' : `Errore ${response.status} del server`);
  }
  return URL.createObjectURL(await response.blob());
}
