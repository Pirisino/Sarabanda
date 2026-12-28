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

/** `seconds` is the timer a round starts with; `points` reminds the DJ of the scoring. */
export const ROUNDS = [
  { id: 'warmup', title: '1. Riscaldamento', item: 'Brano', points: '+1 titolo, +1 artista' },
  { id: 'blind_verse', title: '2. Strofa cieca', item: 'Brano', points: '+2 a chi canta la strofa' },
  {
    id: 'hit_parade', title: '3. Hit Parade', item: 'Sfida', seconds: 30,
    points: '+1 vincitore, +1 anno più vicino o +2 esatto, +1 en plein',
  },
  { id: 'cross_genre', title: '4. Generi incrociati', item: 'Brano', points: '+2, +3 se no-look' },
  { id: '7x30', title: '5. Il 7x30', item: 'Brano', seconds: 60, points: '+1 a brano, +2 a chi è ultimo' },
  { id: 'tiebreak', title: 'Spareggio', item: 'Brano', points: 'Chi arriva a 2 vince' },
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
    side: 'a',
    cueId: null,
    selectedGenre: null,
    usedTracks: {},
    final: false,
    timer: idleTimer(30),
    audioPlaying: false,
    banner: '',
    scoreLog: [],
  };
}

export function createState() {
  // Calibration work is not game progress: neither a reset nor a new match may lose it.
  return { version: STATE_VERSION, match: null, teams: defaultTeams(), cueEdits: {}, ...freshProgress() };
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
    ...(Number.isInteger(challenge?.year) ? [] : [`${where}: manca l'anno`]),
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

/** Starts a new match: teams stay, scores and progress restart, calibrations already in it are dropped. */
export function loadMatch(state, match) {
  const errors = matchErrors(match);
  if (errors.length > 0) throw new Error(errors.slice(0, 3).join('; '));
  return resetGame({ ...state, match, cueEdits: pendingEdits(state.cueEdits, match) });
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

/** Teams from first to last; equal scores share the place (1, 1, 3). */
export function ranking(teams) {
  return teams
    .map((team) => ({ ...team, place: 1 + teams.filter((other) => other.score > team.score).length }))
    .sort((a, b) => a.place - b.place);
}

/** Shows or hides the final ranking on the TV. */
export function setFinal(state, final) {
  return !state.match || state.final === final ? state : { ...state, final };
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

/** The song in the player: in hit_parade it is the chosen side of the challenge. */
export function currentTrack(state) {
  const item = currentItem(state);
  return item && state.round === 'hit_parade' ? item[`song_${state.side}`] : item;
}

/** Songs likely to be played next, to preload their audio. */
export function upcomingTracks(state) {
  const next = roundItems(state)?.[trackIndex(state) + 1];
  if (state.round !== 'hit_parade') return next ? [next] : [];
  const other = currentItem(state)[state.side === 'a' ? 'song_b' : 'song_a'];
  return next ? [other, next.song_a] : [other];
}

/** A timer that ran out belongs to the previous track: its 00:00 must not linger on the TV. */
function enterItem(state) {
  const expired = !state.timer.running && state.timer.remaining === 0;
  return {
    ...state,
    revealStep: 0,
    side: 'a',
    cueId: null,
    final: false,
    audioPlaying: false,
    timer: expired ? idleTimer(state.timer.total) : state.timer,
  };
}

/** Each round remembers its own position, so a wrong click on another round costs nothing. */
export function setRound(state, roundId) {
  const meta = roundMeta(roundId);
  if (!state.match || !meta) return state;
  if (roundId === state.round) return setFinal(state, false);
  const { timer } = state;
  // Time left over from a hit_parade challenge means nothing in another round.
  const stale = !timer.running
    && (timer.remaining === timer.total || timer.remaining === 0 || state.round === 'hit_parade');
  // The drawn genre stays: a wrong click on another round must not burn its track.
  return enterItem({
    ...state,
    round: roundId,
    timer: meta.seconds && stale ? idleTimer(meta.seconds) : timer,
  });
}

export function canMove(state, step) {
  const items = roundItems(state);
  const target = trackIndex(state) + step;
  return items !== null && target >= 0 && target < items.length;
}

export function moveTrack(state, step) {
  if (!canMove(state, step)) return state;
  const positions = { ...state.positions, [state.round]: trackIndex(state) + step };
  // In hit_parade the time belongs to one challenge.
  const timer = state.round === 'hit_parade' ? idleTimer(state.timer.total) : state.timer;
  return enterItem({ ...state, positions, timer });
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

export const canUndoDraw = (state) => state.round === 'cross_genre'
  && state.selectedGenre !== null && state.revealStep === 0;

/** cross_genre: a genre chosen by mistake gives its track back. */
export function undoDraw(state) {
  if (!canUndoDraw(state)) return state;
  const genre = state.selectedGenre;
  const usedTracks = { ...state.usedTracks, [genre]: state.usedTracks[genre] - 1 };
  return enterItem({ ...state, selectedGenre: null, usedTracks });
}

/** hit_parade: puts song A or B in the player. */
export function setSide(state, side) {
  if (state.round !== 'hit_parade' || state.side === side) return state;
  return { ...state, side, cueId: null, audioPlaying: false };
}

export const maxRevealStep = (roundId) => (roundId === 'hit_parade' ? 2 : 1);

export function canReveal(state) {
  return currentItem(state) !== null && state.revealStep < maxRevealStep(state.round);
}

export function revealNext(state) {
  return canReveal(state) ? { ...state, revealStep: state.revealStep + 1, final: false } : state;
}

export function setAudioPlaying(state, playing) {
  return state.audioPlaying === playing ? state : { ...state, audioPlaying: playing };
}

export function setBanner(state, text) {
  return { ...state, banner: text.trim().slice(0, MAX_BANNER_LENGTH) };
}

/* ---------- Cues and calibration ---------- */

const EDITABLE = ['start_at', 'pause_at', 'calibrated'];
const cueValue = (cue, field) => cue[field] ?? (field === 'calibrated' ? false : null);

function matchTracks(match) {
  const { rounds } = match;
  return [
    ...['warmup', 'blind_verse', '7x30', 'tiebreak'].flatMap((id) => rounds[id].tracks),
    ...rounds.hit_parade.challenges.flatMap((challenge) => [challenge.song_a, challenge.song_b]),
    ...Object.values(rounds.cross_genre.pools).flat(),
  ];
}

/** Edits not yet contained in the match; those of songs outside it are kept. */
function pendingEdits(edits, match) {
  const tracks = new Map(matchTracks(match).map((track) => [track.song_id, track]));
  const pending = {};
  for (const [songId, cues] of Object.entries(edits)) {
    const left = Object.entries(cues).filter(([cueId, edit]) => {
      const cue = tracks.get(songId)?.cues.find((item) => item.id === cueId);
      return !cue || EDITABLE.some((field) => cueValue(cue, field) !== cueValue(edit, field));
    });
    if (left.length > 0) pending[songId] = Object.fromEntries(left);
  }
  return pending;
}

/** Cues of the song in the player, calibrations included. */
export function currentCues(state) {
  const track = currentTrack(state);
  return track?.cues.map((cue) => ({ ...cue, ...state.cueEdits[track.song_id]?.[cue.id] })) ?? [];
}

export function currentCue(state) {
  const id = state.cueId ?? currentTrack(state)?.cue_id;
  return currentCues(state).find((cue) => cue.id === id) ?? null;
}

export function setCue(state, cueId) {
  if (currentCue(state)?.id === cueId || !currentCues(state).some((cue) => cue.id === cueId)) return state;
  return { ...state, cueId };
}

/**
 * Changes `start_at`, `pause_at` or `calibrated` of the active cue.
 * New times must be checked by ear again, so they clear `calibrated`.
 */
export function editCue(state, change) {
  const cue = currentCue(state);
  if (!cue) return state;
  const next = { start_at: cue.start_at ?? 0, pause_at: cue.pause_at ?? null, calibrated: false, ...change };
  for (const field of ['start_at', 'pause_at']) {
    // Tenths, like the clock on screen.
    if (next[field] !== null) next[field] = Math.max(0, Math.round(next[field] * 10) / 10);
  }
  if (next.pause_at !== null && next.pause_at <= next.start_at) {
    throw new Error("Lo stop deve venire dopo l'inizio");
  }
  const { song_id: songId, cues } = currentTrack(state);
  // The rest makes the exported patch valid even for a cue missing from the archive.
  const { label, rounds } = cues.find((item) => item.id === cue.id);
  // apply_cues.py refuses the whole patch otherwise.
  if (next.pause_at === null && rounds?.includes('blind_verse')) {
    throw new Error('Nella Strofa cieca lo stop è obbligatorio');
  }
  const edit = { ...next, label, rounds };
  const songEdits = { ...state.cueEdits[songId], [cue.id]: edit };
  return { ...state, cueEdits: { ...state.cueEdits, [songId]: songEdits } };
}

/** Drops the calibration of the active cue and goes back to the values of the match. */
export function revertCue(state) {
  const songId = currentTrack(state)?.song_id;
  const cueId = currentCue(state)?.id;
  if (!state.cueEdits[songId]?.[cueId]) return state;
  const { [cueId]: _dropped, ...rest } = state.cueEdits[songId];
  const { [songId]: _song, ...others } = state.cueEdits;
  return { ...state, cueEdits: Object.keys(rest).length > 0 ? { ...others, [songId]: rest } : others };
}

export const isCueEdited = (state) => Boolean(
  state.cueEdits[currentTrack(state)?.song_id]?.[currentCue(state)?.id],
);

export const countEdits = (state) => Object.values(state.cueEdits)
  .reduce((sum, cues) => sum + Object.keys(cues).length, 0);

/** True when an edit changes a cue already calibrated: apply_cues.py skips those without --force. */
export const editsNeedForce = (state) => state.match !== null && matchTracks(state.match)
  .some((track) => track.cues.some((cue) => cue.calibrated && state.cueEdits[track.song_id]?.[cue.id]));

/** Content of data/cues_patch.json, in the format read by scripts/apply_cues.py. */
export function cuesPatch(state) {
  return {
    schema_version: MATCH_SCHEMA,
    patches: Object.entries(state.cueEdits).map(([songId, cues]) => ({
      song_id: songId,
      cues: Object.entries(cues).map(([id, edit]) => ({ id, ...edit })),
    })),
  };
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
    // Without a verified ranking its source would only confuse the audience.
    chart: item.winner ? item.chart : null,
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
    side: round === 'hit_parade' ? state.side : null,
    final: state.final,
    selectedGenre: round === 'cross_genre' ? state.selectedGenre : null,
    genres: publicGenres(state),
    timer: { ...state.timer },
    audioPlaying: state.audioPlaying,
    banner: state.banner,
  };
}
