/** Audience view: draws the public state and nothing else. No audio, no commands. */

import { leaders, roundMeta, timerRemaining } from './state.js';
import { createTvLink } from './sync.js';
import { el, formatTimer, icon, teamColor } from './dom.js';

const URGENT_SECONDS = 10;
const EQ_BARS = 7;

const $ = (id) => document.getElementById(id);

let state = null;
let stageKey = null;

/** Redraws the stage only when its content changes, so animations never restart by themselves. */
function renderStage() {
  const key = JSON.stringify([state?.round, state?.trackIndex, state?.reveal]);
  if (key !== stageKey) {
    stageKey = key;
    $('stage').replaceChildren(stageContent());
  }
  $('stage').classList.toggle('playing', Boolean(state?.audioPlaying));
  const hint = $('stage').querySelector('.tv-hint');
  if (hint) hint.textContent = state.audioPlaying ? 'In ascolto…' : 'Pronti?';
}

function stageContent() {
  if (!state?.round) return welcome();
  return state.reveal ? songReveal(state.reveal) : vinyl();
}

function welcome() {
  return el('div', { className: 'tv-welcome' },
    // Not logo.svg: an SVG used as an image cannot load the page fonts.
    el('img', { src: 'assets/favicon.svg', alt: '' }),
    el('h1', {}, 'Sarabanda'),
    el('p', {}, 'Si comincia tra poco'));
}

function vinyl() {
  return el('div', { className: 'tv-vinyl-stage' },
    el('div', { className: 'tv-vinyl' },
      el('div', { className: 'tv-vinyl-label' }, el('div', { className: 'tv-vinyl-hole' }))),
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

function renderHeader() {
  const meta = roundMeta(state?.round);
  $('round').hidden = !meta;
  $('progress').hidden = !meta;
  if (!meta) return;
  $('round').replaceChildren(icon(`round-${meta.id}`), el('span', {}, meta.title));
  $('progress').replaceChildren(
    `${meta.item} `, el('strong', {}, String(state.trackIndex + 1)), ` / ${state.trackTotal}`);
}

/** Visible while running, paused midway or just expired; hidden when untouched. */
function renderTimer() {
  if (!state) return;
  const left = timerRemaining(state.timer, Date.now());
  $('timer').hidden = !state.timer.running && left === state.timer.total;
  $('timer').textContent = formatTimer(left);
  $('timer').classList.toggle('urgent', left <= URGENT_SECONDS);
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
