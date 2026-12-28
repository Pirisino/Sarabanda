/** Sound effects synthesised with Web Audio: no files to load. */

/** Frequency points are [Hz, seconds from start, ramp]; no ramp means a jump. */
const SOUNDS = {
  buzzer: { wave: 'sawtooth', gain: 0.16, length: 0.3, notes: [[440, 0], [520, 0.08, 'exp'], [300, 0.28, 'exp']] },
  correct: { wave: 'triangle', gain: 0.2, length: 0.42, notes: [[523.25, 0], [659.25, 0.09], [783.99, 0.18]] },
  error: { wave: 'square', gain: 0.12, length: 0.32, notes: [[190, 0], [135, 0.28, 'exp']] },
  timeup: { wave: 'sine', gain: 0.2, length: 0.55, notes: [[880, 0], [660, 0.15], [880, 0.3]] },
};

let context = null;

export function playSfx(name) {
  const { wave, gain: level, length, notes } = SOUNDS[name];
  context ??= new AudioContext();
  if (context.state === 'suspended') context.resume();

  const start = context.currentTime;
  const osc = context.createOscillator();
  const gain = context.createGain();
  osc.type = wave;
  for (const [hz, at, ramp] of notes) {
    if (ramp) osc.frequency.exponentialRampToValueAtTime(hz, start + at);
    else osc.frequency.setValueAtTime(hz, start + at);
  }
  gain.gain.setValueAtTime(level, start);
  gain.gain.exponentialRampToValueAtTime(0.001, start + length);
  osc.connect(gain).connect(context.destination);
  osc.start(start);
  osc.stop(start + length);
}
