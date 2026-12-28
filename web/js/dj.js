/** DJ console: owns the state, plays the audio, tells the TV what it may show. */

import * as game from './state.js';
import { backupPrivateState, createDjLink, loadPrivateState } from './sync.js';
import { AudioDeck } from './audio.js';
import { playSfx } from './sfx.js';
import { el, formatPosition, formatTimer, icon, teamColor } from './dom.js';

const VOLUME_KEY = 'sarabanda_volume';
const TOAST_MS = 4000;
const ERROR_TOAST_MS = 10000;
const TIMER_PRESETS = [30, 60, 90];
const URGENT_SECONDS = 10;
const SCORE_STEPS = [-1, 1, 2, 3];
const SFX_BUTTONS = [
  { name: 'buzzer', label: 'Buzzer', icon: 'ui-buzzer' },
  { name: 'correct', label: 'Corretto', icon: 'round-hit_parade' },
  { name: 'error', label: 'Errore', icon: 'ui-hidden' },
  { name: 'timeup', label: 'Tempo!', icon: 'round-7x30' },
];
const COLOR_LABELS = {
  coral: 'Corallo', mint: 'Menta', yellow: 'Giallo', purple: 'Viola', blue: 'Blu', lime: 'Lime',
};

const $ = (id) => document.getElementById(id);

let state;
let link;
let deck;
let sfxMuted = false;
let audioError = null;
let audioLoading = false;

/* ---------- State changes ---------- */

/** Single entry point for every change: draws, sends to the TV, saves. */
function update(next) {
  if (next === state) return;
  const trackChanged = game.currentItem(next) !== game.currentItem(state);
  state = next;
  publish();
  if (trackChanged) loadAudio();
  render();
}

function publish() {
  try {
    link.publish(state, game.toPublicState(state));
  } catch (error) {
    console.error('Salvataggio fallito', error);
    toast('Stato non salvato: non ricaricare questa pagina', true);
  }
}

/* ---------- Audio ---------- */

const activeCue = (track) => track.cues.find((cue) => cue.id === track.cue_id);

function audioUrl(track) {
  const file = track?.sources?.local_file;
  return file ? `../data/${file.split('/').map(encodeURIComponent).join('/')}` : null;
}

async function loadAudio() {
  const track = game.currentItem(state);
  const url = audioUrl(track);
  const nextUrl = audioUrl(game.nextItem(state));
  audioError = null;
  audioLoading = url !== null;
  deck.keepOnly([url, nextUrl]);
  if (!url) {
    deck.unload();
    if (track) audioError = 'Questo brano non ha un file MP3';
    return;
  }
  const cue = activeCue(track);
  const loaded = await deck.load(url, { startAt: cue.start_at ?? 0, pauseAt: cue.pause_at ?? null });
  if (track !== game.currentItem(state)) return; // The DJ has moved on: a newer load is in charge.
  audioLoading = false;
  if (loaded || audioError) renderDeck();
  if (nextUrl) deck.preload(nextUrl);
}

function onAudioError(message) {
  audioLoading = false;
  audioError = message;
  update(game.setAudioPlaying(state, false));
  renderDeck();
}

/* ---------- Rendering ---------- */

function render() {
  renderTopbar();
  renderTeams();
  renderDeck();
  renderTimer();
  $('undo-score').disabled = state.scoreLog.length === 0;
  $('banner-clear').disabled = !state.banner;
}

function renderTopbar() {
  $('rounds').replaceChildren(...game.ROUNDS.map((round) => el('button', {
    className: `dj-round-btn${round.id === state.round ? ' active' : ''}`,
    disabled: !state.match || !round.ready,
    title: round.ready ? '' : 'Disponibile dalla fase 3',
    onclick: () => update(game.setRound(state, round.id)),
  }, round.title)));
  $('load-match').classList.toggle('btn-solid-cyan', !state.match);
}

function renderTeams() {
  const best = game.leaders(state.teams);
  $('teams').replaceChildren(...state.teams.map((team) => el(
    'div',
    { className: 'dj-team', vars: { '--t-color': teamColor(team) } },
    el('div', { className: 'dj-team-head' },
      best.includes(team.id) && el('span', { className: 'dj-crown', title: 'In testa' }, icon('round-tiebreak')),
      el('span', { className: 'dj-team-name' }, team.name),
      el('span', { className: 'dj-team-score tabular' }, String(team.score))),
    el('div', { className: 'dj-score-btns' }, ...SCORE_STEPS.map((step) => el('button', {
      className: 'dj-score-btn',
      disabled: step < 0 && team.score === 0,
      ariaLabel: `${team.name}: ${step > 0 ? 'più' : 'meno'} ${Math.abs(step)}`,
      onclick: () => update(game.addScore(state, team.id, step)),
    }, step > 0 ? `+${step}` : String(step)))),
  )));
}

function renderDeck() {
  const track = game.currentItem(state);
  $('deck').hidden = !track;
  $('empty').hidden = Boolean(track);
  $('empty').textContent = state.match
    ? 'Partita caricata. Scegli una manche in alto per iniziare.'
    : 'Carica il file della partita, dalla cartella matches.';
  $('prev').disabled = !game.canMove(state, -1);
  $('next').disabled = !game.canMove(state, 1);
  $('reveal').disabled = !game.canReveal(state);
  $('reveal').textContent = track && !game.canReveal(state) ? 'Rivelato' : 'Rivela su TV';
  if (!track) return;

  const meta = game.roundMeta(state.round);
  $('deck-title').textContent = meta.title;
  $('deck-progress').textContent = `${meta.item} ${game.trackIndex(state) + 1} / ${game.trackTotal(state)}`;

  $('spoiler-tag').textContent = state.revealStep > 0 ? 'Visibile sulla TV' : 'Solo DJ, nascosto sulla TV';
  $('track-title').textContent = track.title;
  const genre = state.match.genres[track.genre];
  $('track-meta').replaceChildren(
    el('strong', {}, track.artist),
    el('span', { className: 'dj-genre', vars: { '--g-color': genre?.color ?? 'currentColor' } },
      icon(`genre-${track.genre}`), genre?.label ?? track.genre),
    el('span', { className: 'mono' }, String(track.year ?? '')),
  );
  renderPlayer(track);
}

function renderPlayer(track) {
  const cue = activeCue(track);
  $('player').hidden = audioError !== null;
  $('fallback').hidden = audioError === null;
  if (audioError !== null) {
    renderFallback(track, cue);
    return;
  }
  $('play').disabled = !deck.ready;
  $('restart').disabled = !deck.ready;
  $('play').replaceChildren(icon(state.audioPlaying ? 'ui-pause' : 'ui-play'));
  $('play').ariaLabel = state.audioPlaying ? 'Pausa' : 'Play';
  $('audio-status').textContent = audioLoading ? 'Carico…' : state.audioPlaying ? 'In onda' : 'In pausa';
  $('audio-status').classList.toggle('on-air', state.audioPlaying);

  const { duration } = deck;
  const place = (node, seconds) => {
    node.hidden = !duration || seconds === null;
    if (!node.hidden) node.style.left = `${(seconds / duration) * 100}%`;
  };
  $('duration').textContent = duration ? `/ ${formatPosition(duration)}` : '';
  place($('mark-start'), cue.start_at ?? 0);
  place($('mark-pause'), cue.pause_at ?? null);
  renderTime();
}

/** Runs on every animation frame while playing: keep it light. */
function renderTime() {
  const { currentTime, duration } = deck;
  $('time').textContent = formatPosition(currentTime);
  $('timeline-fill').style.width = duration ? `${(currentTime / duration) * 100}%` : '0';
}

function renderFallback(track, cue) {
  const { spotify_uri: spotify, spotify_url: spotifyWeb, youtube_url: youtube } = track.sources;
  const links = [['Apri su Spotify', spotify ?? spotifyWeb], ['Apri su YouTube', youtube]]
    .filter(([, href]) => /^(https:|spotify:)/.test(href ?? ''));
  $('fallback-reason').textContent = audioError;
  $('fallback-hint').textContent = [
    `Parti da ${formatPosition(cue.start_at ?? 0)}`,
    cue.pause_at && `fermati a ${formatPosition(cue.pause_at)}`,
  ].filter(Boolean).join(', ');
  $('fallback-links').replaceChildren(
    ...links.map(([label, href]) => el('a', { className: 'btn btn-sm', href, target: '_blank', rel: 'noopener' }, label)),
    el('button', { className: 'btn btn-sm', onclick: () => { loadAudio(); renderDeck(); } }, 'Riprova'),
  );
}

function renderTimer() {
  const left = game.timerRemaining(state.timer, Date.now());
  $('timer').textContent = formatTimer(left);
  $('timer').classList.toggle('urgent', left <= URGENT_SECONDS);
  $('timer-toggle').textContent = state.timer.running ? 'Pausa' : 'Avvia';
}

function tickTimer() {
  const next = game.expireTimer(state, Date.now());
  if (next !== state) {
    update(next);
    sfx('timeup');
  } else if (state.timer.running) {
    renderTimer();
  }
}

function sfx(name) {
  if (!sfxMuted) playSfx(name);
}

function toast(text, isError = false) {
  const node = el('div', { className: `dj-toast${isError ? ' error' : ''}` }, text);
  $('toasts').append(node);
  setTimeout(() => node.remove(), isError ? ERROR_TOAST_MS : TOAST_MS);
}

/* ---------- Dialogs ---------- */

function confirmAction(title, text, yesLabel) {
  const dialog = $('confirm-dialog');
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-yes').textContent = yesLabel;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

/** Working copy edited by the team dialog; the state changes only on save. */
let teamDraft = [];

function openTeams() {
  teamDraft = state.teams.map((team) => ({ ...team }));
  renderTeamRows();
  $('teams-dialog').showModal();
}

function renderTeamRows() {
  $('team-rows').replaceChildren(...teamDraft.map((team, i) => el(
    'div',
    { className: 'dj-team-row' },
    el('input', {
      type: 'text',
      value: team.name,
      maxLength: game.MAX_NAME_LENGTH,
      ariaLabel: `Nome squadra ${i + 1}`,
      oninput: (event) => { team.name = event.target.value; },
      onfocus: (event) => event.target.select(),
    }),
    el('div', { className: 'dj-swatches' }, ...game.TEAM_COLORS.map((color) => el('button', {
      type: 'button',
      className: `dj-swatch${color === team.color ? ' active' : ''}`,
      title: COLOR_LABELS[color],
      ariaLabel: COLOR_LABELS[color],
      ariaPressed: String(color === team.color),
      vars: { '--t-color': `var(--team-${color})` },
      onclick: () => pickColor(team, color),
    }))),
    el('button', {
      type: 'button',
      className: 'btn btn-sm',
      disabled: teamDraft.length <= game.MIN_TEAMS,
      onclick: () => { teamDraft.splice(i, 1); renderTeamRows(); },
    }, 'Togli'),
  )));
  $('team-add').disabled = teamDraft.length >= game.MAX_TEAMS;
}

/** Choosing a colour already taken swaps the two teams. */
function pickColor(team, color) {
  const owner = teamDraft.find((other) => other.color === color);
  if (owner) owner.color = team.color;
  team.color = color;
  renderTeamRows();
}

function addTeam() {
  const free = game.TEAM_COLORS.find((color) => !teamDraft.some((team) => team.color === color));
  teamDraft.push({ id: crypto.randomUUID(), name: `Squadra ${teamDraft.length + 1}`, color: free });
  renderTeamRows();
}

/* ---------- Commands ---------- */

async function openMatchFile(file) {
  try {
    const match = JSON.parse(await file.text());
    const errors = game.matchErrors(match);
    if (errors.length > 0) throw new Error(errors.slice(0, 3).join('; '));
    if (game.hasProgress(state) && !(await confirmAction(
      'Caricare una nuova partita?',
      'Punteggi e avanzamento della partita in corso andranno persi.',
      'Carica',
    ))) return;
    update(game.loadMatch(state, match));
    toast(`Partita caricata: ${file.name}`);
  } catch (error) {
    console.error('Partita non caricata', error);
    const cause = error instanceof SyntaxError ? 'il file non è un JSON valido' : error.message;
    toast(`Partita non caricata: ${cause}`, true);
  }
}

async function resetGame() {
  if (await confirmAction(
    'Azzerare la partita?',
    'Punteggi e avanzamento tornano a zero. Squadre e brani restano.',
    'Azzera',
  )) update(game.resetGame(state));
}

const revealNext = () => update(game.revealNext(state));
const nextTrack = () => update(game.moveTrack(state, 1));
const toggleTimer = () => update(game.toggleTimer(state, Date.now()));
const togglePlay = () => deck.toggle();

const SHORTCUTS = { ' ': togglePlay, t: toggleTimer, r: revealNext, ArrowRight: nextTrack };

function onKey(event) {
  // Ctrl+R must reload the page, not reveal the answer.
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (document.querySelector('dialog[open]') || event.target.matches('input[type="text"]')) return;
  const action = SHORTCUTS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!action) return;
  event.preventDefault(); // Space would also press the focused button.
  if (!event.repeat) action();
}

/* ---------- Start ---------- */

function setupVolume() {
  const saved = Number(localStorage.getItem(VOLUME_KEY) ?? 80);
  const slider = $('volume');
  slider.value = saved;
  deck.setVolume(saved / 100);
  slider.addEventListener('input', () => {
    deck.setVolume(slider.value / 100);
    localStorage.setItem(VOLUME_KEY, slider.value);
  });
  // Give the keyboard back to the shortcuts, even after a click that changes nothing.
  slider.addEventListener('pointerup', () => slider.blur());
}

function bindControls() {
  const on = (id, action) => $(id).addEventListener('click', action);
  on('open-tv', () => window.open('tv.html', 'sarabanda-tv', 'popup,width=1280,height=720'));
  on('edit-teams', openTeams);
  on('load-match', () => $('match-file').click());
  on('reset-game', resetGame);
  on('undo-score', () => update(game.undoScore(state)));
  on('play', togglePlay);
  on('restart', () => deck.restart());
  on('prev', () => update(game.moveTrack(state, -1)));
  on('next', nextTrack);
  on('reveal', revealNext);
  on('timer-toggle', toggleTimer);
  on('timer-reset', () => update(game.resetTimer(state)));
  on('team-add', addTeam);
  on('teams-cancel', () => $('teams-dialog').close());
  on('banner-clear', () => {
    $('banner').value = '';
    update(game.setBanner(state, ''));
  });
  on('sfx-mute', () => {
    sfxMuted = !sfxMuted;
    $('sfx-mute').textContent = sfxMuted ? 'Audio OFF' : 'Audio ON';
    $('sfx-mute').ariaPressed = String(sfxMuted);
  });

  $('match-file').addEventListener('change', (event) => {
    const [file] = event.target.files;
    event.target.value = ''; // Lets the DJ pick the same file again.
    if (file) openMatchFile(file);
  });
  $('timeline').addEventListener('click', (event) => {
    const box = $('timeline').getBoundingClientRect();
    deck.seek(((event.clientX - box.left) / box.width) * deck.duration);
  });
  $('teams-form').addEventListener('submit', () => update(game.setTeams(state, teamDraft)));
  $('banner').maxLength = game.MAX_BANNER_LENGTH;
  $('banner').value = state.banner;
  $('banner-form').addEventListener('submit', (event) => {
    event.preventDefault();
    update(game.setBanner(state, $('banner').value));
    $('banner').blur();
  });

  $('timer-presets').append(...TIMER_PRESETS.map((seconds) => el('button', {
    className: 'btn btn-sm',
    onclick: () => update(game.setTimer(state, seconds)),
  }, `${seconds}s`)));
  $('sfx').append(...SFX_BUTTONS.map(({ name, label, icon: iconName }) => el(
    'button',
    { className: `dj-sfx-btn ${name}`, onclick: () => sfx(name) },
    icon(iconName),
    label,
  )));
  document.addEventListener('keydown', onKey);
}

function start() {
  state = game.restoreState(loadPrivateState());
  if (!state) {
    state = game.createState();
    // The first save would overwrite the scores of the evening for good.
    if (backupPrivateState()) toast('Partita salvata non leggibile: ricarica il file e reinserisci i punti', true);
  }
  link = createDjLink({
    onPresence: (connected) => {
      $('tv-status').textContent = connected ? 'TV connessa' : 'TV non connessa';
      $('tv-status').classList.toggle('on', connected);
    },
  });
  deck = new AudioDeck({
    onPlaying: (playing) => update(game.setAudioPlaying(state, playing)),
    onTime: renderTime,
    onError: onAudioError,
  });
  setupVolume();
  bindControls();
  publish();
  loadAudio();
  render();
  setInterval(tickTimer, 100);
}

/**
 * Two consoles would overwrite each other's state, so only one page may run.
 * The lock is held until the page closes; a second page waits behind the notice.
 */
const lockNotice = setTimeout(() => { $('locked').hidden = false; }, 700);
navigator.locks.request('sarabanda_dj', () => {
  clearTimeout(lockNotice);
  $('locked').hidden = true;
  start();
  return new Promise(() => {});
});
