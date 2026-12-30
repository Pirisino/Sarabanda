/** Sound effects: recordings from data/assets, plus synthesised beeps for the clock and the countdown. */

/** `gain` evens out the recordings, `offset` skips the silence at the start. */
const SAMPLES = {
  correct: { file: 'answer-correct.mp3', gain: 3.5 },
  mooseca: { file: 'mooseca.mp3', gain: 3.5, offset: 0.28 },
  error: { file: 'answer-wrong-buzzer.mp3', gain: 0.6 },
  spiderman: { file: 'spiderman-meme-song.mp3', gain: 1, offset: 0.13 },
  mestiere: { file: 'ma-e-del-mestiere-checco-zalone.mp3', gain: 1.5 },
  violin: { file: 'meme-violin-sad-violin.mp3', gain: 0.9 },
  laser: { file: 'lightsaber_02.mp3', gain: 1.35 },
  stica: { file: 'de-sica-stica.mp3', gain: 1.25 },
  comunisti: { file: 'berlusconi-poveri-comunisti.mp3', gain: 1.65 },
  delicato: { file: 'delicatissimo.mp3', gain: 2.1 },
  cafonata: { file: 'de-sica-bella-cafonata.mp3', gain: 1.1 },
  gradisco: { file: 'de-sica-la-gradisco.mp3', gain: 8 },
};
const SAMPLES_URL = '../data/assets/';
/** Pressing the button of a sound longer than this, while it plays, stops it. */
const LONG_SAMPLE_S = 5;

/** Synthesised beeps: [Hz, seconds from start]. */
const TIME_UP_NOTES = [[880, 0], [660, 0.15], [880, 0.3]];
const TIME_UP_LENGTH_S = 0.55;
const TICK_NOTES = [[660, 0]];
const TICK_LENGTH_S = 0.3;
const BEEP_GAIN = 0.2;

const buffers = new Map();
let context = null;
/** The recording being played, as {name, source}: one at a time. */
let current = null;

/** Reads the files ahead of time. Returns the names of those that cannot be used. */
export async function loadSamples() {
  const failed = await Promise.all(Object.entries(SAMPLES).map(async ([name, { file }]) => {
    try {
      const response = await fetch(SAMPLES_URL + file);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      // Decoding does not need a click from the DJ, starting an AudioContext does.
      buffers.set(name, await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await response.arrayBuffer()));
      return null;
    } catch (error) {
      console.error('Effetto non caricato', file, error);
      return file;
    }
  }));
  return failed.filter(Boolean);
}

/** The song must not start under an effect. */
export function stopSample() {
  current?.source.stop();
  current = null;
}

function wakeContext() {
  context ??= new AudioContext();
  if (context.state === 'suspended') context.resume();
}

export function playSample(name) {
  const buffer = buffers.get(name);
  const pressedAgain = current?.name === name;
  stopSample();
  if (!buffer || (pressedAgain && buffer.duration > LONG_SAMPLE_S)) return;
  wakeContext();
  const { gain: level, offset = 0 } = SAMPLES[name];
  const source = context.createBufferSource();
  source.buffer = buffer;
  const gain = context.createGain();
  gain.gain.value = level;
  source.connect(gain).connect(context.destination);
  source.onended = () => {
    if (current?.source === source) current = null;
  };
  source.start(0, offset);
  current = { name, source };
}

function beep(notes, length) {
  wakeContext();
  const start = context.currentTime;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = 'sine';
  for (const [hz, at] of notes) osc.frequency.setValueAtTime(hz, start + at);
  gain.gain.setValueAtTime(BEEP_GAIN, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + length);
  osc.connect(gain).connect(context.destination);
  osc.start(start);
  osc.stop(start + length);
}

export const playTimeUp = () => beep(TIME_UP_NOTES, TIME_UP_LENGTH_S);
/** One for each number of the countdown. */
export const playTick = () => beep(TICK_NOTES, TICK_LENGTH_S);
