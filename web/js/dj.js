/** DJ console: owns the state, plays the audio, tells the TV what it may show. */

import * as game from './state.js';
import { backupPrivateState, createDjLink, loadPrivateState } from './sync.js';
import { AudioDeck } from './audio.js';
import { loadSamples, playSample, playTick, playTimeUp, stopSample } from './sfx.js';
import { el, formatPosition, formatTimer, icon, teamColor } from './dom.js';

const VOLUME_KEY = 'sarabanda_volume';
const TOAST_MS = 4000;
const ERROR_TOAST_MS = 10000;
const TIMER_PRESETS = [10, 30, 60];
const URGENT_SECONDS = 10;
const NUDGE_SECONDS = 0.1;
/** How much of the song plays before the cut when the DJ tries it. */
const CUT_PREVIEW_SECONDS = 3;
const SCORE_STEPS = [-1, 1, 2, 3];
/** Three per row, in this order. */
const SFX_BUTTONS = [
  { name: 'correct', label: 'Corretto' },
  { name: 'mooseca', label: 'Mooseca' },
  { name: 'error', label: 'Errore' },
  { name: 'spiderman', label: 'Spiderman' },
  { name: 'mestiere', label: 'Mestiere' },
  { name: 'violin', label: 'Sad Violin' },
  { name: 'laser', label: 'Laser' },
  { name: 'stica', label: 'Stica' },
  { name: 'comunisti', label: 'Comunisti' },
  { name: 'delicato', label: 'Delicato' },
  { name: 'cafonata', label: 'Cafonata' },
  { name: 'gradisco', label: 'Gradisco' },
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
/** A second press within this time is a slip: it would answer for a song nobody has heard. */
const ANSWER_GAP_MS = 400;
let lastRushPress = 0;

/* ---------- State changes ---------- */

/** Songs never repeat in a match. The track object is no identity: saving its cues makes a new one. */
const songId = (from) => game.currentTrack(from)?.song_id;

/** Single entry point for every change: draws, sends to the TV, saves. */
function update(next) {
  if (next === state) return;
  const previous = state;
  const trackChanged = songId(next) !== songId(previous);
  const cueChanged = game.currentCue(next)?.id !== game.currentCue(previous)?.id;
  if (next.round && next.round !== previous.round) sfx('mooseca');
  if (trackChanged || cueChanged) testingCut = false;
  state = next;
  publish();
  if (trackChanged) {
    loadAudio();
  } else {
    applyCue();
    // A new cue keeps playing: jumping to the chorus is a hint. A new bid always starts over.
    if (cueChanged || next.bid.seconds !== previous.bid.seconds) deck.restart();
  }
  if (next.round === '7x30' && next.timer.running !== previous.timer.running) followClock();
  render();
}

/** In the 7x30 clock and music go together, whoever moves the clock. */
function followClock() {
  if (state.timer.running) deck.play();
  else deck.pause();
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

let appliedCue = '';
/** True while the DJ tries a cut from the calibration panel. */
let testingCut = false;

/** Passes the times of the active cue to the player, only when they change. */
function applyCue() {
  const cue = game.currentCue(state);
  const pauseAt = testingCut ? cue?.pause_at ?? null : game.stopAt(state);
  const key = cue ? `${cue.start_at}|${pauseAt}` : '';
  if (!cue || key === appliedCue) return;
  appliedCue = key;
  deck.setCue({ startAt: cue.start_at ?? 0, pauseAt });
}

function audioUrl(track) {
  const file = track?.sources?.local_file;
  return file ? `../data/${file.split('/').map(encodeURIComponent).join('/')}` : null;
}

async function loadAudio() {
  const track = game.currentTrack(state);
  const url = audioUrl(track);
  const nextUrls = game.upcomingTracks(state).map(audioUrl).filter(Boolean);
  audioError = null;
  audioLoading = url !== null;
  deck.keepOnly([url, ...nextUrls]);
  if (!url) {
    deck.unload();
    if (track) audioError = 'Questo brano non ha un file MP3';
    holdRush();
    nextUrls.forEach((nextUrl) => deck.preload(nextUrl));
    return;
  }
  applyCue();
  const loaded = await deck.load(url);
  if (track?.song_id !== songId(state)) return; // The DJ has moved on: a newer load is in charge.
  audioLoading = false;
  if (loaded || audioError) renderDeck();
  // In the 7x30 the next song must start by itself.
  if (loaded && state.round === '7x30' && state.timer.running) deck.play();
  nextUrls.forEach((nextUrl) => deck.preload(nextUrl));
}

function onAudioError(message) {
  audioLoading = false;
  audioError = message;
  update(game.setAudioPlaying(state, false));
  holdRush();
  renderDeck();
}

/** 7x30: without music the clock must not run against the team. */
function holdRush() {
  if (!inRush() || !state.timer.running) return;
  update(game.toggleTimer(state, Date.now()));
  toast('Brano senza audio: tempo in pausa. Premi Passo e poi Spazio per continuare', true);
}

/* ---------- Rendering ---------- */

function render() {
  renderTopbar();
  renderTeams();
  renderDeck();
  renderTimer();
  $('undo-score').disabled = state.scoreLog.length === 0;
  $('banner-clear').disabled = !state.banner;
  renderLobbyEffects();
}

/** Teams go by the number they have on the TV: six names would not fit. */
function renderLobbyEffects() {
  const disabled = !game.inLobby(state);
  const buttons = (label, onclick, isOn) => state.teams.map((team, i) => el('button', {
    className: `dj-lobby-team${isOn?.(team) ? ' active' : ''}`,
    title: team.name,
    ariaLabel: `${label} ${team.name}`,
    ariaPressed: isOn ? String(isOn(team)) : null,
    vars: { '--t-color': teamColor(team) },
    disabled,
    onclick: () => onclick(team.id),
  }, String(i + 1)));
  $('ready-teams').replaceChildren(...buttons('Pronti', (id) => update(game.toggleReady(state, id)),
    (team) => state.ready.includes(team.id)));
  $('buzz-teams').replaceChildren(...buttons('Pupazzo', (id) => link.buzz(id)));

  const running = state.countdown !== null;
  $('countdown').textContent = running ? 'Ferma il conto' : 'Conto alla rovescia';
  $('countdown').classList.toggle('btn-magenta', running);
  $('countdown').disabled = !game.canCountDown(state);
  $('countdown').title = state.match ? '3, 2, 1 e si apre la prima manche' : 'Prima crea o carica una partita';
}

function renderTopbar() {
  $('rounds').replaceChildren(...game.matchRounds(state.match).map((round) => el('button', {
    className: `dj-round-btn${round.id === state.round ? ' active' : ''}`,
    disabled: !state.match,
    onclick: () => changeRound(round.id),
  }, round.title)));
  $('load-match').classList.toggle('btn-solid-cyan', !state.match);
  $('final').disabled = !state.match;
  $('final').classList.toggle('btn-solid-gold', state.final);
  $('final').ariaPressed = String(state.final);
}

function renderTeams() {
  const best = game.leaders(state.teams);
  $('teams').replaceChildren(...state.teams.map((team) => el(
    'div',
    { className: 'dj-team', vars: { '--t-color': teamColor(team) } },
    el('div', { className: 'dj-team-head' },
      best.includes(team.id) && el('span', { className: 'dj-crown', title: 'In testa' }, icon('round-tiebreak')),
      el('span', { className: 'dj-team-name', title: team.name }, team.name),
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
  const track = game.currentTrack(state);
  $('deck').hidden = !state.round;
  $('empty').hidden = Boolean(state.round);
  $('empty').textContent = state.match
    ? `Partita caricata${state.match.themes?.length ? ` (${state.match.themes.join(', ')})` : ''}. Scegli una manche in alto per iniziare.`
    : 'Crea una nuova partita o carica un file dalla cartella matches.';
  renderFooter();

  const meta = game.roundMeta(state.round);
  $('deck-head').hidden = !meta;
  if (!meta) return;
  $('deck-title').textContent = meta.title;
  $('deck-points').textContent = meta.points;
  $('deck-progress').textContent = track
    ? `${meta.item} ${game.trackIndex(state) + 1} / ${game.trackTotal(state)}`
    : '';
  renderPicker();
  $('spoiler').hidden = !track;
  if (!track) {
    for (const id of ['sides', 'player', 'fallback', 'cues']) $(id).hidden = true;
    return;
  }

  $('spoiler-tag').textContent = spoilerLabel();
  renderSides();
  if (state.round === 'hit_parade') renderChallenge(game.currentItem(state));
  else renderSong(track);
  const lyrics = game.currentCue(state).blind_verse;
  $('lyrics').hidden = !lyrics;
  $('stop-after').textContent = lyrics?.stop_after ?? '';
  $('next-lyric').textContent = lyrics?.next_lyric ?? '';
  renderCues();
  renderPlayer(track);
}

const inRush = () => state.round === '7x30';
/** The rules can go away only when there is something to show after them. */
const canStartRound = () => state.intro && (!inRush() || state.runs.length > 0);

/** The three buttons below the deck, and the keys that do the same. */
function renderFooter() {
  const { prev, main, next } = inRush() ? rushFooter() : songFooter();
  for (const [id, { label, enabled }] of Object.entries({ prev, reveal: main, next })) {
    $(id).textContent = label;
    $(id).disabled = !enabled;
  }
  const keys = inRush()
    ? [['Spazio', 'Via/Pausa'], ['Invio', 'Giusta'], ['→', 'Passo']]
    : [['Spazio', 'Play/Pausa'], ['T', 'Timer'], ['→', 'Succ'], ['R', state.intro ? 'Inizia' : 'Rivela']];
  if (state.round === 'hit_parade') keys.push(['A', null], ['B', 'Lato']);
  $('keys').replaceChildren(...keys.map(([key, text]) => el('span', {}, el('kbd', {}, key), text && ` ${text}`)));
}

function songFooter() {
  const revealed = game.currentTrack(state) && !game.canReveal(state) && !state.intro;
  const steps = ['Rivela canzoni', 'Rivela classifica', 'Rivela anno'];
  const reveal = state.round === 'hit_parade' ? steps[state.revealStep] : 'Rivela su TV';
  return {
    prev: { label: '← Prec', enabled: !state.intro && game.canMove(state, -1) },
    main: state.intro
      ? { label: 'Inizia la manche', enabled: true }
      : { label: revealed ? 'Rivelato' : reveal, enabled: game.canReveal(state) },
    next: { label: 'Succ →', enabled: state.intro || game.canMove(state, 1) },
  };
}

function rushFooter() {
  const run = game.currentRun(state);
  const main = () => {
    if (state.intro && run) return { label: 'Inizia la manche', enabled: true };
    if (run?.lastCall) return { label: 'Ultima risposta giusta +1', enabled: true };
    if (!run || run.done) return { label: 'Scegli la squadra', enabled: false };
    if (!run.started) return { label: 'Via!', enabled: deck.ready || audioError !== null };
    return { label: 'Giusta +1', enabled: true };
  };
  return {
    prev: { label: 'Cambia squadra', enabled: game.canCancelRun(state) },
    main: main(),
    next: { label: run?.lastCall ? 'Chiudi il turno →' : 'Passo →', enabled: game.canAnswer(state) },
  };
}

function spoilerLabel() {
  if (inRush()) {
    const secret = game.activeRun(state) || game.currentRun(state)?.lastCall;
    return secret ? 'Solo DJ, va sulla TV dopo la risposta' : 'Visibile sulla TV';
  }
  if (state.revealStep === 0) return 'Solo DJ, nascosto sulla TV';
  if (!game.canReveal(state)) return 'Visibile sulla TV';
  return state.revealStep === 1
    ? 'Canzoni visibili sulla TV, classifica e anno nascosti'
    : 'Classifica visibile sulla TV, anno nascosto';
}

function renderSong(track) {
  const genre = state.match.genres[track.genre];
  $('track-title').textContent = track.title;
  $('track-meta').replaceChildren(
    el('strong', {}, track.artist),
    el('span', { className: 'dj-genre', vars: { '--g-color': genre?.color ?? 'currentColor' } },
      icon(`genre-${track.genre}`), genre?.label ?? track.genre),
    el('span', { className: 'mono' }, String(track.year ?? '')),
  );
}

function renderChallenge({ winner, year, chart }) {
  $('track-title').textContent = winner
    ? `Vince il Lato ${winner.toUpperCase()}, anno ${year}`
    : `Anno ${year}, vincitore da verificare`;
  $('track-meta').replaceChildren(el('span', {}, winner
    ? `Fonte: ${chart}`
    : 'Mancano le posizioni in classifica in songs.json: assegna solo i punti dell\'anno.'));
}

/** hit_parade: the two songs, a click puts one in the player. */
function renderSides() {
  const challenge = state.round === 'hit_parade' ? game.currentItem(state) : null;
  $('sides').hidden = !challenge;
  if (!challenge) return;
  $('sides').replaceChildren(...['a', 'b'].map((side) => {
    const { title, artist, peak } = challenge[`song_${side}`];
    const active = side === state.side;
    return el('button', {
      className: `dj-side${active ? ' active' : ''}`,
      ariaPressed: String(active),
      onclick: () => update(game.setSide(state, side)),
    },
    el('span', { className: 'dj-side-letter' }, el('small', {}, 'Lato'), side.toUpperCase()),
    el('span', { className: 'dj-side-song' }, el('strong', {}, title), el('span', {}, artist)),
    el('span', { className: 'mono' }, peak ? `n. ${peak}` : 'n. ?'));
  }));
}

/** auction: who won the bid and with how many seconds. 7x30: whose turn it is. */
function renderPicker() {
  const auction = state.round === 'auction';
  $('picker').hidden = !auction && !inRush();
  if ($('picker').hidden) return;
  $('picker-seconds').hidden = !auction;
  const chip = (text, active, disabled, onclick, extra) => el('button', {
    className: `dj-chip${active ? ' active' : ''}`, ariaPressed: String(active), disabled, onclick, ...extra,
  }, ...text);
  const teamChip = (team, notes, active, disabled, onclick) => chip(
    [team.name, notes && el('span', { className: 'dj-chip-note' }, notes)],
    active, disabled, onclick, { vars: { '--t-color': teamColor(team) } },
  );

  if (!auction) {
    const active = game.activeRun(state);
    const suggested = nextInRush();
    $('picker-label').textContent = active ? 'In gioco' : 'Chi gioca adesso?';
    $('picker-teams').replaceChildren(...state.teams.map((team) => {
      const position = state.runs.findIndex((item) => item.teamId === team.id);
      const run = state.runs[position];
      const note = run?.done
        ? `${run.results.filter(Boolean).length} su ${game.runLength(state, position)}`
        : !active && team.id === suggested ? 'tocca a loro' : '';
      return teamChip(team, note, active?.teamId === team.id, !game.canStartRun(state, team.id),
        () => update(game.startRun(state, team.id)));
    }));
    $('picker-note').textContent = active && !active.started
      ? 'Premi Via! quando la squadra è pronta: partono insieme tempo e musica.'
      : rushShortage();
    return;
  }
  // Changing the bid restarts the song: not while the audience is listening.
  const locked = state.audioPlaying || state.revealStep > 0;
  $('picker-label').textContent = 'Chi vince l\'asta, e con quanti secondi?';
  $('picker-teams').replaceChildren(...state.teams.map((team) => teamChip(
    team, '', state.bid.teamId === team.id, locked, () => update(game.setBid(state, { teamId: team.id })))));
  $('picker-seconds').replaceChildren(...game.BIDS.map((seconds) => chip(
    [`${seconds}s`], state.bid.seconds === seconds, locked, () => update(game.setBid(state, { seconds })))));
  $('picker-note').textContent = game.isBidReady(state)
    ? 'La musica si ferma da sola. Se sbagliano, premi di nuovo Spazio: chi si prenota può rubare.'
    : '';
}

function rushShortage() {
  const missing = game.teamsWithoutSet(state);
  return missing === 0 ? '' : `Il 7x30 di questa partita non ha brani per ${missing === 1 ? 'una squadra' : `${missing} squadre`}.`;
}

/** Said as soon as it happens, not when the round has already come. */
function warnRushShortage() {
  const text = rushShortage();
  if (text) toast(`${text} Per farle giocare tutte crea una nuova partita`, true);
}

/** 7x30: the lowest team among those still to play, the one that should start. */
function nextInRush() {
  const waiting = game.ranking(state.teams).filter((team) => game.canStartRun(state, team.id));
  return waiting.at(-1)?.id ?? null;
}

function renderCues() {
  const cues = game.currentCues(state);
  const activeId = game.currentCue(state).id;
  $('cues').hidden = cues.length < 2;
  $('cues').replaceChildren(...cues.map((cue) => el('button', {
    className: `dj-cue${cue.id === activeId ? ' active' : ''}`,
    ariaPressed: String(cue.id === activeId),
    onclick: () => update(game.setCue(state, cue.id)),
  },
  el('span', {}, cue.label ?? cue.id),
  el('span', { className: 'mono' }, cueTimes(cue)),
  game.isBlindOnly(cue) && el('span', { className: 'dj-badge blind' }, 'Strofa cieca'),
  cue.pause_at && !cue.calibrated && el('span', { className: 'dj-badge' }, 'Da calibrare'),
  game.isCueEdited(state, cue) && el('span', { className: 'dj-badge' }, 'Da salvare'))));
}

function cueTimes(cue) {
  const start = formatPosition(cue.start_at ?? 0);
  return cue.pause_at ? `${start} – ${formatPosition(cue.pause_at)}` : start;
}

function renderPlayer(track) {
  const cue = game.currentCue(state);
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
  place($('mark-pause'), state.round === 'auction' ? game.stopAt(state) : cue.pause_at ?? null);
  renderCalibration(cue);
  renderTime();
}

/** Where the end of the cue does not stop the music, or stops it also elsewhere. */
function endNote(cue) {
  if (state.round === 'auction') return "Nell'Asta la fine non conta: la musica si ferma dopo i secondi offerti.";
  if (inRush()) return 'Nel 7x30 la fine non conta: la musica si ferma con il tempo.';
  if (state.round !== 'blind_verse') return '';
  return game.isBlindOnly(cue)
    ? 'Nella Strofa cieca la fine è un promemoria sulla barra: il brano lo fermi tu.'
    : 'Questa tranche vale anche nelle altre manche, dove la musica si ferma alla fine. Per usarla solo qui, crea una nuova tranche.';
}

function renderCalibration(cue) {
  const edits = game.countEdits(state);
  // Only a cut must be exact: without one, an unchecked start is no cause for alarm.
  $('cal-status').textContent = cue.calibrated ? 'calibrata' : cue.pause_at ? 'da calibrare' : '';
  $('cal-status').classList.toggle('done', Boolean(cue.calibrated));
  // Not while the DJ is typing: the caret would jump.
  if (document.activeElement !== $('cal-name')) $('cal-name').value = cue.label ?? cue.id;
  const row = (label, field) => {
    const time = cue[field] ?? null;
    const button = (text, ariaLabel, value, disabled = false) => el('button', {
      className: 'btn btn-sm',
      ariaLabel: `${label}: ${ariaLabel}`,
      disabled: disabled || !deck.ready,
      onclick: () => editCue({ [field]: value() }),
    }, text);
    return el('div', { className: 'dj-cal-row' },
      el('span', {}, label),
      el('span', { className: 'mono' }, time === null ? 'nessuno' : formatPosition(time)),
      button('Segna qui', 'segna qui', () => deck.currentTime),
      button('−0,1', 'un decimo prima', () => time - NUDGE_SECONDS, !time),
      button('+0,1', 'un decimo dopo', () => time + NUDGE_SECONDS, time === null),
      field === 'pause_at' && button('Togli', 'togli', () => null, time === null || Boolean(cue.blind_verse)));
  };
  $('cal-rows').replaceChildren(row('Inizio', 'start_at'), row('Fine', 'pause_at'));
  $('cal-note').textContent = endNote(cue);
  $('cal-new').disabled = !deck.ready;
  $('cal-remove').disabled = !game.canRemoveCue(state);
  $('cal-test').disabled = !deck.ready || !cue.pause_at;
  $('cal-done').disabled = Boolean(cue.calibrated);
  $('cal-revert').disabled = !game.canRevertCue(state);
  $('cal-export').disabled = edits === 0;
  $('cal-save').disabled = edits === 0 || savingCues;
  $('cal-save').textContent = savingCues ? 'Salvo…' : `Salva (${edits})`;
}

function editCue(change) {
  try {
    update(game.editCue(state, change));
  } catch (error) {
    toast(error.message, true);
  }
}

function testCut() {
  const cue = game.currentCue(state);
  testingCut = true;
  applyCue();
  deck.seek(Math.max(cue.start_at ?? 0, cue.pause_at - CUT_PREVIEW_SECONDS));
  deck.play();
}

/** The new cue starts where the song is now, so it can be added while listening. */
function newCue() {
  update(game.addCue(state, `tranche_${crypto.randomUUID().slice(0, 8)}`, deck.currentTime));
}

async function removeCue() {
  const cue = game.currentCue(state);
  if (game.isCueInMatch(state) && !(await confirmAction(
    'Eliminare la tranche?',
    `"${cue.label ?? cue.id}" sparirà dall'archivio quando premi Salva.`,
    'Elimina',
  ))) return;
  if (game.currentCue(state)?.id === cue.id) update(game.removeCue(state));
}

let savingCues = false;

/** Writes every pending edit into songs.json. The match in use takes them at once. */
async function saveCues() {
  const edits = state.cueEdits;
  savingCues = true;
  renderDeck();
  try {
    await post('/api/save-cues', game.cuesPatch(state));
    update(game.applySavedCues(state, edits));
    toast('Tranche salvate: valgono in questa partita e nelle prossime');
  } catch (error) {
    console.error('Tranche non salvate', error);
    toast(`Tranche non salvate: ${error.message}. Restano in questa pagina: puoi riprovare`, true);
  } finally {
    savingCues = false;
    renderDeck();
  }
}

/** Saves the calibration where apply_cues.py looks for it: the DJ picks the data folder. */
async function exportCues() {
  const text = `${JSON.stringify(game.cuesPatch(state), null, 2)}\n`;
  const name = 'cues_patch.json';
  try {
    if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: 'Calibrazione', accept: { 'application/json': ['.json'] } }],
      });
      const file = await handle.createWritable();
      await file.write(text);
      await file.close();
    } else {
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      el('a', { href: url, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    toast(`Esportato. Con il file in data/, esegui apply_cues.py${game.editsNeedForce(state) ? ' --force' : ''} e poi rigenera la partita.`);
  } catch (error) {
    if (error.name === 'AbortError') return; // The DJ closed the dialog.
    console.error('Esportazione fallita', error);
    toast(`Calibrazione non esportata: ${error.message}`, true);
  }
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
  for (const button of [$('timer-reset'), ...$('timer-presets').children]) button.disabled = !game.canSetTimer(state);
}

function tickTimer() {
  const next = game.expireTimer(state, Date.now());
  if (next !== state) {
    update(next);
    if (!sfxMuted) playTimeUp();
    deck.pause();
  } else if (state.timer.running) {
    renderTimer();
  }
}

/** The number heard last, so that each one beeps once. */
let counted = null;

function tickCountdown() {
  const now = Date.now();
  // A dialog means that the DJ is busy with something else: no round may open behind it.
  if (state.countdown !== null && document.querySelector('dialog[open]')) update(game.toggleCountdown(state, now));
  update(game.expireCountdown(state, now));
  const left = game.countdownLeft(state, now);
  const number = left === null ? null : Math.ceil(left);
  if (number !== null && number !== counted && !sfxMuted) playTick();
  counted = number;
}

function sfx(name) {
  if (!sfxMuted) playSample(name);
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
  return ask(dialog).then((answer) => answer === 'yes');
}

/** Dialog -> function that answers whoever opened it last. */
const waiting = new Map();

/** Opens a dialog and waits for the value of the pressed button, empty when dismissed. */
function ask(dialog) {
  // Chrome reports a closed dialog late: it may be opened again before the first answer is given.
  waiting.get(dialog)?.(dialog.returnValue);
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    waiting.set(dialog, resolve);
    dialog.onclose = () => { if (!dialog.open) resolve(dialog.returnValue); };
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

function checkMatch(match) {
  const errors = game.matchErrors(match);
  if (errors.length > 0) throw new Error(errors.slice(0, 3).join('; '));
}

/** Themes offered for a new match, null until the server answers. */
let filters = null;
let filtersError = '';
const chosenThemes = new Set();
const chosenMode = () => document.querySelector('input[name="mode"]:checked').value;

/** Asked again at every opening: the archive may have changed. */
async function loadThemes() {
  try {
    const result = await request('/api/filters');
    filters = result;
    filtersError = '';
    const known = new Set(result.themes.map((theme) => theme.id));
    for (const id of chosenThemes) if (!known.has(id)) chosenThemes.delete(id);
  } catch (error) {
    console.error('Temi non caricati', error);
    filters = null;
    filtersError = `Temi non disponibili: ${error.message}`;
    chosenThemes.clear();
  }
  renderThemes();
}

/** Any theme of a group will do, but every group must agree: the same rule as common.py. */
function countSongs(chosen) {
  const groups = Object.values(Object.groupBy(
    filters.themes.filter((theme) => chosen.has(theme.id)), (theme) => theme.group,
  ));
  return filters.songs.filter((ids) => groups.every((group) => group.some((theme) => ids.includes(theme.id)))).length;
}

function renderThemes() {
  if (!filters) {
    $('theme-groups').replaceChildren();
    $('theme-count').textContent = filtersError || 'Carico i temi…';
    $('new-match-create').disabled = false; // A match without themes is still possible.
    return;
  }
  const groups = Object.entries(Object.groupBy(filters.themes, (theme) => theme.group));
  $('theme-groups').replaceChildren(...groups.map(([group, themes]) => el('fieldset', {},
    el('legend', {}, group),
    el('div', { className: 'dj-chips' }, ...themes.map((theme) => el('label', { className: 'dj-chip' },
      el('input', {
        type: 'checkbox',
        checked: chosenThemes.has(theme.id),
        onchange: (event) => {
          if (event.target.checked) chosenThemes.add(theme.id);
          else chosenThemes.delete(theme.id);
          renderThemeCount();
        },
      }), theme.label))))));
  renderThemeCount();
}

/** Full match on the chosen themes, as the server would create it: {seed, songs, rounds}. */
let preview = null;
let previewId = 0;

/** Only the server knows how the songs fit in the five rounds. */
async function previewFull() {
  const id = ++previewId;
  preview = null;
  $('theme-count').textContent = 'Controllo i brani…';
  $('new-match-create').disabled = true;
  const query = new URLSearchParams({ themes: [...chosenThemes].join(','), teams: state.teams.length });
  const result = await request(`/api/preview?${query}`).catch((error) => ({ reason: error.message }));
  if (id !== previewId) return; // The DJ has changed the choice meanwhile.
  if (result.reason) {
    $('theme-count').textContent = `${result.reason} Aggiungi un tema dello stesso gruppo o scegli la partita semplice.`;
    return;
  }
  preview = result;
  const { warmup, blind_verse: blind, hit_parade: charts, auction, '7x30': sets } = result.rounds;
  $('theme-count').textContent = `La partita userà ${result.songs} brani: ${warmup} da indovinare, ${blind} per la Strofa cieca, `
    + `${charts} sfide di Hit Parade, ${auction} all'Asta e un 7x30 fino a ${sets} squadre, più lo spareggio.`;
  $('new-match-create').disabled = false;
}

function renderThemeCount() {
  const simple = chosenMode() === 'simple';
  previewId += 1; // An answer still on its way is for another choice.
  if (chosenThemes.size === 0) {
    $('theme-count').textContent = simple
      ? 'Nessun tema scelto: 30 brani di tutti i generi, più lo spareggio.'
      : 'Nessun tema scelto: brani di tutti i generi in ogni manche.';
    $('new-match-create').disabled = false;
    return;
  }
  if (!simple) {
    previewFull();
    return;
  }
  const count = countSongs(chosenThemes);
  const enough = count >= filters.min_songs;
  const guess = Math.min(filters.max_guess, count - filters.tiebreak);
  $('theme-count').textContent = enough
    ? `${count} brani disponibili: la partita ne userà ${guess}, più ${filters.tiebreak} per lo spareggio.`
    : `Solo ${count} brani: ne servono almeno ${filters.min_songs}. Aggiungi un tema o togline uno.`;
  $('new-match-create').disabled = !enough;
}

/** Asks serve.py something and returns its answer. */
async function request(url, options) {
  const response = await fetch(url, options).catch(() => {
    throw new Error('il server locale non risponde');
  });
  // 501 comes from another server, 404 from a serve.py started before an update.
  if ([404, 501].includes(response.status)) throw new Error('riavvia il server con: python scripts/serve.py');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

const post = (url, data) => request(url, { method: 'POST', body: data && JSON.stringify(data) });

/** The server draws the songs and saves the files; the match is then loaded straight away. */
async function createMatch() {
  $('new-match-warning').hidden = !game.hasProgress(state);
  loadThemes();
  renderThemes();
  if (await ask($('new-match-dialog')) !== 'create') return;
  const query = new URLSearchParams({ mode: chosenMode() });
  if (chosenThemes.size > 0) {
    query.set('themes', [...chosenThemes].join(','));
    query.set('teams', state.teams.length);
    if (chosenMode() === 'full') query.set('seed', preview.seed); // The very match announced in the dialog.
  }
  const button = $('new-match');
  button.disabled = true;
  button.textContent = 'Creo la partita…';
  try {
    const result = await post(`/api/new-match?${query}`);
    checkMatch(result);
    update(game.loadMatch(state, result));
    toast(`Partita creata e caricata: ${result.id}.json`);
  } catch (error) {
    console.error('Partita non creata', error);
    toast(`Partita non creata: ${error.message}`, true);
  } finally {
    button.disabled = false;
    button.textContent = 'Crea nuova partita';
  }
}

async function openMatchFile(file) {
  try {
    const match = JSON.parse(await file.text());
    checkMatch(match);
    if (game.hasProgress(state) && !(await confirmAction(
      'Caricare una nuova partita?',
      'Punteggi e avanzamento della partita in corso andranno persi.',
      'Carica',
    ))) return;
    update(game.loadMatch(state, match));
    toast(`Partita caricata: ${file.name}`);
    warnRushShortage();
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

/** The main button below the deck: opens the round, reveals, or accepts an answer of the 7x30. */
function mainAction() {
  const run = game.currentRun(state);
  if (canStartRound()) update(game.startRound(state));
  else if (!inRush()) update(game.revealNext(state));
  else if (run && !run.started) toggleTimer();
  else answerRush(true);
}

function answerRush(correct) {
  const now = Date.now();
  if (audioLoading || now - lastRushPress < ANSWER_GAP_MS) return;
  lastRushPress = now;
  update(game.answerRun(state, correct, now));
}

function nextTrack() {
  if (inRush()) answerRush(false);
  // From the rules one goes to the first song, not to the second.
  else update(state.intro ? game.startRound(state) : game.moveTrack(state, 1));
}

function previousTrack() {
  if (inRush()) update(game.cancelRun(state));
  else if (!state.intro) update(game.moveTrack(state, -1));
}

function toggleTimer() {
  if (inRush() && !game.activeRun(state)) toast('Scegli prima la squadra che gioca');
  // Starting the clock before the song is loaded would steal seconds from the team.
  else if (inRush() && !state.timer.running && !deck.ready && !audioError) toast('Brano in caricamento, riprova');
  else {
    update(game.toggleTimer(state, Date.now()));
    if (state.timer.running) lastRushPress = Date.now();
  }
}

function togglePlay() {
  if (inRush()) toggleTimer();
  else if (state.round === 'auction' && state.revealStep === 0 && !deck.playing && !game.isBidReady(state)) {
    toast('Prima scegli chi vince l\'asta e i secondi');
  } else deck.toggle();
}

/** Leaving the 7x30 in the middle of a run ends it: better ask. */
async function changeRound(roundId) {
  const run = game.activeRun(state);
  if (run?.started && roundId !== state.round) {
    if (state.timer.running) toggleTimer();
    const team = state.teams.find((item) => item.id === run.teamId);
    if (!(await confirmAction(
      'Interrompere il 7x30?',
      `Il turno di ${team?.name ?? 'questa squadra'} finisce qui. I punti già presi restano.`,
      'Interrompi',
    ))) return;
  }
  update(game.setRound(state, roundId));
}

/** The button stays orange until a TV answers, so that the DJ does not forget to open it. */
function renderTvStatus(connected) {
  $('tv-status').textContent = connected ? 'TV connessa' : 'TV non connessa';
  $('tv-status').classList.toggle('on', connected);
  $('open-tv').classList.toggle('btn-alert', !connected);
}

function toggleFinal() {
  update(game.setFinal(state, !state.final));
  const first = game.leaders(state.teams);
  if (state.final && first.length > 1) toast('Parità in testa: gioca lo Spareggio');
}

const SHORTCUTS = {
  ' ': togglePlay,
  t: toggleTimer,
  r: mainAction,
  Enter: mainAction, // 7x30 only.
  ArrowRight: nextTrack,
  a: () => update(game.setSide(state, 'a')),
  b: () => update(game.setSide(state, 'b')),
};

function onKey(event) {
  // Ctrl+R must reload the page, not reveal the answer.
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (document.querySelector('dialog[open]') || event.target.matches('input[type="text"]')) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  const action = SHORTCUTS[key];
  // Elsewhere Enter keeps pressing the focused button.
  if (!action || (key === 'Enter' && !inRush())) return;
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
  on('new-match', createMatch);
  on('load-match', () => $('match-file').click());
  on('reset-game', resetGame);
  on('undo-score', () => update(game.undoScore(state)));
  on('play', togglePlay);
  on('restart', () => deck.restart());
  on('prev', previousTrack);
  on('next', nextTrack);
  on('reveal', mainAction);
  on('final', toggleFinal);
  on('cal-test', testCut);
  on('cal-done', () => editCue({ calibrated: true }));
  on('cal-revert', () => update(game.revertCue(state)));
  on('cal-new', newCue);
  on('cal-remove', removeCue);
  on('cal-save', saveCues);
  on('cal-export', exportCues);
  on('timer-toggle', toggleTimer);
  on('timer-reset', () => update(game.resetTimer(state)));
  on('team-add', addTeam);
  on('teams-cancel', () => $('teams-dialog').close());
  on('countdown', () => {
    update(game.toggleCountdown(state, Date.now()));
    tickCountdown(); // The first beep goes with the first number.
  });
  on('banner-clear', () => {
    $('banner').value = '';
    update(game.setBanner(state, ''));
  });
  on('sfx-mute', () => {
    sfxMuted = !sfxMuted;
    if (sfxMuted) stopSample();
    $('sfx-mute').textContent = sfxMuted ? 'Audio OFF' : 'Audio ON';
    $('sfx-mute').ariaPressed = String(sfxMuted);
  });

  for (const input of document.querySelectorAll('input[name="mode"]')) input.addEventListener('change', renderThemes);
  $('match-file').addEventListener('change', (event) => {
    const [file] = event.target.files;
    event.target.value = ''; // Lets the DJ pick the same file again.
    if (file) openMatchFile(file);
  });
  $('timeline').addEventListener('click', (event) => {
    const box = $('timeline').getBoundingClientRect();
    deck.seek(((event.clientX - box.left) / box.width) * deck.duration);
  });
  $('teams-form').addEventListener('submit', () => {
    update(game.setTeams(state, teamDraft));
    warnRushShortage();
  });
  // At every key, not at the end: leaving the field by a click must not redraw the button under the mouse.
  $('cal-name').maxLength = game.MAX_CUE_LABEL_LENGTH;
  $('cal-name').addEventListener('input', () => editCue({ label: $('cal-name').value }));
  $('cal-name').addEventListener('keydown', (event) => { if (event.key === 'Enter') $('cal-name').blur(); });
  $('cal-name').addEventListener('blur', () => { $('cal-name').value = game.currentCue(state)?.label ?? ''; });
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
  $('sfx').append(...SFX_BUTTONS.map(({ name, label }) => el(
    'button',
    { className: `dj-sfx-btn ${name}`, onclick: () => sfx(name) },
    label,
  )));
  document.addEventListener('keydown', onKey);
}

async function start() {
  const { saved, uncertain } = await loadPrivateState();
  if (uncertain && !(await confirmAction(
    'Copia di sicurezza non leggibile',
    'Punti e brano potrebbero non essere aggiornati. Premi Annulla per riprovare, Continua per usare quelli trovati.',
    'Continua',
  ))) {
    window.location.reload();
    return;
  }
  state = game.restoreState(saved);
  if (!state) {
    state = game.createState();
    // The first save would overwrite the scores of the evening for good.
    if (backupPrivateState()) toast('Partita salvata non leggibile: ricarica il file e reinserisci i punti', true);
  } else if (saved.match && !state.match) {
    backupPrivateState();
    toast('La partita salvata è di una versione precedente del gioco: creane una nuova. Le squadre sono rimaste.', true);
  }
  link = createDjLink({
    onPresence: renderTvStatus,
  });
  renderTvStatus(false);
  deck = new AudioDeck({
    onPlaying: (playing) => {
      if (playing) stopSample();
      else testingCut = false;
      update(game.setAudioPlaying(state, playing));
    },
    onTime: renderTime,
    onError: onAudioError,
  });
  loadSamples().then((failed) => {
    if (failed.length > 0) toast(`Effetti mancanti in data/assets: ${failed.join(', ')}`, true);
  });
  setupVolume();
  bindControls();
  publish();
  loadAudio();
  render();
  setInterval(() => {
    tickTimer();
    tickCountdown();
  }, 100);
  // Saves the moment of a reload, so that a 7x30 run resumes from the same second.
  window.addEventListener('pagehide', () => {
    if (inRush() && state.timer.running) publish();
  });
}

/**
 * Two consoles would overwrite each other's state, so only one page may run.
 * The lock is held until the page closes; a second page waits behind the notice.
 */
const lockNotice = setTimeout(() => { $('locked').hidden = false; }, 700);
navigator.locks.request('sarabanda_dj', async () => {
  clearTimeout(lockNotice);
  $('locked').hidden = true;
  await start();
  return new Promise(() => {});
});
