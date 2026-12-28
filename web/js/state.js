/**
 * Game rules as pure functions: every action takes a state and returns a new one.
 * No DOM, storage or audio here, so everything runs under `node --test`.
 */

export const STATE_VERSION = 1;
export const MATCH_SCHEMA = '1.1';
export const MIN_TEAMS = 2;
export const MAX_TEAMS = 6;
export const MAX_NAME_LENGTH = 18;
export const MAX_BANNER_LENGTH = 80;
const SCORE_LOG_LIMIT = 50;

/** Each colour is a `--team-<name>` variable in common.css. */
export const TEAM_COLORS = ['coral', 'mint', 'yellow', 'purple', 'blue', 'lime'];

/** `ready: false` hides a round from play until its console view exists (phase 3). */
export const ROUNDS = [
  { id: 'warmup', title: '1. Riscaldamento', item: 'Brano', ready: true },
  { id: 'blind_verse', title: '2. Strofa cieca', item: 'Brano', ready: false },
  { id: 'hit_parade', title: '3. Hit Parade', item: 'Sfida', ready: false },
  { id: 'cross_genre', title: '4. Generi incrociati', item: 'Brano', ready: false },
  { id: '7x30', title: '5. Il 7x30', item: 'Brano', ready: false },
  { id: 'tiebreak', title: 'Spareggio', item: 'Brano', ready: true },
];

export const roundMeta = (roundId) => ROUNDS.find((round) => round.id === roundId) ?? null;

/* ---------- Creation, validation, restore ---------- */

export function defaultTeams(count = 4) {
  return TEAM_COLORS.slice(0, count).map((color, i) => ({
    id: `t${i + 1}`,
    name: `Squadra ${i + 1}`,
    color,
    score: 0,
  }));
}

function idleTimer(total) {
  return { total, remaining: total, endsAt: null, running: false };
}

function freshProgress() {
  return {
    round: null,
    positions: {},
    revealStep: 0,
    selectedGenre: null,
    usedTracks: {},
    timer: idleTimer(30),
    audioPlaying: false,
    banner: '',
    scoreLog: [],
  };
}

export function createState() {
  return { version: STATE_VERSION, match: null, teams: defaultTeams(), ...freshProgress() };
}

function trackErrors(track, where) {
  if (!track || typeof track !== 'object') return [`${where}: brano mancante`];
  const errors = [];
  for (const field of ['song_id', 'title', 'artist', 'genre']) {
    if (typeof track[field] !== 'string' || !track[field]) errors.push(`${where}: manca "${field}"`);
  }
  if (!track.sources || typeof track.sources !== 'object') errors.push(`${where}: manca "sources"`);
  if (!Array.isArray(track.cues) || !track.cues.some((cue) => cue?.id === track.cue_id)) {
    errors.push(`${where}: la cue "${track.cue_id}" non esiste`);
  }
  return errors;
}

/** Returns a list of problems, empty when the match can be played. */
export function matchErrors(match) {
  if (!match || typeof match !== 'object' || !match.rounds || typeof match.rounds !== 'object') {
    return ['Il file non è una partita di Sarabanda'];
  }
  if (match.schema_version !== MATCH_SCHEMA) {
    return [`Versione ${match.schema_version ?? 'assente'} non supportata, serve la ${MATCH_SCHEMA}`];
  }
  const errors = [];
  if (!match.genres || typeof match.genres !== 'object') errors.push('Manca il dizionario dei generi');

  const checkList = (list, where, check) => {
    if (!Array.isArray(list) || list.length === 0) errors.push(`${where}: nessun brano`);
    else list.forEach((item, i) => errors.push(...check(item, `${where}, n. ${i + 1}`)));
  };
  for (const id of ['warmup', 'blind_verse', '7x30', 'tiebreak']) {
    checkList(match.rounds[id]?.tracks, roundMeta(id).title, trackErrors);
  }
  checkList(match.rounds.hit_parade?.challenges, roundMeta('hit_parade').title, (challenge, where) => [
    ...trackErrors(challenge?.song_a, `${where} A`),
    ...trackErrors(challenge?.song_b, `${where} B`),
  ]);
  const pools = Object.entries(match.rounds.cross_genre?.pools ?? {});
  if (pools.length === 0) errors.push(`${roundMeta('cross_genre').title}: nessun genere`);
  for (const [genre, pool] of pools) {
    checkList(pool, `${roundMeta('cross_genre').title}, ${genre}`, trackErrors);
  }
  return errors;
}

/** Rebuilds a saved state after a reload; null when it cannot be used. */
export function restoreState(saved) {
  if (!saved || saved.version !== STATE_VERSION || !Array.isArray(saved.teams)) return null;
  if (saved.match && matchErrors(saved.match).length > 0) return null;
  // The page just loaded, so no audio can be playing yet.
  return { ...createState(), ...saved, audioPlaying: false };
}

/** Starts a new match: teams stay, scores and progress restart. */
export function loadMatch(state, match) {
  const errors = matchErrors(match);
  if (errors.length > 0) throw new Error(errors.slice(0, 3).join('; '));
  return resetGame({ ...state, match });
}

export function resetGame(state) {
  return {
    ...state,
    ...freshProgress(),
    teams: state.teams.map((team) => ({ ...team, score: 0 })),
  };
}

export function hasProgress(state) {
  return state.round !== null || state.teams.some((team) => team.score > 0);
}

/* ---------- Teams and scores ---------- */

/** Applies the team setup; a team keeps its score as long as its id survives. */
export function setTeams(state, teams) {
  if (teams.length < MIN_TEAMS || teams.length > MAX_TEAMS) {
    throw new Error(`Servono da ${MIN_TEAMS} a ${MAX_TEAMS} squadre`);
  }
  if (new Set(teams.map((team) => team.color)).size !== teams.length) {
    throw new Error('Ogni squadra deve avere un colore diverso');
  }
  const scores = new Map(state.teams.map((team) => [team.id, team.score]));
  const next = teams.map(({ id, name, color }, i) => ({
    id,
    name: name.trim().slice(0, MAX_NAME_LENGTH) || `Squadra ${i + 1}`,
    color,
    score: scores.get(id) ?? 0,
  }));
  const ids = new Set(next.map((team) => team.id));
  return { ...state, teams: next, scoreLog: state.scoreLog.filter((entry) => ids.has(entry.teamId)) };
}

function shiftScore(teams, teamId, delta) {
  return teams.map((team) => (team.id === teamId ? { ...team, score: team.score + delta } : team));
}

/** Scores never go below zero; the log keeps the points really applied, so undo is exact. */
export function addScore(state, teamId, delta) {
  const team = state.teams.find((item) => item.id === teamId);
  if (!team) return state;
  const applied = Math.max(-team.score, delta);
  if (applied === 0) return state;
  return {
    ...state,
    teams: shiftScore(state.teams, teamId, applied),
    scoreLog: [...state.scoreLog, { teamId, delta: applied }].slice(-SCORE_LOG_LIMIT),
  };
}

export function undoScore(state) {
  const last = state.scoreLog.at(-1);
  if (!last) return state;
  return {
    ...state,
    teams: shiftScore(state.teams, last.teamId, -last.delta),
    scoreLog: state.scoreLog.slice(0, -1),
  };
}

/** Ids of the teams in the lead, empty while everybody is at zero. */
export function leaders(teams) {
  const best = Math.max(...teams.map((team) => team.score));
  return best > 0 ? teams.filter((team) => team.score === best).map((team) => team.id) : [];
}

/* ---------- Rounds, tracks and reveal ---------- */

const poolsOf = (state) => state.match?.rounds.cross_genre.pools ?? {};

/** Tracks or challenges of the active round; null in cross_genre, which draws from pools. */
function roundItems(state) {
  if (!state.match || !state.round || state.round === 'cross_genre') return null;
  const round = state.match.rounds[state.round];
  return state.round === 'hit_parade' ? round.challenges : round.tracks;
}

export function trackIndex(state) {
  if (state.round === 'cross_genre') {
    return Object.values(state.usedTracks).reduce((sum, used) => sum + used, 0) - 1;
  }
  return state.positions[state.round] ?? 0;
}

export function trackTotal(state) {
  return roundItems(state)?.length ?? Object.values(poolsOf(state)).flat().length;
}

/** The active track, or the active challenge in hit_parade; null when there is none. */
export function currentItem(state) {
  if (!state.match || !state.round) return null;
  if (state.round === 'cross_genre') {
    if (!state.selectedGenre) return null;
    return poolsOf(state)[state.selectedGenre][state.usedTracks[state.selectedGenre] - 1];
  }
  return roundItems(state)[trackIndex(state)];
}

/** The item that follows, used to preload its audio. */
export function nextItem(state) {
  return roundItems(state)?.[trackIndex(state) + 1] ?? null;
}

/** A timer that ran out belongs to the previous track: its 00:00 must not linger on the TV. */
function enterItem(state) {
  const expired = !state.timer.running && state.timer.remaining === 0;
  return {
    ...state,
    revealStep: 0,
    audioPlaying: false,
    timer: expired ? idleTimer(state.timer.total) : state.timer,
  };
}

/** Each round remembers its own position, so a wrong click on another round costs nothing. */
export function setRound(state, roundId) {
  if (!state.match || !roundMeta(roundId) || roundId === state.round) return state;
  return enterItem({ ...state, round: roundId, selectedGenre: null });
}

export function canMove(state, step) {
  const items = roundItems(state);
  const target = trackIndex(state) + step;
  return items !== null && target >= 0 && target < items.length;
}

export function moveTrack(state, step) {
  if (!canMove(state, step)) return state;
  const positions = { ...state.positions, [state.round]: trackIndex(state) + step };
  return enterItem({ ...state, positions });
}

/** cross_genre: draws the next track of a genre; an empty pool is left alone. */
export function drawGenre(state, genre) {
  const used = state.usedTracks[genre] ?? 0;
  if (state.round !== 'cross_genre' || used >= (poolsOf(state)[genre]?.length ?? 0)) return state;
  return enterItem({
    ...state,
    selectedGenre: genre,
    usedTracks: { ...state.usedTracks, [genre]: used + 1 },
  });
}

/** cross_genre: back to the grid. */
export function clearGenre(state) {
  return enterItem({ ...state, selectedGenre: null });
}

export const maxRevealStep = (roundId) => (roundId === 'hit_parade' ? 2 : 1);

export function canReveal(state) {
  return currentItem(state) !== null && state.revealStep < maxRevealStep(state.round);
}

export function revealNext(state) {
  return canReveal(state) ? { ...state, revealStep: state.revealStep + 1 } : state;
}

export function setAudioPlaying(state, playing) {
  return state.audioPlaying === playing ? state : { ...state, audioPlaying: playing };
}

export function setBanner(state, text) {
  return { ...state, banner: text.trim().slice(0, MAX_BANNER_LENGTH) };
}

/* ---------- Timer ---------- */

/** Seconds left. Each window computes this by itself from `endsAt`, so no drift builds up. */
export function timerRemaining(timer, now) {
  return timer.running ? Math.max(0, (timer.endsAt - now) / 1000) : timer.remaining;
}

export function setTimer(state, seconds) {
  return { ...state, timer: idleTimer(seconds) };
}

export function resetTimer(state) {
  return setTimer(state, state.timer.total);
}

export function toggleTimer(state, now) {
  const { timer } = state;
  const left = timerRemaining(timer, now);
  if (timer.running) {
    return { ...state, timer: { ...timer, remaining: left, endsAt: null, running: false } };
  }
  const remaining = left > 0 ? left : timer.total;
  return { ...state, timer: { ...timer, remaining, endsAt: now + remaining * 1000, running: true } };
}

/** Stops a timer that ran out. Returns the same state when there is nothing to do. */
export function expireTimer(state, now) {
  if (!state.timer.running || timerRemaining(state.timer, now) > 0) return state;
  return { ...state, timer: { ...state.timer, remaining: 0, endsAt: null, running: false } };
}

/* ---------- Public state: the only thing the TV ever receives ---------- */

const publicSong = (track) => ({ title: track.title, artist: track.artist });

function publicReveal(state) {
  const item = currentItem(state);
  if (!item || state.revealStep === 0) return null;
  if (state.round !== 'hit_parade') {
    const genre = state.match.genres[item.genre];
    return {
      ...publicSong(item),
      genre: genre ? { id: item.genre, label: genre.label, color: genre.color } : null,
    };
  }
  return {
    winner: item.winner,
    chart: item.chart,
    a: { ...publicSong(item.song_a), peak: item.song_a.peak },
    b: { ...publicSong(item.song_b), peak: item.song_b.peak },
    ...(state.revealStep >= 2 ? { year: item.year } : {}),
  };
}

function publicGenres(state) {
  if (state.round !== 'cross_genre') return null;
  return Object.entries(poolsOf(state)).map(([id, pool]) => ({
    id,
    label: state.match.genres[id]?.label ?? id,
    color: state.match.genres[id]?.color ?? null,
    left: pool.length - (state.usedTracks[id] ?? 0),
  }));
}

/**
 * Built field by field on purpose: anything added to the full state stays
 * private until someone lists it here.
 */
export function toPublicState(state) {
  const round = state.match ? state.round : null;
  return {
    teams: state.teams.map(({ id, name, color, score }) => ({ id, name, color, score })),
    round,
    trackIndex: round ? trackIndex(state) : 0,
    trackTotal: round ? trackTotal(state) : 0,
    revealStep: state.revealStep,
    reveal: publicReveal(state),
    selectedGenre: state.selectedGenre,
    genres: publicGenres(state),
    timer: { ...state.timer },
    audioPlaying: state.audioPlaying,
    banner: state.banner,
  };
}
