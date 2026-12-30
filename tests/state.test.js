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
    schema_version: '1.2',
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
      auction: { tracks: tracks('a', 3) },
      '7x30': { sets: [tracks('x', 3), tracks('y', 3)] },
      tiebreak: { tracks: tracks('t', 3) },
    },
  };
}
const simpleMatch = () => ({
  ...match(), mode: 'simple', rounds: { guess: { tracks: tracks('g', 4) }, tiebreak: { tracks: tracks('t', 3) } },
});
const loaded = () => game.loadMatch(game.createState(), match());
/** Opens a round and takes its rules off the TV; in the 7x30 the first team is ready to play. */
const enter = (round) => {
  const state = game.setRound(round === 'guess' ? game.loadMatch(game.createState(), simpleMatch()) : loaded(), round);
  return round === '7x30' ? game.startRun(state, 't1') : game.startRound(state);
};
const publicText = (state) => JSON.stringify(game.toPublicState(state));

const REVEALED = game.ROUNDS.map(({ id }) => id).filter((id) => id !== '7x30');

for (const { id } of game.ROUNDS) {
  test(`${id}: nothing secret reaches the TV before the reveal`, () => {
    for (const state of [game.setRound(enter(id), id), enter(id)]) {
      const text = publicText(state);
      assert.doesNotMatch(text, /SECRET/);
      assert.doesNotMatch(text, /1995|winner|peak/);
      // In the auction the year is a clue, but only once the rules are gone.
      if (id !== 'auction' || state.intro) assert.doesNotMatch(text, /1987/);
    }
  });

  test(`${id}: the rules open the round and leave when it starts`, () => {
    const state = game.setRound(id === 'guess' ? game.loadMatch(game.createState(), simpleMatch()) : loaded(), id);
    assert.equal(game.toPublicState(state).intro, true);
    assert.equal(game.canReveal(state), false);
    assert.equal(game.revealNext(state), state);
    assert.equal(game.toPublicState(game.startRound(state)).intro, false);
    assert.equal(game.startRound(game.startRound(state)).intro, false);
    const { rules, prizes, points } = game.roundMeta(id);
    assert.equal(rules.length, 3);
    assert.ok(prizes.length > 0 && points);
    for (const line of [...rules, ...prizes]) assert.ok(line.length <= 72, line);
    if (id === '7x30') return;
    assert.equal(game.setAudioPlaying(state, true).intro, false);
    assert.equal(game.toggleTimer(state, 0).intro, false);
    assert.equal(game.moveTrack(state, 1).intro, false);
  });
}

for (const id of REVEALED) {
  test(`${id}: a reveal never exposes ids, files, cues, lyrics or other tracks`, () => {
    let state = enter(id);
    while (game.canReveal(state)) {
      state = game.revealNext(state);
      const text = publicText(state);
      assert.doesNotMatch(text, /SECRET-|lyric|local_file/);
      const titles = new Set(text.match(/SECRET title \w+/g));
      assert.equal(titles.size, id === 'hit_parade' ? 2 : 1);
    }
    assert.equal(state.revealStep, game.maxRevealStep(id));
    assert.equal(game.revealNext(state), state);
  });

  test(`${id}: leaving a revealed track hides the answer again`, () => {
    const revealed = game.revealNext(enter(id));
    const next = game.moveTrack(revealed, 1);
    assert.notEqual(next, revealed);
    assert.doesNotMatch(publicText(next), /SECRET/);
    const elsewhere = game.setRound(revealed, id === 'tiebreak' ? 'warmup' : 'tiebreak');
    assert.doesNotMatch(publicText(elsewhere), /SECRET/);
  });

  test(`${id}: the reveal carries the year of the song, or of the chart in hit_parade`, () => {
    let state = game.revealNext(enter(id));
    if (id === 'hit_parade') {
      for (const secret of [/1987|1995/, /1987|1995/, /1987/]) {
        assert.doesNotMatch(publicText(state), secret);
        state = game.revealNext(state);
      }
    }
    assert.equal(game.toPublicState(state).reveal.year, id === 'hit_parade' ? 1995 : 1987);
  });
}

test('hit_parade: songs, then ranking, then year', () => {
  const songs = game.revealNext(enter('hit_parade'));
  assert.deepEqual(game.toPublicState(songs).reveal, {
    a: { title: 'SECRET title ha0', artist: 'SECRET artist ha0' },
    b: { title: 'SECRET title hb0', artist: 'SECRET artist hb0' },
  });
  assert.doesNotMatch(publicText(songs), /winner|peak|chart|1995/);
  const ranking = game.revealNext(songs);
  const { winner, a, b, year } = game.toPublicState(ranking).reveal;
  assert.deepEqual([winner, a.peak, b.peak, year], ['a', 1, 5, undefined]);
  const all = game.revealNext(ranking);
  assert.equal(game.toPublicState(all).reveal.year, 1995);
  assert.equal(game.canReveal(all), false);
});

test('hit_parade: the time to write can start after the songs are shown', () => {
  const state = game.toggleTimer(game.revealNext(enter('hit_parade')), 0);
  assert.equal(state.timer.running, true);
  assert.equal(state.revealStep, 1);
  assert.deepEqual(game.revealNext(state).timer, { total: 30, remaining: 30, endsAt: null, running: false });
  const elsewhere = game.toggleTimer(enter('warmup'), 0);
  assert.equal(game.revealNext(elsewhere).timer, elsewhere.timer);
});

test('public state lists exactly the agreed fields', () => {
  assert.deepEqual(Object.keys(game.toPublicState({ ...loaded(), extra: 'x' })).sort(), [
    'auction', 'audioPlaying', 'banner', 'countdown', 'final', 'intro', 'lobby', 'reveal', 'revealStep', 'round', 'rush', 'side',
    'teams', 'themes', 'timer', 'trackIndex', 'trackTotal',
  ]);
});

test('before a match or a round the TV gets only teams and programme', () => {
  for (const state of [game.createState(), loaded()]) {
    const shown = game.toPublicState(state);
    assert.equal(shown.round, null);
    assert.equal(shown.reveal, null);
    assert.equal(shown.teams.length, 4);
    assert.equal(game.canReveal(state), false);
  }
});

test('the lobby announces rounds, themes and chart, never the songs', () => {
  const full = ['warmup', 'blind_verse', 'hit_parade', 'auction', '7x30'];
  assert.deepEqual(game.toPublicState(game.createState()).lobby, { rounds: full, themes: [], chart: null, ready: [] });
  assert.deepEqual(game.toPublicState(loaded()).lobby, { rounds: full, themes: [], chart: 'SECRET chart', ready: [] });
  assert.doesNotMatch(publicText(loaded()), /SECRET-|SECRET (title|artist)|1987|1995/);
  const simple = game.loadMatch(game.createState(), { ...simpleMatch(), themes: ['Rock'] });
  assert.deepEqual(game.toPublicState(simple).lobby, { rounds: ['guess'], themes: ['Rock'], chart: null, ready: [] });
  assert.equal(game.toPublicState(enter('warmup')).lobby, null);
  for (const { id, summary } of game.ROUNDS) assert.ok(summary, id);
});

test('teams say they are ready in the lobby, and only there', () => {
  let state = game.toggleReady(game.toggleReady(loaded(), 't2'), 't1');
  assert.deepEqual(game.toPublicState(state).lobby.ready, ['t2', 't1']);
  state = game.toggleReady(state, 't2');
  assert.deepEqual(state.ready, ['t1']);
  assert.equal(game.toggleReady(state, 'nobody'), state);
  const playing = game.setRound(state, 'warmup');
  assert.equal(game.toggleReady(playing, 't2'), playing);
  assert.deepEqual(game.resetGame(playing).ready, [], 'a new game asks again');
  assert.deepEqual(game.setTeams(state, state.teams.slice(1)).ready, [], 'a removed team is not ready');
});

test('the countdown opens the first round when it is over', () => {
  const NOW = 1_000_000;
  for (const [state, first] of [[loaded(), 'warmup'], [game.loadMatch(game.createState(), simpleMatch()), 'guess']]) {
    const counting = game.toggleCountdown(state, NOW);
    assert.equal(game.toPublicState(counting).countdown, NOW + 3000);
    assert.equal(game.countdownLeft(counting, NOW + 1000), 2);
    assert.equal(game.expireCountdown(counting, NOW + 2999), counting);
    const opened = game.expireCountdown(counting, NOW + 3000);
    assert.equal(opened.round, first);
    assert.equal(opened.intro, true);
    assert.equal(opened.countdown, null);
  }
});

test('the countdown stops by hand, and with anything that leaves the lobby', () => {
  const counting = game.toggleCountdown(loaded(), 0);
  for (const state of [
    game.toggleCountdown(counting, 1000),
    game.setRound(counting, 'auction'),
    game.setFinal(counting, true),
    game.resetGame(counting),
    game.loadMatch(counting, match()),
    game.restoreState(counting),
  ]) {
    assert.equal(state.countdown, null);
    assert.equal(game.expireCountdown(state, 9999), state);
  }
});

test('no countdown without a match or during the game', () => {
  for (const state of [game.createState(), enter('warmup'), game.setFinal(loaded(), true)]) {
    assert.equal(game.canCountDown(state), false);
    assert.equal(game.toggleCountdown(state, 0), state);
  }
  assert.equal(game.countdownLeft(null, 0), null);
  assert.equal(game.countdownLeft({}, 0), null, 'a state saved by an older version');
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
  assert.match(game.matchErrors(empty)[0], /Indovina la Canzone: nessun brano/);
  const badCue = match();
  badCue.rounds.tiebreak.tracks[1].cue_id = 'nope';
  assert.match(game.matchErrors(badCue)[0], /Spareggio, n. 2: la cue "nope"/);
  assert.throws(() => game.loadMatch(game.createState(), empty), /nessun brano/);
});

/* ---------- Phase 3 ---------- */

test('hit_parade: without a verified ranking there is no winner and no source', () => {
  const data = match();
  Object.assign(data.rounds.hit_parade.challenges[0], { winner: null, chart: 'da verificare' });
  const start = game.startRound(game.setRound(game.loadMatch(game.createState(), data), 'hit_parade'));
  const state = game.revealNext(game.revealNext(start));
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
  assert.equal(enter('7x30').timer.total, 30);
  assert.equal(enter('hit_parade').timer.total, 30);
  const running = game.toggleTimer(game.setTimer(enter('warmup'), 60), 0);
  assert.equal(game.setRound(running, 'hit_parade').timer, running.timer);
  const paused = game.toggleTimer(running, 10_000);
  assert.equal(game.setRound(paused, 'hit_parade').timer.remaining, 50);
});

test('each hit_parade challenge gets a fresh timer', () => {
  const running = game.toggleTimer(enter('hit_parade'), 0);
  assert.deepEqual(game.moveTrack(running, 1).timer, { total: 30, remaining: 30, endsAt: null, running: false });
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
    game.setRound(shown, 'tiebreak'), game.resetGame(shown), game.startRun(game.setFinal(game.setRound(shown, '7x30'), true), 't1'),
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
  assert.equal(game.editCue(start, { label: 'Ritornello' }).cueEdits['SECRET-b0'].verse.calibrated, false);
  let state = game.editCue(start, { pause_at: 19.4499 });
  assert.equal(game.currentCue(state).pause_at, 19.4);
  assert.equal(game.currentCue(state).start_at, 10);
  assert.equal(game.currentCue(state).calibrated, true); // Set by ear.
  assert.equal(JSON.stringify(state.match), before);
  assert.throws(() => game.editCue(state, { start_at: 19.4 }), /La fine deve venire dopo/);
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

test('a verse with lyrics cannot lose its end, other cues can', () => {
  const state = blind();
  assert.throws(() => game.editCue(state, { pause_at: null }), /obbligatoria/);
  const intro = game.editCue(game.setCue(state, 'intro'), { pause_at: 5 });
  assert.equal(game.currentCue(game.editCue(intro, { pause_at: null })).pause_at, null);
});

test('a new cue is added to the song and can be edited, removed and exported', () => {
  let state = game.addCue(blind(), 'new', 42.26);
  assert.equal(game.currentCues(state).length, 3);
  assert.equal(game.currentCue(state).id, 'new');
  assert.equal(game.canRevertCue(state), false);
  state = game.editCue(state, { pause_at: 50 });
  state = game.editCue(state, { label: `  ${'x'.repeat(60)}` });
  assert.deepEqual(game.cuesPatch(state).patches[0].cues, [{
    id: 'new', start_at: 42.3, pause_at: 50, calibrated: true, label: 'x'.repeat(40), rounds: ['blind_verse'],
  }]);
  assert.equal(game.currentCue(game.editCue(state, { label: ' ' })).label, 'x'.repeat(40));
  assert.equal(game.currentCue(game.editCue(state, { pause_at: null })).pause_at, null);

  const removed = game.removeCue(state);
  assert.deepEqual(removed.cueEdits, {});
  assert.equal(game.currentCue(removed).id, 'verse');
});

test('outside the blind verse a new cue is for every round; names do not repeat', () => {
  const state = game.addCue(game.addCue(enter('warmup'), 'one', 5), 'two', 9);
  assert.deepEqual(game.currentCues(state).map((cue) => cue.label), [undefined, 'Tranche 2', 'Tranche 3']);
  assert.deepEqual(game.currentCue(state).rounds, ['any']);
  assert.doesNotMatch(publicText(state), /Tranche/);
  assert.equal(game.addCue(game.createState(), 'x', 1).cueEdits.x, undefined);
});

test('a song keeps a cue that every round can play', () => {
  const state = game.setCue(blind(), 'intro');
  assert.equal(game.canRemoveCue(state), false);
  assert.equal(game.removeCue(state), state);
  assert.equal(game.canRemoveCue(enter('warmup')), false);

  const removed = game.removeCue(blind());
  assert.deepEqual(game.currentCues(removed).map((cue) => cue.id), ['intro']);
  assert.equal(game.currentCue(removed).id, 'intro');
  assert.deepEqual(game.cuesPatch(removed).patches[0].cues, [{ id: 'verse', deleted: true }]);
  // Pending until a match without that cue is loaded.
  assert.equal(game.countEdits(game.loadMatch(removed, cueMatch())), 1);
  const applied = cueMatch();
  Object.assign(applied.rounds.blind_verse.tracks[0], { cue_id: 'intro' }).cues.pop();
  assert.equal(game.countEdits(game.loadMatch(removed, applied)), 0);
});

test('saved cues enter the match; edits made meanwhile stay pending', () => {
  const sent = game.addCue(game.editCue(blind(), { pause_at: 19 }), 'new', 30);
  const later = game.editCue(sent, { pause_at: 40 });
  const saved = game.applySavedCues(later, sent.cueEdits);
  const [song] = saved.match.rounds.blind_verse.tracks;
  assert.deepEqual(song.cues.map(({ id, pause_at: end }) => [id, end]), [['intro', null], ['verse', 19], ['new', null]]);
  assert.equal(game.countEdits(saved), 1);
  assert.equal(game.currentCue(saved).pause_at, 40);
  assert.equal(game.applySavedCues(sent, sent.cueEdits).match.rounds.warmup.tracks[0], sent.match.rounds.warmup.tracks[0]);

  const removed = game.removeCue(blind());
  const without = game.applySavedCues(removed, removed.cueEdits);
  assert.equal(without.match.rounds.blind_verse.tracks[0].cue_id, 'intro');
  assert.equal(game.countEdits(without), 0);
  assert.notEqual(game.restoreState(JSON.parse(JSON.stringify(without))), null);
});

test('the export asks for --force only to change a calibrated cue', () => {
  const state = game.editCue(blind(), { pause_at: 19.4 });
  assert.equal(game.editsNeedForce(state), false);
  const data = cueMatch();
  data.rounds.blind_verse.tracks[0].cues[1].calibrated = true;
  assert.equal(game.editsNeedForce(game.loadMatch(state, data)), true);
});

test('time left from hit_parade does not enter the 7x30', () => {
  const paused = game.toggleTimer(game.toggleTimer(enter('hit_parade'), 0), 18_000);
  assert.equal(paused.timer.remaining, 12);
  assert.equal(game.setRound(paused, '7x30').timer.remaining, 30);
});

test('a simple match has its own rounds only', () => {
  const ids = (data) => game.matchRounds(data).map((round) => round.id);
  assert.deepEqual(ids(simpleMatch()), ['guess', 'tiebreak']);
  assert.deepEqual(ids(match()), ['warmup', 'blind_verse', 'hit_parade', 'auction', '7x30', 'tiebreak']);
  assert.deepEqual(ids(null), ids(match()));

  const state = game.loadMatch(game.createState(), simpleMatch());
  assert.equal(game.setRound(state, 'hit_parade'), state);
  assert.equal(game.setRound(loaded(), 'guess').round, null);
  assert.equal(game.trackTotal(game.setRound(state, 'guess')), 4);
  assert.ok(game.restoreState(JSON.parse(JSON.stringify(game.setRound(state, 'guess')))));
});

test('a match must contain every round of its mode', () => {
  assert.deepEqual(game.matchErrors({ ...match(), mode: 'full' }), []);
  assert.ok(game.matchErrors({ ...simpleMatch(), mode: 'full' }).length > 0);
  assert.ok(game.matchErrors({ ...match(), mode: 'simple' }).length > 0);
  assert.match(game.matchErrors({ ...match(), mode: 'other' })[0], /Modalità/);
});

/* ---------- Rules page, auction, 7x30 ---------- */

test('a click on the active round shows its rules again, unless something is playing', () => {
  const quiet = enter('warmup');
  assert.equal(game.setRound(quiet, 'warmup').intro, true);
  assert.equal(game.trackIndex(game.setRound(game.moveTrack(quiet, 1), 'warmup')), 1);
  assert.equal(game.setRound(game.setAudioPlaying(quiet, true), 'warmup').intro, false);
  assert.equal(game.setRound(game.toggleTimer(quiet, 0), 'warmup').intro, false);
});

test('the TV gets the labels of the chosen themes', () => {
  const themed = game.loadMatch(game.createState(), { ...simpleMatch(), themes: ['Rock', "Anni '80"] });
  assert.deepEqual(game.toPublicState(game.setRound(themed, 'guess')).themes, ['Rock', "Anni '80"]);
  assert.deepEqual(game.toPublicState(enter('guess')).themes, []);
});

test('auction: genre and year are the only clues, the bid is public', () => {
  let state = enter('auction');
  assert.deepEqual(game.toPublicState(state).auction, {
    genre: { id: 'rock', label: 'Rock', color: '#EF4444' }, year: 1987, bid: { teamId: null, seconds: null },
  });
  assert.equal(game.isBidReady(state), false);
  state = game.setBid(game.setBid(state, { teamId: 't2' }), { seconds: 4 });
  assert.equal(game.isBidReady(state), true);
  assert.deepEqual(game.toPublicState(state).auction.bid, { teamId: 't2', seconds: 4 });
  assert.doesNotMatch(publicText(state), /SECRET/);
  for (const other of [game.moveTrack(state, 1), game.setRound(game.setRound(state, 'warmup'), 'auction')]) {
    assert.deepEqual(other.bid, { teamId: null, seconds: null });
  }
  assert.equal(game.toPublicState(enter('warmup')).auction, null);
  assert.equal(game.setBid(enter('warmup'), { seconds: 1 }).bid.seconds, null);
});

test('auction: the music stops after the seconds of the bid, until the reveal', () => {
  let state = enter('auction');
  assert.equal(game.stopAt(state), null);
  state = game.setBid(state, { teamId: 't1', seconds: 5 });
  assert.equal(game.stopAt(state), 6); // The cue starts at 1.
  const revealed = game.revealNext(state);
  assert.equal(game.stopAt(revealed), null);
  assert.equal(game.setBid(revealed, { seconds: 1 }), revealed);
});

test('elsewhere the music stops at the end of the cue, never in the blind verse and in the 7x30', () => {
  assert.equal(game.stopAt(enter('warmup')), 2);
  assert.equal(game.stopAt(enter('blind_verse')), null);
  assert.equal(game.stopAt(enter('7x30')), null);
  assert.equal(game.stopAt(loaded()), null);
});

test('7x30: teams beyond the sets of the match are counted', () => {
  const teams = (state, count) => game.setTeams(state, game.defaultTeams(count));
  assert.equal(game.teamsWithoutSet(teams(loaded(), 2)), 0); // Two sets.
  assert.equal(game.teamsWithoutSet(teams(loaded(), 5)), 3);
  assert.equal(game.teamsWithoutSet(enter('7x30')), 2); // One is playing, one can still play.
  assert.equal(game.teamsWithoutSet(enter('guess')), 0);
  assert.equal(game.teamsWithoutSet(game.createState()), 0);
});

test('auction: a removed team loses its bid, not its seconds', () => {
  const state = game.setBid(enter('auction'), { teamId: 't4', seconds: 3 });
  assert.deepEqual(game.setTeams(state, state.teams.slice(0, 2)).bid, { teamId: null, seconds: 3 });
});

const rushing = () => game.toggleTimer(enter('7x30'), 0);

test('7x30: right answers score by themselves, passes do not, the last song ends the run', () => {
  let state = rushing();
  state = game.answerRun(state, true, 5_000);
  assert.equal(game.currentTrack(state).song_id, 'SECRET-x1');
  assert.equal(state.timer.running, true);
  state = game.answerRun(state, false, 9_000);
  assert.equal(game.activeRun(state).index, 2);
  state = game.answerRun(state, true, 12_000);
  assert.equal(game.activeRun(state), null);
  assert.deepEqual(game.currentRun(state).results, [true, false, true]);
  assert.equal(state.teams[0].score, 2);
  assert.equal(state.timer.running, false);
  assert.equal(state.timer.remaining, 18);
  assert.equal(game.answerRun(state, true, 13_000), state);
});

test('7x30: nothing counts before the clock starts', () => {
  const ready = enter('7x30');
  assert.equal(game.answerRun(ready, true, 0), ready);
  const empty = game.setRound(loaded(), '7x30');
  assert.equal(game.toggleTimer(empty, 0), empty);
  assert.equal(game.currentItem(empty), null);
  assert.equal(game.answerRun(empty, true, 0), empty);
  assert.equal(game.canMove(rushing(), 1), false);
});

test('7x30: when time runs out one last answer can still count', () => {
  let state = game.answerRun(rushing(), true, 5_000);
  state = game.expireTimer(state, 30_000);
  assert.equal(game.activeRun(state), null);
  const silent = game.answerRun(state, false, 30_100);
  assert.deepEqual(game.currentRun(silent).results, [true, false]);
  assert.equal(silent.teams[0].score, 1);
  assert.equal(game.answerRun(silent, true, 30_200), silent);
  state = game.answerRun(state, true, 30_200);
  assert.deepEqual(game.currentRun(state).results, [true, true]);
  assert.equal(game.currentTrack(state).song_id, 'SECRET-x1');
  assert.equal(state.teams[0].score, 2);
  assert.equal(game.answerRun(state, true, 30_300), state);
});

test('7x30: the TV sees only the songs already answered, all the heard ones at the end', () => {
  const songs = (state) => game.toPublicState(state).rush.songs.map((song) => song.title);
  let state = enter('7x30');
  assert.deepEqual(songs(state), []);
  state = game.toggleTimer(state, 0);
  assert.deepEqual(songs(state), []);
  state = game.answerRun(state, false, 1_000);
  assert.deepEqual(songs(state), ['SECRET title x0']);
  assert.doesNotMatch(publicText(state), /SECRET-|1987|genre"/);
  state = game.expireTimer(state, 30_000);
  // The last answer can still score, so its title must not be on the TV yet.
  assert.deepEqual(songs(state), ['SECRET title x0']);
  assert.equal(game.toPublicState(state).rush.lastCall, true);
  assert.equal(game.toPublicState(state).rush.done, false);
  for (const correct of [true, false]) {
    const over = game.answerRun(state, correct, 30_100);
    assert.deepEqual(songs(over), ['SECRET title x0', 'SECRET title x1']);
    assert.equal(game.toPublicState(over).rush.done, true);
  }
  assert.equal(game.toPublicState(enter('warmup')).rush, null);
});

test('7x30: each team plays once with its own songs, while there are any', () => {
  let state = game.expireTimer(rushing(), 30_000);
  assert.equal(game.canStartRun(state, 't1'), false);
  assert.deepEqual(game.upcomingTracks(state).map((item) => item.song_id), ['SECRET-y0', 'SECRET-y1']);
  state = game.startRun(state, 't3');
  assert.equal(game.currentTrack(state).song_id, 'SECRET-y0');
  assert.deepEqual(state.timer, { total: 30, remaining: 30, endsAt: null, running: false });
  assert.equal(game.canStartRun(state, 't2'), false, 'one team at a time');
  assert.equal(game.canStartRun(game.expireTimer(game.toggleTimer(state, 0), 30_000), 't2'), false, 'no songs left');
});

test('7x30: a wrong team can be changed until the music starts', () => {
  const ready = enter('7x30');
  const undone = game.cancelRun(ready);
  assert.deepEqual(undone.runs, []);
  assert.equal(undone.intro, true);
  assert.equal(game.currentTrack(game.startRun(undone, 't2')), game.currentTrack(ready));
  const running = rushing();
  assert.equal(game.cancelRun(running), running);
});

test('7x30: leaving closes a started run and forgets one that was only chosen', () => {
  const away = game.setRound(game.answerRun(rushing(), true, 1_000), 'warmup');
  assert.equal(away.timer.running, false);
  assert.equal(away.timer.remaining, 30);
  assert.equal(away.runs[0].done, true);
  assert.equal(away.teams[0].score, 1);
  const back = game.setRound(away, '7x30');
  assert.equal(game.canStartRun(back, 't1'), false);
  assert.equal(game.canStartRun(back, 't2'), true);
  assert.deepEqual(game.setRound(enter('7x30'), 'warmup').runs, []);
});

test('7x30: undoing a point also takes back its answer', () => {
  let state = game.answerRun(rushing(), true, 1_000);
  state = game.undoScore(game.answerRun(state, false, 2_000));
  assert.deepEqual(game.currentRun(state).results, [false, false]);
  assert.equal(state.teams[0].score, 0);
  assert.equal(state.scoreLog.length, 0);
});

test('7x30: a reload pauses the run and gives back the time spent away', () => {
  const state = game.answerRun(rushing(), true, 4_000);
  const saved = JSON.parse(JSON.stringify({ ...state, savedAt: 10_000 }));
  const restored = game.restoreState(saved);
  assert.deepEqual(restored.timer, { total: 30, remaining: 20, endsAt: null, running: false });
  assert.equal(game.activeRun(restored).index, 1);
  const elsewhere = game.toggleTimer(enter('warmup'), 0);
  assert.equal(game.restoreState({ ...elsewhere, savedAt: 1 }).timer.running, true);
});

test('7x30: a last call never outlives its turn', () => {
  const expired = game.expireTimer(rushing(), 30_000);
  const wrong = game.startRun(expired, 't2');
  const back = game.cancelRun(wrong);
  assert.equal(game.currentRun(back).teamId, 't1');
  assert.equal(game.answerRun(back, true, 31_000), back);
  assert.equal(game.setRound(expired, 'warmup').runs[0].lastCall, false);
});

test('7x30: a click on the active round does not cover a run with the rules', () => {
  const running = rushing();
  const paused = game.toggleTimer(running, 5_000);
  const expired = game.expireTimer(running, 30_000);
  for (const state of [running, paused, expired]) assert.equal(game.setRound(state, '7x30').intro, false);
  assert.equal(game.setRound(enter('7x30'), '7x30').intro, true);
  assert.equal(game.setRound(game.answerRun(expired, false, 30_100), '7x30').intro, true);
});

test('7x30: every team gets the same time', () => {
  for (const state of [enter('7x30'), rushing()]) {
    assert.equal(game.setTimer(state, 60), state);
    assert.equal(game.resetTimer(state), state);
  }
});

test('7x30: removing the team that plays ends its run', () => {
  const others = (state) => state.teams.filter(({ id }) => id !== 't1').concat({ id: 't9', name: 'Nove', color: 'lime' });
  const running = rushing();
  const state = game.setTeams(running, others(running));
  assert.equal(game.activeRun(state), null);
  assert.equal(state.timer.running, false);
  assert.equal(game.toPublicState(state).rush, null);
  assert.equal(game.canStartRun(state, 't9'), true);
  const ready = enter('7x30');
  assert.deepEqual(game.setTeams(ready, others(ready)).runs, [], 'nobody heard those songs');
  assert.equal(game.setTeams(running, running.teams).timer, running.timer);
});

test('a clock left running does not follow the DJ out of hit_parade or into the 7x30', () => {
  const challenge = game.toggleTimer(enter('hit_parade'), 0);
  assert.equal(game.setRound(challenge, 'auction').timer.running, false);
  const pause = game.toggleTimer(game.setTimer(enter('warmup'), 60), 0);
  assert.deepEqual(game.setRound(pause, '7x30').timer, { total: 30, remaining: 30, endsAt: null, running: false });
});

test('the final ranking leaves the TV when a team has to see the game', () => {
  const covered = (state) => ({ ...state, final: true });
  assert.equal(game.toggleTimer(covered(enter('7x30')), 0).final, false);
  assert.equal(game.answerRun(covered(rushing()), true, 1_000).final, false);
  const auction = covered(enter('auction'));
  assert.equal(game.setBid(auction, { seconds: 5 }).final, false);
  assert.equal(game.setAudioPlaying(auction, true).final, false);
  assert.equal(game.setAudioPlaying(covered(enter('warmup')), true).final, true, 'music for the winners');
});

test('a match of an older version is dropped, the teams stay', () => {
  const old = { ...match(), schema_version: '1.1' };
  assert.match(game.matchErrors(old)[0], /versione precedente/);
  const teams = [{ id: 't1', name: 'Lupi', color: 'coral', score: 5 }, { id: 't2', name: 'Orsi', color: 'mint', score: 1 }];
  const restored = game.restoreState({ version: 1, teams, match: old, round: 'cross_genre', usedTracks: { rock: 1 } });
  assert.equal(restored.match, null);
  assert.equal(restored.round, null);
  assert.deepEqual(restored.teams.map(({ name, score }) => [name, score]), [['Lupi', 0], ['Orsi', 0]]);
});

test('every set of the 7x30 is checked', () => {
  const broken = match();
  broken.rounds['7x30'].sets[1] = [];
  assert.match(game.matchErrors(broken)[0], /7x30, squadra 2: nessun brano/);
  delete broken.rounds['7x30'].sets;
  assert.match(game.matchErrors(broken)[0], /7x30: nessun brano/);
});
