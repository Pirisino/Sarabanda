/** First page of the TV: who plays, what is coming, how to play. Shown until the DJ opens a round. */

import { COUNTDOWN_SECONDS, FULL_ROUNDS, countdownLeft, roundMeta } from './state.js';
import { el, icon, teamColor } from './dom.js';

const SPOTLIGHT_MS = 5000;
/** The mouse and the full screen button fade away after this time. */
const IDLE_MS = 3000;
const BUZZ_MS = 1500;
/** The console opens the round when the countdown ends; if it never does, the lobby comes back. */
const COUNTDOWN_GRACE_S = 2;
/** What to show before the console has ever sent anything. */
const NO_PLAN = { rounds: FULL_ROUNDS, themes: [], chart: null };

const $ = (id) => document.getElementById(id);

let plan = NO_PLAN;
let shown = 0;
let spotlight = null;
let idle = null;
let teamsKey = null;
let planKey = null;

/** "3. Hit Parade" -> "Hit Parade": here the number has its own badge. */
const roundName = (id) => roundMeta(id).title.replace(/^\d+\.\s*/, '');
const roundIcon = (id) => icon(`round-${roundMeta(id).icon ?? id}`);
/** "Hit Parade Italia, Top 100 annuale dei singoli" -> "Hit Parade Italia" */
const chartName = () => plan.chart?.split(',')[0] ?? null;

/** Draws only what changed, so animations never restart by themselves. */
export function renderLobby(state, visible) {
  $('lobby').hidden = !visible;
  if (!visible) {
    clearInterval(spotlight);
    spotlight = null;
    planKey = null;
    $('manual').close();
    return;
  }
  const teams = state?.teams ?? [];
  const nextTeams = JSON.stringify(teams.map(({ id, name, color }) => [id, name, color]));
  if (nextTeams !== teamsKey) {
    teamsKey = nextTeams;
    renderTeams(teams);
  }
  const { ready = [], ...nextPlan } = state?.lobby ?? NO_PLAN;
  for (const card of cards()) card.classList.toggle('ready', ready.includes(card.dataset.team));
  if (JSON.stringify(nextPlan) !== planKey) {
    planKey = JSON.stringify(nextPlan);
    plan = nextPlan;
    renderPlan();
  }
}

export function renderDjPresence(connected) {
  $('lobby-status').classList.toggle('on', connected);
  $('lobby-status').textContent = connected ? 'DJ connesso' : 'In attesa del DJ…';
}

const cards = () => $('lobby-teams').querySelectorAll('.lobby-team');

function renderTeams(teams) {
  $('lobby-teams').dataset.count = teams.length;
  $('lobby-teams').replaceChildren(...(teams.length > 0
    ? teams.map((team, i) => el('article', {
      className: 'lobby-team', dataset: { team: team.id }, vars: { '--t-color': teamColor(team) },
    },
    el('div', { className: 'lobby-team-badge tabular', ariaHidden: 'true' }, String(i + 1)),
    el('h2', {}, team.name),
    el('div', { className: 'lobby-ready' }, 'Pronti!')))
    : [el('p', { className: 'lobby-empty' }, 'Le squadre arrivano dalla console del DJ')]));
}

/** The team tried its buzzer: its card says for a moment that it was heard. */
export function showBuzz(teamId) {
  const card = [...cards()].find((node) => node.dataset.team === teamId);
  if (!card) return;
  card.querySelector('.lobby-buzz')?.remove();
  const mark = el('div', { className: 'lobby-buzz' }, 'Pupazzo OK!');
  card.append(mark);
  setTimeout(() => mark.remove(), BUZZ_MS);
}

function renderPlan() {
  $('lobby-rounds').style.setProperty('--rounds', plan.rounds.length);
  $('lobby-rounds').replaceChildren(...plan.rounds.map((id, i) => el('button', {
    className: 'lobby-round', dataset: { round: id }, onclick: () => startSpotlight(i),
  },
  el('span', { className: 'lobby-round-icon' }, roundIcon(id),
    plan.rounds.length > 1 && el('span', { className: 'lobby-round-num tabular' }, String(i + 1))),
  el('span', { className: 'lobby-round-name' }, roundName(id)))));

  $('lobby-themes').hidden = plan.themes.length === 0;
  $('lobby-themes').textContent = `Temi: ${plan.themes.join(', ')}`;
  $('lobby-chart').hidden = !chartName();
  $('lobby-chart').replaceChildren('Classifica ufficiale: ', el('strong', {}, chartName() ?? ''));
  startSpotlight(0);
}

/** One round at a time gets the light and its rule, starting from the given one. */
function startSpotlight(index) {
  clearInterval(spotlight);
  spotlight = setInterval(() => light((shown + 1) % plan.rounds.length), SPOTLIGHT_MS);
  light(index);
}

function light(index) {
  shown = index;
  const id = plan.rounds[index];
  [...$('lobby-rounds').children].forEach((node, i) => node.classList.toggle('active', i === index));
  $('lobby-rule').dataset.round = id;
  $('lobby-rule').replaceChildren(
    el('strong', {}, plan.rounds.length > 1 ? `Manche ${index + 1}` : 'Come si gioca'),
    el('span', {}, roundMeta(id).summary));
}

/* ---------- Countdown ---------- */

let counted = null;

/** Called many times a second: each number is drawn once, so its animation plays once. */
export function renderCountdown(state) {
  const left = countdownLeft(state, Date.now());
  const visible = left !== null && left > -COUNTDOWN_GRACE_S;
  $('countdown').hidden = !visible;
  const number = visible ? Math.min(COUNTDOWN_SECONDS, Math.max(1, Math.ceil(left))) : null;
  if (number === counted) return;
  counted = number;
  if (!visible) return;
  $('manual').close(); // It would stay above the numbers.
  $('countdown').dataset.number = number;
  $('countdown').replaceChildren(el('div', { className: 'countdown-ring' }),
    el('strong', { className: 'tabular' }, String(number)));
}

/* ---------- Players' manual ---------- */

function openManual() {
  const chart = chartName();
  $('manual-chart').hidden = !chart;
  $('manual-chart').replaceChildren(el('strong', {}, 'Classifica ufficiale: '), `${chart}. Fa fede per Hit Parade.`);
  $('manual-rounds').replaceChildren(...[...plan.rounds, 'tiebreak'].map((id) => {
    const { title, summary, prizes } = roundMeta(id);
    return el('article', { className: 'manual-round', dataset: { round: id } },
      el('h4', {}, title), el('p', {}, summary), el('strong', {}, prizes.join(' · ')));
  }));
  $('manual').showModal();
}

/* ---------- Full screen and mouse ---------- */

function wake() {
  $('lobby').classList.add('awake');
  clearTimeout(idle);
  idle = setTimeout(() => $('lobby').classList.remove('awake'), IDLE_MS);
}

export function setupLobby() {
  renderDjPresence(false);
  $('open-manual').addEventListener('click', openManual);
  $('manual-close').addEventListener('click', () => $('manual').close());
  // The dialog has no padding: a click on the element itself is a click outside its content.
  $('manual').addEventListener('click', (event) => {
    if (event.target === $('manual')) $('manual').close();
  });
  $('fullscreen').addEventListener('click', () => {
    document.documentElement.requestFullscreen().catch((error) => console.error('Schermo intero rifiutato', error));
  });
  document.addEventListener('mousemove', wake, { passive: true });
  wake();
}
