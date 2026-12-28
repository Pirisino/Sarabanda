/** Audience view: draws the public state and nothing else. No audio, no commands. */

import { leaders, ranking, roundMeta, timerRemaining } from './state.js';
import { createTvLink } from './sync.js';
import { el, formatTimer, icon, teamColor } from './dom.js';

const URGENT_SECONDS = 10;
const EQ_BARS = 7;
/** Pause between two rows of the final ranking. */
const FINAL_STEP_S = 0.9;

const $ = (id) => document.getElementById(id);

let state = null;
let stageKey = null;

/** Redraws the stage only when its content changes, so animations never restart by themselves. */
function renderStage() {
  const key = JSON.stringify(state?.final
    ? ['final', state.teams]
    : [state?.round, state?.trackIndex, state?.reveal, state?.genres, state?.selectedGenre]);
  if (key !== stageKey) {
    stageKey = key;
    $('stage').replaceChildren(stageContent());
  }
  document.body.classList.toggle('final', Boolean(state?.final));
  $('stage').classList.toggle('playing', Boolean(state?.audioPlaying));
  for (const card of $('stage').querySelectorAll('[data-side]')) {
    card.classList.toggle('listening', card.dataset.side === state.side && state.audioPlaying);
  }
  const hint = $('stage').querySelector('.tv-hint');
  if (hint) hint.textContent = state.audioPlaying ? 'In ascolto…' : 'Pronti?';
}

function stageContent() {
  if (state?.final) return finalRanking();
  if (!state?.round) return welcome();
  if (state.round === 'hit_parade') return challenge(state.reveal);
  if (state.round === '7x30') return rush(state.reveal);
  if (state.reveal) return songReveal(state.reveal);
  return state.round === 'cross_genre' ? genreGrid() : vinyl();
}

function welcome() {
  return el('div', { className: 'tv-welcome' },
    // Not logo.svg: an SVG used as an image cannot load the page fonts.
    el('img', { src: 'assets/favicon.svg', alt: '' }),
    el('h1', {}, 'Sarabanda'),
    el('p', {}, 'Si comincia tra poco'));
}

function disc() {
  return el('div', { className: 'tv-vinyl' },
    el('div', { className: 'tv-vinyl-label' }, el('div', { className: 'tv-vinyl-hole' })));
}

function vinyl() {
  return el('div', { className: 'tv-vinyl-stage' },
    disc(),
    el('div', { className: 'tv-eq' }, ...Array.from({ length: EQ_BARS }, () => el('i'))),
    el('p', { className: 'tv-hint' }));
}

function songReveal({ title, artist, genre }) {
  return el('div', { className: 'tv-reveal' },
    genre && el('div', { className: 'tv-reveal-genre', vars: { '--g-color': genre.color } },
      icon(`genre-${genre.id}`), genre.label),
    el('h1', {}, title),
    el('p', {}, artist));
}

/** hit_parade: two cards; the reveal fills them, then the year appears in the middle. */
function challenge(reveal) {
  const card = (side) => {
    const song = reveal?.[side];
    const result = reveal?.winner ? (reveal.winner === side ? ' winner' : ' loser') : '';
    return el('div', { className: `tv-hp-card${result}`, dataset: { side } },
      el('div', { className: 'tv-hp-letter' }, `Brano ${side.toUpperCase()}`),
      ...(song
        ? [el('h2', {}, song.title), el('p', {}, song.artist),
          song.peak && el('div', { className: 'tv-hp-peak' }, `N. ${song.peak} in classifica`)]
        : [disc()]));
  };
  const middle = reveal?.year
    ? el('div', { className: 'tv-hp-year tabular' }, String(reveal.year))
    : !reveal && el('div', { className: 'tv-hp-timer tabular', dataset: { timer: '' } });
  return el('div', { className: 'tv-hp' },
    el('div', { className: 'tv-hp-grid' },
      card('a'),
      el('div', { className: 'tv-hp-center' }, el('div', { className: 'tv-hp-vs' }, 'VS'), middle),
      card('b')),
    el('p', { className: 'tv-hp-note' }, reveal
      ? (reveal.chart ?? '')
      : 'Chi è arrivato più in alto in classifica? E in che anno?'));
}

/** 7x30: the clock is the show; the revealed song appears below it. */
function rush(reveal) {
  return el('div', { className: 'tv-rush' },
    el('div', { className: 'tv-rush-timer tabular', dataset: { timer: '' } }),
    el('div', { className: 'tv-rush-bar' }, el('div', { id: 'rush-bar' })),
    reveal
      ? el('p', { className: 'tv-rush-song' }, el('strong', {}, reveal.title), ` ${reveal.artist}`)
      : el('p', { className: 'tv-rush-note', id: 'rush-note' }));
}

function genreGrid() {
  const { genres, selectedGenre } = state;
  return el('div', { className: 'tv-genres' }, ...genres.map(({ id, label, color, left }) => {
    const mood = selectedGenre ? (id === selectedGenre ? ' selected' : ' dimmed') : left === 0 ? ' dimmed' : '';
    return el('div', { className: `tv-genre${mood}`, vars: { '--g-color': color ?? 'currentColor' } },
      icon(`genre-${id}`),
      el('strong', {}, label),
      el('span', {}, left === 0 ? 'Esaurito' : left === 1 ? '1 brano' : `${left} brani`));
  }));
}

/** Rows appear from last to first, the winner at the end. */
function finalRanking() {
  const teams = ranking(state.teams);
  const winners = teams.filter((team) => team.place === 1);
  return el('div', { className: 'tv-final' },
    el('h1', {}, winners.length > 1 ? 'Parità in testa' : 'Classifica finale'),
    el('ol', {}, ...teams.map((team, i) => el('li', {
      className: team.place === 1 ? 'first' : '',
      vars: { '--t-color': teamColor(team), '--delay': `${(teams.length - 1 - i) * FINAL_STEP_S}s` },
    },
    el('span', { className: 'tv-final-place tabular' }, String(team.place)),
    el('span', { className: 'tv-final-name' }, team.name),
    el('span', { className: 'tv-final-score tabular' }, String(team.score))))));
}

function renderHeader() {
  const meta = roundMeta(state?.round);
  $('round').hidden = !meta;
  $('progress').hidden = !meta;
  if (!meta) return;
  $('round').replaceChildren(icon(`round-${meta.id}`), el('span', {}, meta.title));
  // cross_genre never plays its whole pool, so a total would mislead.
  const open = state.round === 'cross_genre';
  $('progress').hidden = open && state.trackIndex < 0;
  $('progress').replaceChildren(
    `${meta.item} `, el('strong', {}, String(state.trackIndex + 1)), open ? '' : ` / ${state.trackTotal}`);
}

/** The header clock shows only when touched; rounds with a clock on stage use that one. */
function renderTimer() {
  if (!state) return;
  const { timer } = state;
  const left = timerRemaining(timer, Date.now());
  const onStage = $('stage').querySelector('[data-timer]');
  const clock = onStage ?? $('timer');
  $('timer').hidden = Boolean(onStage) || (!timer.running && left === timer.total);
  clock.textContent = formatTimer(left);
  clock.classList.toggle('urgent', left <= URGENT_SECONDS);

  const bar = $('rush-bar');
  if (!bar) return;
  bar.style.transform = `scaleX(${left / timer.total})`;
  bar.classList.toggle('urgent', left <= URGENT_SECONDS);
  const note = $('rush-note');
  if (note) note.textContent = left === 0 ? 'Tempo scaduto!' : left <= URGENT_SECONDS ? 'Ultimi secondi!' : 'Quanti brani riconoscete?';
}

function renderScores(previous) {
  if (!state) return;
  const best = leaders(state.teams);
  const before = new Map(previous?.teams.map((team) => [team.id, team.score]));
  const cards = state.teams.map((team) => el(
    'div',
    { className: 'tv-team', vars: { '--t-color': teamColor(team) } },
    best.includes(team.id) && el('div', { className: 'tv-crown' }, icon('round-tiebreak')),
    el('span', { className: 'tv-team-name' }, team.name),
    el('span', { className: 'tv-team-score tabular' }, String(team.score)),
  ));
  $('scores').replaceChildren(...cards);
  $('scores').style.setProperty('--teams', state.teams.length);
  state.teams.forEach((team, i) => {
    if (before.has(team.id) && before.get(team.id) !== team.score) cards[i].classList.add('flash');
  });
}

function onState(next) {
  const previous = state;
  state = next;
  renderHeader();
  renderStage();
  renderTimer();
  $('banner').textContent = state.banner;
  $('banner').hidden = !state.banner;
  if (JSON.stringify(previous?.teams) !== JSON.stringify(state.teams)) renderScores(previous);
}

renderStage();
createTvLink({ onState });
setInterval(renderTimer, 100);
