const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { EventEmitter } = require('node:events');
const sockets = [];
class Socket extends EventEmitter {
  constructor() {
    super();
    sockets.push(this);
  }
  sent = [];
  send(raw) {
    this.sent.push(JSON.parse(raw));
  }
  terminate() {
    this.ended = true;
    this.emit('close');
  }
  frame(type, id, home, away, minute = 65) {
    this.emit(
      'message',
      JSON.stringify({
        type,
        event_id: id,
        event: { status: 'inprogress', home_score: home, away_score: away, current_minute: minute },
      }),
    );
  }
}
function load(file) {
  const source = fs.readFileSync(require.resolve('../src/lib/' + file + '.ts'), 'utf8');
  const exports = {};
  vm.runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    { exports, require: () => ({ default: Socket }), process: { env: { BZZOIRO_API_TOKEN: 'test' } } },
  );
  return exports;
}
const { subscribeBsdScores } = load('bsd-api');
const { applyScoreFrame, scoreStreamIds } = load('bsd-live-client');
test('shared sockets, ten subscriptions per batch, corrections, late goals and clean shutdown', () => {
  const ids = Array.from({ length: 12 }, (_, i) => i + 1);
  const seen = [];
  const off = subscribeBsdScores(
    [...ids, 1],
    (id, s) => seen.push(s.homeScore),
    () => {},
  );
  assert.equal(sockets.length, 2);
  sockets.forEach((s) => s.emit('open'));
  assert.deepEqual(
    sockets.map((s) => s.sent.length),
    [10, 2],
  );
  const s = sockets[0];
  s.frame('subscribed', 1, 2, 1);
  const replay = [];
  const off2 = subscribeBsdScores(
    ids.reverse(),
    (id, score) => replay.push(score.homeScore),
    () => {},
  );
  assert.equal(sockets.length, 2);
  s.frame('event', 1, 2, 1);
  s.frame('event', 1, 3, 1);
  s.frame('event', 1, 2, 1);
  s.frame('event', 1, 3, 1);
  s.frame('event', 1, null, 1);
  s.frame('event', 11, 4, 1);
  assert.deepEqual(seen, [2, 3, 2, 3]);
  assert.deepEqual(replay, seen);
  off();
  assert.ok(!s.ended);
  off2();
  assert.ok(sockets.every((x) => x.ended));
});
test('only live-window BSD picks stream, repeated fixtures are counted once for subscriptions', () => {
  const now = Date.now();
  const fixture = {
    id: 1,
    data_provider: 'bsd',
    bsd_event_id: 121,
    kick_off: new Date(now).toISOString(),
    match_status: 'LIVE',
    home_score: 2,
    away_score: 1,
  };
  const row = {
    fixture,
    live: { minute: 70, homeShots: 8 },
    legs: [{ market: 'BTTS' }, { market: 'Result' }],
  };
  const others = ['FT', 'PST'].map((match_status, i) => ({
    fixture: { ...fixture, id: i + 2, match_status },
  }));
  assert.equal(scoreStreamIds([row, row, ...others], now), '1');
  assert.equal(scoreStreamIds([row], now + 15000000), '');
  const board = { matches: [row, ...others] };
  const next = applyScoreFrame(board, 1, { homeScore: 2, awayScore: 2 }, now);
  assert.equal(next.matches[0].fixture.away_score, 2);
  assert.equal(next.matches[0].live.homeShots, 8);
  assert.equal(next.matches[0].legs.length, 2);
  assert.equal(next.matches[1], others[0]);
  assert.equal(applyScoreFrame(next, 1, { homeScore: null, awayScore: 2 }, now), next);
});
