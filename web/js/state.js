/**
 * Game rules as pure functions: every action takes a state and returns a new one.
 * No DOM, storage or audio here, so everything runs under `node --test`.
 */

export const STATE_VERSION = 1;
export const MATCH_SCHEMA = '1.2';
/** Version of data/cues_patch.json, which follows the archive and not the matches. */
const PATCH_SCHEMA = '1.1';
export const MIN_TEAMS = 2;
export const MAX_TEAMS = 6;
export const MAX_NAME_LENGTH = 18;
export const MAX_BANNER_LENGTH = 80;
export const MAX_CUE_LABEL_LENGTH = 40;
const SCORE_LOG_LIMIT = 50;

/** Each colour is a `--team-<name>` variable in common.css. */
export const TEAM_COLORS = ['coral', 'mint', 'yellow', 'purple', 'blue', 'lime'];

/** Seconds of music a team can bid in the auction. */
export const BIDS = [10, 7, 5, 4, 3, 2, 1];

/** Length of the countdown that goes from the lobby to the first round. */
export const COUNTDOWN_SECONDS = 3;

/**
 * `seconds` is the timer a round starts with; `points` reminds the DJ of the scoring;
 * `rules` and `prizes` fill the page that opens the round on the TV, `summary` its line in the lobby.
 */
const GUESS_THE_SONG = {
  item: 'Brano',
  points: '+1 titolo, +1 artista',
  rules: [
    'Parte la musica: orecchie aperte',
    'La riconoscete? Suonate il pupazzo e rispondete subito',
    'Se sbagliate, la musica riparte per gli altri',
  ],
  prizes: ['+1 titolo', '+1 artista'],
  summary: 'Indovinate titolo e artista, prenotandovi col pupazzo',
};
export const ROUNDS = [
  { id: 'warmup', title: '1. Indovina la Canzone', ...GUESS_THE_SONG },
  {
    id: 'blind_verse', title: '2. Strofa cieca', item: 'Brano', points: '+2 a chi canta la strofa',
    rules: [
      'La canzone parte, poi si ferma all’improvviso',
      'Sapete come continua? Suonate il pupazzo',
      'Cantate la frase dopo: contano le parole, non la voce',
    ],
    prizes: ['+2 a chi la canta giusta'],
    summary: 'La musica si ferma di colpo: cantate la frase che segue',
  },
  {
    id: 'hit_parade', title: '3. Hit Parade', item: 'Sfida', seconds: 30,
    points: '+1 vincitore, +1 anno più vicino o +2 esatto, +1 en plein',
    rules: [
      'Ascoltate due canzoni della stessa classifica annuale',
      'Scrivete la più alta in classifica e l’anno, senza farvi vedere',
      'Avete 30 secondi, poi su i fogli!',
    ],
    prizes: ['+1 canzone giusta', '+1 anno più vicino, +2 se esatto', '+1 se indovinate tutto'],
    summary: 'Due canzoni, stessa classifica: quale era più in alto? E in che anno?',
  },
  {
    id: 'auction', title: '4. Asta musicale', item: 'Brano', points: '+3 a chi vince l’asta, +1 a chi ruba',
    rules: [
      'Avete solo due indizi: il genere e l’anno',
      'Quanti secondi vi bastano? Vince l’asta chi ne chiede meno',
      'Se chi ha vinto sbaglia, la musica riparte e gli altri possono rubare',
    ],
    prizes: ['+3 a chi vince l’asta e indovina', '+1 a chi ruba'],
    summary: 'Solo genere e anno come indizi: gioca chi chiede meno secondi di musica',
  },
  {
    id: '7x30', title: '5. Il 7x30', item: 'Brano', seconds: 30, points: '+1 a brano, automatico',
    rules: [
      'Gioca una squadra alla volta, si parte dall’ultima',
      '7 canzoni in 30 secondi: dite subito il titolo',
      'Non la sapete? Dite «passo» e arriva la prossima',
    ],
    prizes: ['+1 per ogni canzone'],
    summary: 'Una squadra alla volta: 7 canzoni in 30 secondi',
  },
  { id: 'guess', title: 'Indovina la Canzone', ...GUESS_THE_SONG, icon: 'warmup' },
  {
    id: 'tiebreak', title: 'Spareggio', item: 'Brano', points: 'Chi arriva a 2 vince',
    rules: [
      'Giocano solo le squadre in parità',
      'Parte la musica: il primo pupazzo che suona risponde',
      'Bastano il titolo o l’artista',
    ],
    prizes: ['Chi arriva a 2 vince la serata'],
    summary: 'Solo per le squadre in parità: titolo o artista, il più in fretta possibile',
  },
];

/** Rounds of each kind of match. Files without a mode are older, full matches. */
const MODE_ROUNDS = {
  full: ['warmup', 'blind_verse', 'hit_parade', 'auction', '7x30', 'tiebreak'],
  simple: ['guess', 'tiebreak'],
};
const roundIds = (match) => MODE_ROUNDS[match?.mode ?? 'full'];

/** What the DJ can choose; without a match, the rounds of a full one. */
export const matchRounds = (match) => ROUNDS.filter((round) => roundIds(match).includes(round.id));

/** Rounds to announce: the tiebreak is played only if needed. */
const plannedRounds = (match) => roundIds(match).filter((id) => id !== 'tiebreak');
export const FULL_ROUNDS = plannedRounds(null);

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

const NO_BID = { teamId: null, seconds: null };

function idleTimer(total) {
  return { total, remaining: total, endsAt: null, running: false };
}

function freshProgress() {
  return {
    round: null,
    /** The rules are on the TV until the round really starts. */
    intro: false,
    positions: {},
    revealStep: 0,
    side: 'a',
    cueId: null,
    /** auction: {teamId, seconds}, each null until chosen. */
    bid: NO_BID,
    /** 7x30: one entry per team that played, in order; the entry number is also the set of songs. */
    runs: [],
    final: false,
    timer: idleTimer(30),
    audioPlaying: false,
    banner: '',
    /** Lobby: ids of the teams that said they are ready. */
    ready: [],
    /** Lobby: when the countdown ends, in epoch milliseconds; null while it is not running. */
    countdown: null,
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

const isOutdated = (match) => Number(match?.schema_version) < Number(MATCH_SCHEMA);

/** Returns a list of problems, empty when the match can be played. */
export function matchErrors(match) {
  if (!match || typeof match !== 'object' || !match.rounds || typeof match.rounds !== 'object') {
    return ['Il file non è una partita di Sarabanda'];
  }
  if (match.schema_version !== MATCH_SCHEMA) {
    return [isOutdated(match)
      ? 'È stata creata con una versione precedente del gioco: creane una nuova'
      : `Versione ${match.schema_version ?? 'assente'} non supportata, serve la ${MATCH_SCHEMA}`];
  }
  const ids = roundIds(match);
  if (!ids) return [`Modalità "${match.mode}" non supportata`];
  const errors = [];
  if (!match.genres || typeof match.genres !== 'object') errors.push('Manca il dizionario dei generi');

  const checkList = (list, where, check) => {
    if (!Array.isArray(list) || list.length === 0) errors.push(`${where}: nessun brano`);
    else list.forEach((item, i) => errors.push(...check(item, `${where}, n. ${i + 1}`)));
  };
  for (const id of ids.filter((item) => item !== 'hit_parade' && item !== '7x30')) {
    checkList(match.rounds[id]?.tracks, roundMeta(id).title, trackErrors);
  }
  if (!ids.includes('hit_parade')) return errors;

  checkList(match.rounds.hit_parade?.challenges, roundMeta('hit_parade').title, (challenge, where) => [
    ...trackErrors(challenge?.song_a, `${where} A`),
    ...trackErrors(challenge?.song_b, `${where} B`),
    ...(Number.isInteger(challenge?.year) ? [] : [`${where}: manca l'anno`]),
  ]);
  const { title } = roundMeta('7x30');
  const sets = match.rounds['7x30']?.sets;
  if (!Array.isArray(sets) || sets.length === 0) errors.push(`${title}: nessun brano`);
  else sets.forEach((set, i) => checkList(set, `${title}, squadra ${i + 1}`, trackErrors));
  return errors;
}

/** Rebuilds a saved state after a reload; null when it cannot be used. */
export function restoreState(saved) {
  if (!saved || saved.version !== STATE_VERSION || !Array.isArray(saved.teams)) return null;
  const merged = { ...createState(), ...saved };
  // A match of an older version cannot be played, but names, colours and calibrations are still good.
  if (saved.match && isOutdated(saved.match)) return resetGame({ ...merged, match: null });
  if (saved.match && matchErrors(saved.match).length > 0) return null;
  // The page just loaded, so no audio can be playing yet. A countdown must not open a round by surprise.
  const state = { ...merged, audioPlaying: false, countdown: null };
  if (!activeRun(state) || !state.timer.running) return state;
  // The team was not listening while the console was away: give back the time since the last save.
  const { timer } = state;
  const remaining = Math.min(timer.total, timerRemaining(timer, saved.savedAt ?? timer.endsAt));
  return { ...state, timer: { ...timer, remaining, endsAt: null, running: false } };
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
  const run = currentRun(state);
  return {
    // A 7x30 run cannot go on without its team.
    ...(run && !ids.has(run.teamId) && closeRun(state) !== state.runs ? dropRun(state) : state),
    teams: next,
    scoreLog: state.scoreLog.filter((entry) => ids.has(entry.teamId)),
    ready: state.ready.filter((id) => ids.has(id)),
    bid: ids.has(state.bid.teamId) ? state.bid : { ...state.bid, teamId: null },
  };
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
    // In the 7x30 the point came with an answer: both must go, or the TV would show a wrong total.
    runs: last.answer
      ? state.runs.map((run, i) => (i === last.answer.run
        ? { ...run, results: run.results.map((ok, n) => (n === last.answer.song ? false : ok)) }
        : run))
      : state.runs,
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
  return !state.match || state.final === final ? state : { ...state, final, countdown: null };
}

/* ---------- Lobby: the page of the TV before the first round ---------- */

/** Works on the full state and on the public one; null means that nothing was ever sent. */
export const inLobby = (state) => !state?.round && !state?.final;

/** A team says it is ready, or takes it back. */
export function toggleReady(state, teamId) {
  if (!inLobby(state) || !state.teams.some((team) => team.id === teamId)) return state;
  const ready = state.ready.includes(teamId)
    ? state.ready.filter((id) => id !== teamId)
    : [...state.ready, teamId];
  return { ...state, ready };
}

export const canCountDown = (state) => state.match !== null && inLobby(state);

/** Starts the countdown to the first round, or stops it. */
export function toggleCountdown(state, now) {
  if (!canCountDown(state)) return state;
  return { ...state, countdown: state.countdown === null ? now + COUNTDOWN_SECONDS * 1000 : null };
}

/** Seconds left, negative once over; null while no countdown is running. */
export function countdownLeft(state, now) {
  return Number.isFinite(state?.countdown) ? (state.countdown - now) / 1000 : null;
}

/** Opens the first round when the countdown is over. Returns the same state when there is nothing to do. */
export function expireCountdown(state, now) {
  const left = countdownLeft(state, now);
  return left === null || left > 0 ? state : setRound(state, plannedRounds(state.match)[0]);
}

/* ---------- Rounds, tracks and reveal ---------- */

const setsOf = (state) => state.match?.rounds['7x30']?.sets ?? [];

/** 7x30: the last run, finished or not; null before the first one and in the other rounds. */
export const currentRun = (state) => (state.round === '7x30' ? state.runs.at(-1) ?? null : null);

/** 7x30: the run being played, also while it is paused. */
export function activeRun(state) {
  const run = currentRun(state);
  return run && !run.done ? run : null;
}

/** Tracks or challenges of the active round. */
function roundItems(state) {
  if (!state.match || !state.round) return [];
  if (state.round === '7x30') return state.runs.length > 0 ? setsOf(state)[state.runs.length - 1] : [];
  const round = state.match.rounds[state.round];
  return state.round === 'hit_parade' ? round.challenges : round.tracks;
}

export function trackIndex(state) {
  return state.round === '7x30' ? currentRun(state)?.index ?? 0 : state.positions[state.round] ?? 0;
}

export const trackTotal = (state) => roundItems(state).length;

/** The active track, or the active challenge in hit_parade; null when there is none. */
export const currentItem = (state) => roundItems(state)[trackIndex(state)] ?? null;

/** The song in the player: in hit_parade it is the chosen side of the challenge. */
export function currentTrack(state) {
  const item = currentItem(state);
  return item && state.round === 'hit_parade' ? item[`song_${state.side}`] : item;
}

/** Songs likely to be played next, to preload their audio. */
export function upcomingTracks(state) {
  if (state.round === '7x30') {
    const run = activeRun(state);
    // Songs change every few seconds, so two of them must be ready.
    return run
      ? roundItems(state).slice(run.index + 1, run.index + 3)
      : (setsOf(state)[state.runs.length] ?? []).slice(0, 2);
  }
  const next = roundItems(state)[trackIndex(state) + 1];
  if (state.round !== 'hit_parade') return next ? [next] : [];
  const other = currentItem(state)[state.side === 'a' ? 'song_b' : 'song_a'];
  return next ? [other, next.song_a] : [other];
}

/** A timer that ran out belongs to the previous track: its 00:00 must not linger on the TV. */
function enterItem(state) {
  const expired = !state.timer.running && state.timer.remaining === 0;
  return {
    ...state,
    intro: false,
    revealStep: 0,
    side: 'a',
    cueId: null,
    bid: NO_BID,
    final: false,
    countdown: null,
    audioPlaying: false,
    timer: expired ? idleTimer(state.timer.total) : state.timer,
  };
}

/**
 * Opens a round with its rules on the TV; the active one shows them again.
 * Each round remembers its own position, so a wrong click on another round costs nothing.
 */
export function setRound(state, roundId) {
  const meta = roundMeta(roundId);
  if (!state.match || !matchRounds(state.match).includes(meta)) return state;
  const { timer } = state;
  if (roundId === state.round) {
    // Not over a song, a clock or a run already going: the click was a mistake.
    const run = currentRun(state);
    const busy = state.audioPlaying || timer.running || (run?.started && !run.done) || run?.lastCall;
    return { ...state, final: false, intro: state.intro || !busy };
  }
  // The clock of a hit_parade challenge or of a 7x30 run means nothing elsewhere: it would cut the next song.
  const timed = [state.round, roundId].includes('7x30') || state.round === 'hit_parade';
  const stale = timed || (!timer.running && (timer.remaining === timer.total || timer.remaining === 0));
  const next = enterItem({
    ...state,
    runs: closeRun(state),
    round: roundId,
    timer: stale ? idleTimer(meta.seconds ?? timer.total) : timer,
  });
  return { ...next, intro: true };
}

/** The rules leave the TV; anything that starts the round does it too. */
export function startRound(state) {
  return state.intro ? { ...state, intro: false } : state;
}

export function canMove(state, step) {
  const target = trackIndex(state) + step;
  // In the 7x30 only an answer brings the next song.
  return state.round !== '7x30' && target >= 0 && target < trackTotal(state);
}

export function moveTrack(state, step) {
  if (!canMove(state, step)) return state;
  const positions = { ...state.positions, [state.round]: trackIndex(state) + step };
  // In hit_parade the time belongs to one challenge.
  const timer = state.round === 'hit_parade' ? idleTimer(state.timer.total) : state.timer;
  return enterItem({ ...state, positions, timer });
}

/** hit_parade: puts song A or B in the player. */
export function setSide(state, side) {
  if (state.round !== 'hit_parade' || state.side === side) return state;
  return { ...state, side, cueId: null, audioPlaying: false };
}

/** Steps of the reveal. In the 7x30 every song shows up by itself as soon as it is played. */
export const maxRevealStep = (roundId) => ({ hit_parade: 3, '7x30': 0 }[roundId] ?? 1);

export function canReveal(state) {
  return currentItem(state) !== null && !state.intro && state.revealStep < maxRevealStep(state.round);
}

export function revealNext(state) {
  if (!canReveal(state)) return state;
  const revealStep = state.revealStep + 1;
  // The ranking ends the time to write: the clock must not ring over the reveal.
  const timer = state.round === 'hit_parade' && revealStep === 2 ? idleTimer(state.timer.total) : state.timer;
  return { ...state, revealStep, timer, final: false };
}

export function setAudioPlaying(state, playing) {
  if (state.audioPlaying === playing) return state;
  const next = { ...(playing ? startRound(state) : state), audioPlaying: playing };
  // The clues must be in view while a team listens. Elsewhere music may go with the final ranking.
  return playing && state.round === 'auction' && state.revealStep === 0 ? { ...next, final: false } : next;
}

export function setBanner(state, text) {
  return { ...state, banner: text.trim().slice(0, MAX_BANNER_LENGTH) };
}

/* ---------- Auction ---------- */

/** Changes the team or the seconds of the bid; once revealed, the song is over. */
export function setBid(state, change) {
  if (state.round !== 'auction' || state.revealStep > 0) return state;
  return { ...startRound(state), final: false, bid: { ...state.bid, ...change } };
}

export const isBidReady = ({ bid }) => bid.teamId !== null && bid.seconds !== null;

/** Where the music stops by itself: in the auction after the seconds of the bid, elsewhere at the cut of the cue. */
export function stopAt(state) {
  const cue = currentCue(state);
  // In the blind verse the DJ stops the song by hand, so the saved cut is only a hint.
  if (!cue || state.round === 'blind_verse') return null;
  // In the 7x30 silence would cost seconds: only the clock stops the music.
  if (state.round === '7x30') return null;
  if (state.round !== 'auction') return cue.pause_at ?? null;
  // After the reveal the song plays on, for the pleasure of it.
  return state.bid.seconds === null || state.revealStep > 0 ? null : (cue.start_at ?? 0) + state.bid.seconds;
}

/* ---------- 7x30: one run per team ---------- */

/** Runs with the last one over for good, last call included; forgotten when it had not started. */
function closeRun({ runs }) {
  const last = runs.at(-1);
  if (!last || (last.done && !last.lastCall)) return runs;
  return last.started ? [...runs.slice(0, -1), { ...last, done: true, lastCall: false }] : runs.slice(0, -1);
}

const dropRun = (state) => ({
  ...state, runs: closeRun(state), cueId: null, audioPlaying: false, timer: idleTimer(roundMeta('7x30').seconds),
});

/** How many songs the run at this position has. */
export const runLength = (state, position) => setsOf(state)[position]?.length ?? 0;

/** Teams left without songs: a match on some themes has sets only for the teams it was created for. */
export function teamsWithoutSet(state) {
  if (!state.match || !roundIds(state.match).includes('7x30')) return 0;
  const waiting = state.teams.filter((team) => !hasPlayed(state, team.id)).length;
  return Math.max(0, waiting - (setsOf(state).length - state.runs.length));
}

export const hasPlayed = (state, teamId) => state.runs.some((run) => run.teamId === teamId);

export const canStartRun = (state, teamId) => state.round === '7x30' && !activeRun(state)
  && state.runs.length < setsOf(state).length && !hasPlayed(state, teamId);

/** Gives the next set of songs to a team; the clock starts with the first song. */
export function startRun(state, teamId) {
  if (!canStartRun(state, teamId)) return state;
  const run = { teamId, index: 0, results: [], started: false, done: false, lastCall: false };
  return enterItem({ ...state, runs: [...closeRun(state), run], timer: idleTimer(roundMeta('7x30').seconds) });
}

export const canCancelRun = (state) => activeRun(state)?.started === false;

/** A team chosen by mistake gives its songs back, as long as nobody has heard them. */
export function cancelRun(state) {
  if (!canCancelRun(state)) return state;
  const runs = state.runs.slice(0, -1);
  return { ...enterItem({ ...state, runs }), intro: runs.length === 0 };
}

const replaceRun = (state, change) => ({
  ...state,
  runs: [...state.runs.slice(0, -1), { ...state.runs.at(-1), ...change }],
});

/** After the last second one more answer, right or not, closes the run. */
export function canAnswer(state) {
  const run = currentRun(state);
  return Boolean(run?.started && (!run.done || run.lastCall));
}

/** Records the answer with its point, then brings the next song or ends the run. */
export function answerRun(state, correct, now) {
  if (!canAnswer(state)) return state;
  const run = currentRun(state);
  const results = [...run.results, correct];
  const last = run.done || results.length === roundItems(state).length;
  let next = replaceRun({ ...state, final: false }, last
    ? { results, done: true, lastCall: false }
    : { results, index: run.index + 1 });
  if (last && next.timer.running) next = toggleTimer(next, now);
  if (!last) next = { ...next, cueId: null, audioPlaying: false };
  if (!correct) return next;
  const scored = addScore(next, run.teamId, 1);
  if (scored === next) return next; // The team was removed meanwhile.
  const answer = { run: state.runs.length - 1, song: results.length - 1 };
  return { ...scored, scoreLog: [...scored.scoreLog.slice(0, -1), { ...scored.scoreLog.at(-1), answer }] };
}

/* ---------- Cues and calibration ---------- */

const EDITABLE = ['start_at', 'pause_at', 'calibrated', 'label'];
const cueValue = (cue, field) => cue[field] ?? (field === 'calibrated' ? false : null);

/** Cues made for the blind verse alone: the other rounds do not play them. */
export const isBlindOnly = (cue) => Boolean(cue.rounds?.length) && cue.rounds.every((id) => id === 'blind_verse');

/** Cues of a track with the edits of the DJ: changed, added and deleted ones. */
function mergeCues(cues, edits = {}) {
  const known = new Set(cues.map((cue) => cue.id));
  const merged = [
    ...cues.map((cue) => ({ ...cue, ...edits[cue.id] })),
    ...Object.entries(edits).filter(([id]) => !known.has(id)).map(([id, edit]) => ({ id, ...edit })),
  ].filter((cue) => !cue.deleted);
  // A song always needs a cue to play, whatever was deleted in another match.
  return merged.length > 0 ? merged : cues;
}

/** Used when the cue chosen by the match was deleted. */
const fallbackCue = (cues) => cues.find((cue) => !isBlindOnly(cue)) ?? cues[0] ?? null;

function matchTracks(match) {
  return roundIds(match).map((id) => match.rounds[id]).flatMap((round) => [
    ...(round.tracks ?? []),
    ...(round.challenges ?? []).flatMap((challenge) => [challenge.song_a, challenge.song_b]),
    ...(round.sets ?? []).flat(),
  ]);
}

/** The match with every track replaced by `change(track)`. */
function mapTracks(match, change) {
  const rounds = Object.entries(match.rounds).map(([id, round]) => [id, {
    ...round,
    ...(round.tracks && { tracks: round.tracks.map(change) }),
    ...(round.challenges && {
      challenges: round.challenges.map((item) => ({ ...item, song_a: change(item.song_a), song_b: change(item.song_b) })),
    }),
    ...(round.sets && { sets: round.sets.map((set) => set.map(change)) }),
  }]);
  return { ...match, rounds: Object.fromEntries(rounds) };
}

/** Edits not yet contained in the match; those of songs outside it are kept. */
function pendingEdits(edits, match) {
  const tracks = new Map(matchTracks(match).map((track) => [track.song_id, track]));
  const pending = {};
  for (const [songId, cues] of Object.entries(edits)) {
    const track = tracks.get(songId);
    const left = Object.entries(cues).filter(([cueId, edit]) => {
      const cue = track?.cues.find((item) => item.id === cueId);
      if (edit.deleted) return !track || Boolean(cue);
      return !cue || EDITABLE.some((field) => cueValue(cue, field) !== cueValue(edit, field));
    });
    if (left.length > 0) pending[songId] = Object.fromEntries(left);
  }
  return pending;
}

/** Cues of the song in the player, edits included. */
export function currentCues(state) {
  const track = currentTrack(state);
  return track ? mergeCues(track.cues, state.cueEdits[track.song_id]) : [];
}

export function currentCue(state) {
  const id = state.cueId ?? currentTrack(state)?.cue_id;
  const cues = currentCues(state);
  return cues.find((cue) => cue.id === id) ?? fallbackCue(cues);
}

export function setCue(state, cueId) {
  if (currentCue(state)?.id === cueId || !currentCues(state).some((cue) => cue.id === cueId)) return state;
  return { ...state, cueId };
}

/** Tenths, like the clock on screen. */
const toTenths = (seconds) => Math.max(0, Math.round(seconds * 10) / 10);

function putEdit(state, songId, cueId, edit) {
  return { ...state, cueEdits: { ...state.cueEdits, [songId]: { ...state.cueEdits[songId], [cueId]: edit } } };
}

function dropEdit(state, songId, cueId) {
  const { [cueId]: _dropped, ...rest } = state.cueEdits[songId] ?? {};
  const { [songId]: _song, ...others } = state.cueEdits;
  return { ...state, cueEdits: Object.keys(rest).length > 0 ? { ...others, [songId]: rest } : others };
}

/**
 * Changes `start_at`, `pause_at`, `label` or `calibrated` of the active cue.
 * The DJ sets the times by ear, so a new time also makes the cue calibrated.
 */
export function editCue(state, change) {
  const cue = currentCue(state);
  if (!cue) return state;
  const timed = 'start_at' in change || 'pause_at' in change;
  const next = {
    start_at: cue.start_at ?? 0, pause_at: cue.pause_at ?? null, calibrated: timed || Boolean(cue.calibrated), ...change,
  };
  for (const field of ['start_at', 'pause_at']) {
    if (next[field] !== null) next[field] = toTenths(next[field]);
  }
  if (next.pause_at !== null && next.pause_at <= next.start_at) {
    throw new Error("La fine deve venire dopo l'inizio");
  }
  // apply_cues.py refuses the whole patch otherwise.
  if (next.pause_at === null && cue.blind_verse) {
    throw new Error('Con un testo da cantare la fine è obbligatoria');
  }
  // Name and rounds make the patch valid even for a cue missing from the archive.
  const label = change.label?.trim().slice(0, MAX_CUE_LABEL_LENGTH) || cue.label;
  return putEdit(state, currentTrack(state).song_id, cue.id, { ...next, label, rounds: cue.rounds });
}

/** Adds a cue to the song in the player and makes it active. In the blind verse it is only for that round. */
export function addCue(state, id, startAt) {
  const track = currentTrack(state);
  if (!track) return state;
  const labels = currentCues(state).map((cue) => cue.label);
  let number = labels.length + 1;
  while (labels.includes(`Tranche ${number}`)) number += 1;
  return putEdit({ ...state, cueId: id }, track.song_id, id, {
    start_at: toTenths(startAt),
    pause_at: null,
    calibrated: true,
    label: `Tranche ${number}`,
    rounds: [state.round === 'blind_verse' ? 'blind_verse' : 'any'],
  });
}

/** The song must keep a cue that every round can play. */
export function canRemoveCue(state) {
  const cue = currentCue(state);
  const others = currentCues(state).filter((other) => other.id !== cue?.id);
  return others.length > 0 && (isBlindOnly(cue) || others.some((other) => !isBlindOnly(other)));
}

/** False for a cue just added: nobody knows it but this console. */
export const isCueInMatch = (state) => Boolean(
  currentTrack(state)?.cues.some((cue) => cue.id === currentCue(state)?.id),
);

export function removeCue(state) {
  if (!canRemoveCue(state)) return state;
  const { song_id: songId } = currentTrack(state);
  const { id } = currentCue(state);
  const next = isCueInMatch(state) ? putEdit(state, songId, id, { deleted: true }) : dropEdit(state, songId, id);
  return { ...next, cueId: null };
}

/** True when the cue, the active one by default, has changes to save. */
export const isCueEdited = (state, cue = currentCue(state)) => Boolean(
  state.cueEdits[currentTrack(state)?.song_id]?.[cue?.id],
);

/** A cue just added has nothing to go back to: it can only be removed. */
export const canRevertCue = (state) => isCueEdited(state) && isCueInMatch(state);

/** Drops the edits of the active cue and goes back to the values of the match. */
export function revertCue(state) {
  return canRevertCue(state) ? dropEdit(state, currentTrack(state).song_id, currentCue(state).id) : state;
}

export const countEdits = (state) => Object.values(state.cueEdits)
  .reduce((sum, cues) => sum + Object.keys(cues).length, 0);

/**
 * After a save the edits belong to the match too, as if it had been created now.
 * `saved` are the `cueEdits` that were sent: those changed meanwhile stay pending.
 */
export function applySavedCues(state, saved) {
  const pending = {};
  for (const [songId, cues] of Object.entries(state.cueEdits)) {
    const left = Object.entries(cues).filter(([cueId, edit]) => edit !== saved[songId]?.[cueId]);
    if (left.length > 0) pending[songId] = Object.fromEntries(left);
  }
  const update = (track) => {
    if (!saved[track.song_id]) return track;
    const cues = mergeCues(track.cues, saved[track.song_id]);
    const kept = cues.some((cue) => cue.id === track.cue_id);
    return { ...track, cues, cue_id: kept ? track.cue_id : fallbackCue(cues).id };
  };
  return { ...state, cueEdits: pending, match: state.match && mapTracks(state.match, update) };
}

/** True when an edit changes a cue already calibrated: apply_cues.py skips those without --force. */
export const editsNeedForce = (state) => state.match !== null && matchTracks(state.match)
  .some((track) => track.cues.some((cue) => cue.calibrated && state.cueEdits[track.song_id]?.[cue.id]));

/** Content of data/cues_patch.json, in the format read by scripts/apply_cues.py. */
export function cuesPatch(state) {
  return {
    schema_version: PATCH_SCHEMA,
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

/** In the 7x30 every team gets the same time, so the DJ can only stop the clock and start it again. */
export const canSetTimer = (state) => state.round !== '7x30';

export function setTimer(state, seconds) {
  return canSetTimer(state) ? { ...state, timer: idleTimer(seconds) } : state;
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
  // In the 7x30 the clock belongs to a team.
  if (state.round === '7x30' && !activeRun(state)) return state;
  const remaining = left > 0 ? left : timer.total;
  const next = {
    ...startRound(state), final: false, timer: { ...timer, remaining, endsAt: now + remaining * 1000, running: true },
  };
  return activeRun(next) ? replaceRun(next, { started: true }) : next;
}

/** Stops a timer that ran out. Returns the same state when there is nothing to do. */
export function expireTimer(state, now) {
  if (!state.timer.running || timerRemaining(state.timer, now) > 0) return state;
  const next = { ...state, timer: { ...state.timer, remaining: 0, endsAt: null, running: false } };
  return activeRun(next) ? replaceRun(next, { done: true, lastCall: true }) : next;
}

/* ---------- Public state: the only thing the TV ever receives ---------- */

const publicSong = (track) => ({ title: track.title, artist: track.artist });

function publicGenre(state, id) {
  const genre = state.match.genres[id];
  return genre ? { id, label: genre.label, color: genre.color } : null;
}

function publicReveal(state) {
  const item = currentItem(state);
  if (!item || state.revealStep === 0) return null;
  if (state.round !== 'hit_parade') {
    return { ...publicSong(item), genre: publicGenre(state, item.genre), year: item.year ?? null };
  }
  // Songs, then ranking, then year.
  if (state.revealStep === 1) return { a: publicSong(item.song_a), b: publicSong(item.song_b) };
  return {
    winner: item.winner,
    // Without a verified ranking its source would only confuse the audience.
    chart: item.winner ? item.chart : null,
    a: { ...publicSong(item.song_a), peak: item.song_a.peak },
    b: { ...publicSong(item.song_b), peak: item.song_b.peak },
    ...(state.revealStep >= 3 ? { year: item.year } : {}),
  };
}

/** auction: genre and year are the clues of the game, so they are public from the start of each song. */
function publicAuction(state) {
  const item = currentItem(state);
  if (state.round !== 'auction' || !item || state.intro) return null;
  return { genre: publicGenre(state, item.genre), year: item.year ?? null, bid: { ...state.bid } };
}

/** 7x30: the songs already answered; the last one stays secret until its last call is over. */
function publicRush(state) {
  const run = currentRun(state);
  if (!run || !state.teams.some((team) => team.id === run.teamId)) return null;
  const over = run.done && !run.lastCall;
  const heard = run.started ? run.index + (over ? 1 : 0) : 0;
  return {
    teamId: run.teamId,
    index: run.index,
    results: [...run.results],
    started: run.started,
    lastCall: run.lastCall,
    done: over,
    songs: roundItems(state).slice(0, heard).map(publicSong),
  };
}

/** Until a round opens: what the lobby announces, and who is ready. */
function publicLobby({ match, ready }) {
  return {
    rounds: plannedRounds(match),
    themes: [...(match?.themes ?? [])],
    // The DJ declares the source before playing, so it is no secret.
    chart: match?.rounds.hit_parade?.challenges[0].chart ?? null,
    ready: [...ready],
  };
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
    lobby: round ? null : publicLobby(state),
    countdown: state.countdown,
    intro: round !== null && state.intro,
    themes: round ? [...(state.match.themes ?? [])] : [],
    trackIndex: round ? trackIndex(state) : 0,
    trackTotal: round ? trackTotal(state) : 0,
    revealStep: state.revealStep,
    reveal: publicReveal(state),
    side: round === 'hit_parade' ? state.side : null,
    final: state.final,
    auction: publicAuction(state),
    rush: publicRush(state),
    timer: { ...state.timer },
    audioPlaying: state.audioPlaying,
    banner: state.banner,
  };
}
