/** Audience view: draws the public state and nothing else. No audio, no commands. The first page is in lobby.js. */

import { inLobby, leaders, ranking, roundMeta, timerRemaining } from './state.js';
import { createTvLink } from './sync.js';
import { el, formatTimer, icon, teamColor } from './dom.js';
import { renderCountdown, renderDjPresence, renderLobby, setupLobby, showBuzz } from './lobby.js';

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
    : [state?.round, state?.intro, state?.themes, state?.trackIndex, state?.reveal, state?.auction, state?.rush,
      // Names and colours of the teams on stage.
      (state?.auction || state?.rush) && state.teams.map(({ name, color }) => [name, color])]);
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
  if (!state?.round) return ''; // The lobby is in view.
  if (state.intro) return roundIntro();
  if (state.round === 'hit_parade') return challenge(state.reveal);
  if (state.rush) return state.rush.done ? rushResult(state.rush) : rush(state.rush);
  if (state.reveal) return songReveal(state.reveal);
  return state.auction ? auction(state.auction) : vinyl();
}

/** The rules of the round, on stage until the DJ starts it. */
function roundIntro() {
  const { title, rules, prizes, icon: name, id } = roundMeta(state.round);
  return el('div', { className: 'tv-intro' },
    el('div', { className: 'tv-intro-head' }, icon(`round-${name ?? id}`), el('h1', {}, title)),
    state.themes.length > 0 && el('p', { className: 'tv-intro-themes' }, state.themes.join(', ')),
    el('ol', {}, ...rules.map((rule) => el('li', {}, el('span', {}, rule)))),
    el('div', { className: 'tv-intro-prizes' }, ...prizes.map((prize) => el('strong', {}, prize))));
}

const teamById = (id) => state.teams.find((team) => team.id === id);

function disc() {
  return el('div', { className: 'tv-vinyl' },
    el('div', { className: 'tv-vinyl-label' }, el('div', { className: 'tv-vinyl-hole' })));
}

function vinyl() {
  return el('div', { className: 'tv-vinyl-stage' },
    disc(),
    equalizer(),
    el('p', { className: 'tv-hint' }));
}

const equalizer = () => el('div', { className: 'tv-eq' }, ...Array.from({ length: EQ_BARS }, () => el('i')));

function songReveal({ title, artist, genre, year }) {
  return el('div', { className: 'tv-reveal' },
    el('div', { className: 'tv-reveal-tags' },
      genre && el('div', { className: 'tv-reveal-genre', vars: { '--g-color': genre.color } },
        icon(`genre-${genre.id}`), genre.label),
      year && el('div', { className: 'tv-reveal-year tabular' }, String(year))),
    el('h1', {}, title),
    el('p', {}, artist));
}

/** hit_parade: two cards; the reveal shows the songs, then the ranking, then the year in the middle. */
function challenge(reveal) {
  // Teams may still be writing after the songs are shown, so clock and question stay until the ranking.
  const ranked = Boolean(reveal && 'winner' in reveal);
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
    : !ranked && el('div', { className: 'tv-hp-timer tabular', dataset: { timer: '' } });
  return el('div', { className: 'tv-hp' },
    el('div', { className: 'tv-hp-grid' },
      card('a'),
      el('div', { className: 'tv-hp-center' }, el('div', { className: 'tv-hp-vs' }, 'VS'), middle),
      card('b')),
    el('p', { className: 'tv-hp-note' }, ranked
      ? (reveal.chart ?? '')
      : 'Stessa classifica annuale: chi è più in alto? E di che anno è?'));
}

/** auction: two clues, and below them the bid as it goes down. */
function auction({ genre, year, bid }) {
  const team = teamById(bid.teamId);
  return el('div', { className: 'tv-auction' },
    el('div', { className: 'tv-clues' },
      genre && el('div', { className: 'tv-clue', vars: { '--g-color': genre.color } },
        icon(`genre-${genre.id}`), el('strong', {}, genre.label)),
      year && el('div', { className: 'tv-clue' }, el('strong', { className: 'tv-clue-year tabular' }, String(year)))),
    team || bid.seconds !== null
      ? el('p', { className: 'tv-bid', vars: { '--t-color': team ? teamColor(team) : 'inherit' } },
        team && el('span', { className: 'tv-bid-team' }, team.name),
        bid.seconds !== null && el('span', { className: 'tv-bid-seconds' },
          el('strong', { className: 'tabular' }, String(bid.seconds)), bid.seconds === 1 ? ' secondo' : ' secondi'))
      : el('p', { className: 'tv-bid' }, 'Chi offre meno secondi?'),
    equalizer());
}

function rushTeam({ teamId }) {
  const team = teamById(teamId);
  return el('p', { className: 'tv-rush-team', vars: { '--t-color': team ? teamColor(team) : 'inherit' } }, team?.name ?? '');
}

/** 7x30: the clock is the show; each song appears below it once answered. */
function rush(run) {
  const last = run.songs.at(-1);
  return el('div', { className: 'tv-rush' },
    rushTeam(run),
    el('div', { className: 'tv-rush-timer tabular', dataset: { timer: '' } }),
    el('div', { className: 'tv-rush-bar' }, el('div', { id: 'rush-bar' })),
    el('div', { className: 'tv-rush-dots' }, ...Array.from({ length: state.trackTotal }, (_, i) => {
      const mood = i < run.results.length ? (run.results[i] ? ' right' : ' passed') : i === run.index ? ' now' : '';
      return el('span', { className: `tv-rush-dot${mood}` }, run.results[i] ? '✓' : String(i + 1));
    })),
    last && !run.lastCall
      ? el('p', { className: 'tv-rush-song' }, el('strong', {}, last.title), ` ${last.artist}`)
      : el('p', { className: 'tv-rush-song' }, run.lastCall ? 'Tempo! Ultima risposta?' : run.started ? 'Che canzone è?' : 'Pronti?'));
}

/** 7x30: how the run went, with every song that was played. */
function rushResult(run) {
  const right = run.results.filter(Boolean).length;
  return el('div', { className: 'tv-rush' },
    rushTeam(run),
    el('h1', { className: 'tv-rush-total' }, `${right} su ${state.trackTotal}`),
    el('ul', { className: 'tv-rush-list' }, ...run.songs.map((song, i) => el('li', { className: run.results[i] ? 'right' : '' },
      el('span', { className: 'tv-rush-mark' }, run.results[i] ? '✓' : '–'),
      el('strong', {}, song.title), el('span', {}, song.artist)))));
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
  // The rules already carry the title of the round, much larger.
  $('round').hidden = !meta || state.intro;
  $('progress').hidden = !meta;
  if (!meta) return;
  $('round').replaceChildren(icon(`round-${meta.icon ?? meta.id}`), el('span', {}, meta.title));
  $('progress').hidden = state.intro || state.trackTotal === 0;
  $('progress').replaceChildren(
    `${meta.item} `, el('strong', {}, String(state.trackIndex + 1)), ` / ${state.trackTotal}`);
}

/** The header clock shows only when touched; rounds with a clock on stage use that one. */
function renderTimer() {
  if (!state) return;
  const { timer } = state;
  const left = timerRemaining(timer, Date.now());
  const onStage = $('stage').querySelector('[data-timer]');
  const clock = onStage ?? $('timer');
  $('timer').hidden = Boolean(onStage) || Boolean(state.rush?.done) || (!timer.running && left === timer.total);
  clock.textContent = formatTimer(left);
  clock.classList.toggle('urgent', left <= URGENT_SECONDS);
  // hit_parade: with the songs in view, a clock at zero has nothing left to say.
  if (onStage) onStage.hidden = left === 0 && Boolean(state.reveal);

  const bar = $('rush-bar');
  if (!bar) return;
  bar.style.transform = `scaleX(${left / timer.total})`;
  bar.classList.toggle('urgent', left <= URGENT_SECONDS);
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

/** The lobby until the first round, then the game. */
function renderPage() {
  const lobby = inLobby(state);
  renderLobby(state, lobby);
  renderCountdown(state);
  for (const id of ['header', 'stage', 'scores']) $(id).hidden = lobby;
}

function onState(next) {
  const previous = state;
  state = next;
  renderPage();
  renderHeader();
  renderStage();
  renderTimer();
  $('banner').textContent = state.banner;
  $('banner').hidden = !state.banner;
  if (JSON.stringify(previous?.teams) !== JSON.stringify(state.teams)) renderScores(previous);
}

setupLobby();
renderPage();
createTvLink({ onState, onBuzz: showBuzz, onPresence: renderDjPresence });
setInterval(() => {
  renderTimer();
  renderCountdown(state);
}, 100);
