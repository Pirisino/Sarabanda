import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as game from '../web/js/state.js';

/** Every answer carries the SECRET marker, so a leak is a plain text search. */
function track(id, extra = {}) {
  return {
    song_id: `SECRET-${id}`,
    title: `SECRET title ${id}`,
    artist: `SECRET artist ${id}`,
    genre: 'rock',
    year: 1987,
    sources: { local_file: `audio/SECRET-${id}.mp3` },
    cue_id: 'SECRET-cue',
    cues: [{ id: 'SECRET-cue', start_at: 1, pause_at: 2, blind_verse: { next_lyric: 'SECRET lyric' } }],
    ...extra,
  };
}
const tracks = (prefix, count) => Array.from({ length: count }, (_, i) => track(`${prefix}${i}`));

function match() {
  return {
    schema_version: '1.1',
    id: 'match_test',
    genres: { rock: { label: 'Rock', color: '#EF4444' }, pop: { label: 'Pop', color: '#06B6D4' } },
    rounds: {
      warmup: { tracks: tracks('w', 3) },
      blind_verse: { tracks: tracks('b', 2) },
      hit_parade: {
        challenges: [0, 1].map((i) => ({
          pair_id: `SECRET-pair-${i}`,
          year: 1995,
          chart: 'SECRET chart',
          winner: 'a',
          song_a: track(`ha${i}`, { peak: 1 }),
          song_b: track(`hb${i}`, { peak: 5 }),
        })),
      },
      cross_genre: { pools: { rock: tracks('r', 2), pop: tracks('p', 2) } },
      '7x30': { tracks: tracks('s', 2) },
      tiebreak: { tracks: tracks('t', 3) },
    },
  };
}
const loaded = () => game.loadMatch(game.createState(), match());
const enter = (round) => {
  const state = game.setRound(loaded(), round);
  return round === 'cross_genre' ? game.drawGenre(state, 'rock') : state;
};
const publicText = (state) => JSON.stringify(game.toPublicState(state));

for (const { id } of game.ROUNDS) {
  test(`${id}: nothing secret reaches the TV before the reveal`, () => {
    const text = publicText(enter(id));
    assert.doesNotMatch(text, /SECRET/);
    assert.doesNotMatch(text, /1987|1995|winner|peak/);
  });

  test(`${id}: a reveal never exposes ids, files, cues, lyrics or other tracks`, () => {
    let state = enter(id);
    while (game.canReveal(state)) {
      state = game.revealNext(state);
      const text = publicText(state);
      assert.doesNotMatch(text, /SECRET-|lyric|local_file|1987/);
      const titles = new Set(text.match(/SECRET title \w+/g));
      assert.equal(titles.size, id === 'hit_parade' ? 2 : 1);
    }
    assert.equal(state.revealStep, game.maxRevealStep(id));
    assert.equal(game.revealNext(state), state);
  });

  test(`${id}: leaving a revealed track hides the answer again`, () => {
    const revealed = game.revealNext(enter(id));
    const next = id === 'cross_genre' ? game.drawGenre(revealed, 'pop') : game.moveTrack(revealed, 1);
    assert.notEqual(next, revealed);
    assert.doesNotMatch(publicText(next), /SECRET/);
    const elsewhere = game.setRound(revealed, id === 'warmup' ? 'tiebreak' : 'warmup');
    assert.doesNotMatch(publicText(elsewhere), /SECRET/);
  });
}

test('hit_parade: winner first, year only at the second step', () => {
  const first = game.revealNext(enter('hit_parade'));
  assert.equal(game.toPublicState(first).reveal.winner, 'a');
  assert.doesNotMatch(publicText(first), /1995/);
  assert.equal(game.toPublicState(game.revealNext(first)).reveal.year, 1995);
});

test('public state lists exactly the agreed fields', () => {
  assert.deepEqual(Object.keys(game.toPublicState({ ...loaded(), extra: 'x' })).sort(), [
    'audioPlaying', 'banner', 'final', 'genres', 'reveal', 'revealStep', 'round', 'selectedGenre', 'side',
    'teams', 'timer', 'trackIndex', 'trackTotal',
  ]);
});

test('before a match or a round the TV gets only the teams', () => {
  for (const state of [game.createState(), loaded()]) {
    const shown = game.toPublicState(state);
    assert.equal(shown.round, null);
    assert.equal(shown.reveal, null);
    assert.equal(shown.teams.length, 4);
    assert.equal(game.canReveal(state), false);
  }
});

test('scores never go below zero and undo is exact', () => {
  let state = game.addScore(game.createState(), 't1', 1);
  state = game.addScore(state, 't1', -3);
  assert.equal(state.teams[0].score, 0);
  assert.equal(game.addScore(state, 't1', -1), state);
  state = game.undoScore(state);
  assert.equal(state.teams[0].score, 1);
  state = game.undoScore(state);
  assert.equal(state.teams[0].score, 0);
  assert.equal(game.undoScore(state), state);
});

test('undo gives back the points of the right team', () => {
  let state = game.addScore(game.createState(), 't1', 2);
  state = game.addScore(state, 't2', 3);
  state = game.undoScore(state);
  assert.deepEqual(state.teams.map((team) => team.score), [2, 0, 0, 0]);
});

test('ties share the lead, nobody leads at zero', () => {
  let state = game.createState();
  assert.deepEqual(game.leaders(state.teams), []);
  state = game.addScore(game.addScore(state, 't1', 2), 't3', 2);
  assert.deepEqual(game.leaders(state.teams), ['t1', 't3']);
});

test('team setup keeps scores and drops the log of removed teams', () => {
  let state = game.addScore(game.addScore(game.createState(), 't1', 2), 't2', 1);
  state = game.setTeams(state, [
    { id: 't2', name: '  Lupi  ', color: 'lime' },
    { id: 'new', name: '', color: 'coral' },
  ]);
  assert.deepEqual(state.teams, [
    { id: 't2', name: 'Lupi', color: 'lime', score: 1 },
    { id: 'new', name: 'Squadra 2', color: 'coral', score: 0 },
  ]);
  assert.deepEqual(state.scoreLog, [{ teamId: 't2', delta: 1 }]);
});

test('team setup refuses wrong sizes and repeated colours', () => {
  const state = game.createState();
  assert.throws(() => game.setTeams(state, state.teams.slice(0, 1)), /Servono da 2 a 6/);
  assert.throws(() => game.setTeams(state, game.defaultTeams(6).concat({ id: 'x', name: 'x', color: 'z' })), /Servono/);
  assert.throws(
    () => game.setTeams(state, state.teams.map((team) => ({ ...team, color: 'mint' }))),
    /colore diverso/,
  );
});

test('moving stops at both ends and stops the vinyl', () => {
  let state = enter('warmup');
  assert.equal(game.moveTrack(state, -1), state);
  state = game.moveTrack(game.setAudioPlaying(state, true), 1);
  assert.equal(state.audioPlaying, false);
  state = game.moveTrack(state, 1);
  assert.equal(game.moveTrack(state, 1), state);
  assert.equal(game.toPublicState(state).trackIndex, 2);
  assert.equal(game.toPublicState(state).trackTotal, 3);
});

test('each round remembers its position', () => {
  let state = game.moveTrack(enter('warmup'), 1);
  state = game.setRound(game.setRound(state, 'tiebreak'), 'warmup');
  assert.equal(game.trackIndex(state), 1);
});

test('cross_genre draws without repeats until the pool is empty', () => {
  let state = game.setRound(loaded(), 'cross_genre');
  assert.equal(game.currentItem(state), null);
  assert.equal(game.canReveal(state), false);
  state = game.drawGenre(state, 'rock');
  const first = game.currentItem(state).song_id;
  state = game.drawGenre(game.clearGenre(state), 'rock');
  assert.notEqual(game.currentItem(state).song_id, first);
  assert.equal(game.drawGenre(state, 'rock'), state);
  const rock = game.toPublicState(state).genres.find((genre) => genre.id === 'rock');
  assert.equal(rock.left, 0);
});

test('timer counts from endsAt, pauses, expires and restarts', () => {
  let state = game.toggleTimer(game.setTimer(game.createState(), 60), 1_000);
  assert.equal(game.timerRemaining(state.timer, 11_000), 50);
  assert.equal(game.expireTimer(state, 11_000), state);
  state = game.toggleTimer(state, 11_000);
  assert.equal(game.timerRemaining(state.timer, 99_000), 50);
  state = game.toggleTimer(state, 100_000);
  assert.equal(state.timer.endsAt, 150_000);
  state = game.expireTimer(state, 150_001);
  assert.deepEqual(state.timer, { total: 60, remaining: 0, endsAt: null, running: false });
  assert.equal(game.timerRemaining(game.toggleTimer(state, 0).timer, 0), 60);
  assert.equal(game.resetTimer(state).timer.remaining, 60);
});

test('an expired timer is cleared by the next track, a running one is not', () => {
  const running = game.toggleTimer(enter('warmup'), 0);
  assert.equal(game.moveTrack(running, 1).timer, running.timer);
  const expired = game.expireTimer(running, 30_000);
  assert.equal(expired.timer.remaining, 0);
  assert.equal(game.moveTrack(expired, 1).timer.remaining, 30);
});

test('restore brings everything back except the playing audio', () => {
  let state = game.revealNext(game.moveTrack(enter('warmup'), 1));
  state = game.setAudioPlaying(game.addScore(state, 't2', 3), true);
  const restored = game.restoreState(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored, { ...state, audioPlaying: false });
});

test('restore refuses unusable data', () => {
  for (const saved of [null, {}, { version: 99, teams: [] }, { ...loaded(), match: { rounds: {} } }]) {
    assert.equal(game.restoreState(saved), null);
  }
});

test('a new match and a reset clear progress but keep the teams', () => {
  let state = game.setTeams(loaded(), [
    { id: 't1', name: 'Lupi', color: 'coral' },
    { id: 't2', name: 'Orsi', color: 'mint' },
  ]);
  assert.equal(game.hasProgress(state), false);
  state = game.addScore(game.moveTrack(game.setRound(state, 'warmup'), 1), 't1', 2);
  assert.equal(game.hasProgress(state), true);
  for (const next of [game.resetGame(state), game.loadMatch(state, match())]) {
    assert.deepEqual(next.teams.map(({ name, score }) => [name, score]), [['Lupi', 0], ['Orsi', 0]]);
    assert.equal(next.round, null);
    assert.deepEqual(next.positions, {});
    assert.ok(next.match);
  }
});

test('broken matches are refused with a readable reason', () => {
  assert.deepEqual(game.matchErrors(match()), []);
  assert.match(game.matchErrors([])[0], /non è una partita/);
  assert.match(game.matchErrors({ ...match(), schema_version: '9' })[0], /non supportata/);
  const empty = match();
  empty.rounds.warmup.tracks = [];
  assert.match(game.matchErrors(empty)[0], /Riscaldamento: nessun brano/);
  const badCue = match();
  badCue.rounds.tiebreak.tracks[1].cue_id = 'nope';
  assert.match(game.matchErrors(badCue)[0], /Spareggio, n. 2: la cue "nope"/);
  assert.throws(() => game.loadMatch(game.createState(), empty), /nessun brano/);
});

/* ---------- Phase 3 ---------- */

test('hit_parade: without a verified ranking there is no winner and no source', () => {
  const data = match();
  Object.assign(data.rounds.hit_parade.challenges[0], { winner: null, chart: 'da verificare' });
  const state = game.revealNext(game.setRound(game.loadMatch(game.createState(), data), 'hit_parade'));
  const { reveal } = game.toPublicState(state);
  assert.equal(reveal.winner, null);
  assert.equal(reveal.chart, null);
  delete data.rounds.hit_parade.challenges[1].year;
  assert.match(game.matchErrors(data)[0], /n. 2: manca l'anno/);
});

test('hit_parade: the side picks the song, the next challenge starts from A', () => {
  let state = enter('hit_parade');
  assert.equal(game.currentTrack(state).song_id, 'SECRET-ha0');
  assert.deepEqual(game.upcomingTracks(state).map((item) => item.song_id), ['SECRET-hb0', 'SECRET-ha1']);
  state = game.setSide(game.setAudioPlaying(state, true), 'b');
  assert.equal(game.currentTrack(state).song_id, 'SECRET-hb0');
  assert.equal(state.audioPlaying, false);
  assert.equal(game.toPublicState(state).side, 'b');
  assert.doesNotMatch(publicText(state), /SECRET/);
  state = game.moveTrack(state, 1);
  assert.equal(game.currentTrack(state).song_id, 'SECRET-ha1');
  assert.deepEqual(game.upcomingTracks(state).map((item) => item.song_id), ['SECRET-hb1']);
  const warmup = enter('warmup');
  assert.equal(game.setSide(warmup, 'b'), warmup);
  assert.equal(game.toPublicState(warmup).side, null);
});

test('rounds with a time limit prepare the timer, a used one is left alone', () => {
  assert.equal(enter('7x30').timer.total, 60);
  assert.equal(enter('hit_parade').timer.total, 30);
  const running = game.toggleTimer(enter('7x30'), 0);
  assert.equal(game.setRound(game.setRound(running, 'warmup'), '7x30').timer, running.timer);
  const paused = game.toggleTimer(running, 10_000);
  assert.equal(game.setRound(game.setRound(paused, 'warmup'), '7x30').timer.remaining, 50);
});

test('each hit_parade challenge gets a fresh timer', () => {
  const running = game.toggleTimer(enter('hit_parade'), 0);
  assert.deepEqual(game.moveTrack(running, 1).timer, { total: 30, remaining: 30, endsAt: null, running: false });
});

test('cross_genre: a wrong choice gives the track back until the reveal', () => {
  const drawn = enter('cross_genre');
  const undone = game.undoDraw(drawn);
  assert.equal(undone.selectedGenre, null);
  assert.equal(game.trackIndex(undone), -1);
  assert.equal(game.currentItem(game.drawGenre(undone, 'rock')), game.currentItem(drawn));
  const revealed = game.revealNext(drawn);
  assert.equal(game.undoDraw(revealed), revealed);
  assert.equal(game.undoDraw(undone), undone);
});

test('ranking shares the place between equal scores', () => {
  const teams = [2, 5, 0, 5].map((score, i) => ({ id: `t${i}`, score }));
  assert.deepEqual(
    game.ranking(teams).map(({ id, place }) => [id, place]),
    [['t1', 1], ['t3', 1], ['t0', 3], ['t2', 4]],
  );
});

test('the final ranking closes as soon as the game goes on', () => {
  const empty = game.createState();
  assert.equal(game.setFinal(empty, true), empty);
  const shown = game.setFinal(enter('warmup'), true);
  assert.equal(game.toPublicState(shown).final, true);
  for (const next of [
    game.moveTrack(shown, 1), game.revealNext(shown), game.setRound(shown, 'warmup'),
    game.setRound(shown, 'tiebreak'), game.resetGame(shown),
  ]) assert.equal(next.final, false);
  assert.equal(game.setRound(shown, 'warmup').round, 'warmup');
});

/** A match whose first blind verse has two cues. */
function cueMatch() {
  const data = match();
  data.rounds.blind_verse.tracks[0] = track('b0', {
    cue_id: 'verse',
    cues: [
      { id: 'intro', label: 'Intro', rounds: ['warmup'], start_at: 0, pause_at: null },
      { id: 'verse', label: 'Strofa', rounds: ['blind_verse'], start_at: 10, pause_at: 20, blind_verse: {} },
    ],
  });
  return data;
}
const blind = () => game.setRound(game.loadMatch(game.createState(), cueMatch()), 'blind_verse');

test('the DJ can switch cue; the next track goes back to its own', () => {
  let state = blind();
  assert.equal(game.currentCue(state).id, 'verse');
  state = game.setCue(state, 'intro');
  assert.equal(game.currentCue(state).start_at, 0);
  assert.equal(game.setCue(state, 'nope'), state);
  state = game.moveTrack(game.moveTrack(state, 1), -1);
  assert.equal(game.currentCue(state).id, 'verse');
});

test('calibration changes the active cue, never the match', () => {
  const start = blind();
  const before = JSON.stringify(start.match);
  let state = game.editCue(start, { pause_at: 19.4499 });
  assert.equal(game.currentCue(state).pause_at, 19.4);
  assert.equal(game.currentCue(state).start_at, 10);
  state = game.editCue(state, { calibrated: true });
  assert.equal(game.currentCue(state).calibrated, true);
  assert.equal(game.editCue(state, { start_at: 11 }).cueEdits['SECRET-b0'].verse.calibrated, false);
  assert.equal(JSON.stringify(state.match), before);
  assert.throws(() => game.editCue(state, { start_at: 19.4 }), /Lo stop deve venire dopo/);
  assert.equal(game.editCue(state, { start_at: -3 }).cueEdits['SECRET-b0'].verse.start_at, 0);
  assert.equal(game.countEdits(state), 1);
  state = game.revertCue(state);
  assert.deepEqual(state.cueEdits, {});
  assert.equal(game.currentCue(state).pause_at, 20);
});

test('the exported patch has the format of apply_cues.py', () => {
  const state = game.editCue(blind(), { pause_at: 19.4, calibrated: true });
  assert.deepEqual(game.cuesPatch(state), {
    schema_version: '1.1',
    patches: [{
      song_id: 'SECRET-b0',
      cues: [{ id: 'verse', start_at: 10, pause_at: 19.4, calibrated: true, label: 'Strofa', rounds: ['blind_verse'] }],
    }],
  });
});

test('calibration survives reset and reload, until a match contains it', () => {
  const state = game.editCue(blind(), { pause_at: 19.4, calibrated: true });
  assert.equal(game.countEdits(game.resetGame(state)), 1);
  assert.equal(game.countEdits(game.restoreState(JSON.parse(JSON.stringify(state)))), 1);
  assert.equal(game.countEdits(game.loadMatch(state, cueMatch())), 1);
  assert.equal(game.countEdits(game.loadMatch(state, match())), 1);
  const applied = cueMatch();
  Object.assign(applied.rounds.blind_verse.tracks[0].cues[1], { pause_at: 19.4, calibrated: true });
  assert.equal(game.countEdits(game.loadMatch(state, applied)), 0);
});

test('a blind verse cannot lose its stop, other cues can', () => {
  const state = blind();
  assert.throws(() => game.editCue(state, { pause_at: null }), /obbligatorio/);
  const intro = game.editCue(game.setCue(state, 'intro'), { pause_at: 5 });
  assert.equal(game.currentCue(game.editCue(intro, { pause_at: null })).pause_at, null);
});

test('the export asks for --force only to change a calibrated cue', () => {
  const state = game.editCue(blind(), { pause_at: 19.4 });
  assert.equal(game.editsNeedForce(state), false);
  const data = cueMatch();
  data.rounds.blind_verse.tracks[0].cues[1].calibrated = true;
  assert.equal(game.editsNeedForce(game.loadMatch(state, data)), true);
});

test('cross_genre: a wrong click on another round keeps the drawn track', () => {
  const drawn = enter('cross_genre');
  const away = game.setRound(drawn, 'warmup');
  assert.equal(game.toPublicState(away).selectedGenre, null);
  assert.equal(game.undoDraw(away), away);
  assert.equal(game.currentItem(game.setRound(away, 'cross_genre')), game.currentItem(drawn));
});

test('time left from hit_parade does not enter the 7x30', () => {
  const paused = game.toggleTimer(game.toggleTimer(enter('hit_parade'), 0), 18_000);
  assert.equal(paused.timer.remaining, 12);
  assert.equal(game.setRound(paused, '7x30').timer.remaining, 60);
});
