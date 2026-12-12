const assert = require('node:assert/strict');
const test = require('node:test');
const ts = require('typescript');
const fs = require('node:fs');
const vm = require('node:vm');
function load(name, imports = {}) {
  const source = fs.readFileSync(require.resolve('../src/' + name + '.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports, require: (key) => imports[key] });
  return exports;
}
const specials = load('lib/specials', { './odds': load('lib/odds') });
const { progress, payout, slip, copyBets } = specials;
const home = { choice: 'Home', player: 'Kezza', id: 1, home: 'Leeds', away: 'Hull', price: 2 };
const draw = { ...home, choice: 'Draw', id: 2, price: 3 };
const bet = { market: 'Result', suffix: 1, picks: [home, draw], stake: 5 };
test('one match can satisfy three different bets', () => {
  const score = { home_score: 2, away_score: 1, match_status: 'LIVE' };
  assert.equal(progress(home, score), 'Winning');
  assert.equal(progress(draw, score), 'Need a draw');
  for (const choice of ['Yes', 'Over 2.5']) assert.equal(progress({ choice }, score), 'Landed');
  assert.equal(progress(home, score, 'finished'), 'Won');
  assert.equal(progress(draw, score, 'finished'), 'Lost');
  assert.equal(progress(draw, score, 'postponed'), 'Void');
  assert.equal(progress({ ...home, choice: 'Yes' }, { ...score, away_score: 0 }), 'Need Hull');
});
test('slip identifies exact outcome and saved return', () => {
  const text = slip({ week_number: 12, target_date: '2026-12-12', target_kickoff_time: '15:00' }, bet);
  for (const expected of ['12.1', 'Leeds v Hull — Leeds', '— Draw', '£30.00'])
    assert.ok(text.includes(expected));
});
test('special bet copy lists fixture leagues and identifies the selected result', () => {
  const fixtures = [
    { id: 1, league_name: 'Premier League' },
    { id: 2, league_name: 'Championship' },
  ];
  const result = {
    ...bet,
    picks: [home, { ...home, choice: 'Away', id: 2 }, { ...draw, id: 3 }],
  };
  const btts = { ...bet, market: 'BTTS', picks: [{ ...home, choice: 'Yes' }] };
  const overs = { ...bet, market: 'O2.5', picks: [{ ...home, choice: 'Over 2.5' }] };
  assert.equal(copyBets([btts, result, overs], fixtures), [
    'Overs 2.5',
    'Leeds vs Hull - (Premier League)',
    '',
    'Result',
    'Leeds - (Premier League)',
    'Hull - (Championship)',
    'Leeds vs Hull - Draw',
    '',
    'Both Teams to Score',
    'Leeds vs Hull - (Premier League)',
  ].join('\n'));
});
test('placed odds, void legs, refunds, losses and unpriced winners', () => {
  assert.equal(payout({ ...bet, placed: 7 }).amount, 35);
  const voided = { ...draw, result: 'void' };
  assert.equal(payout({ ...bet, placed: 7, picks: [home, voided] }).amount, 10);
  assert.equal(payout({ ...bet, picks: [voided] }).amount, 5);
  assert.equal(payout({ ...bet, picks: [{ ...draw, result: 'lost' }] }).amount, 0);
  assert.equal(payout({ ...bet, picks: [{ ...draw, result: 'won', price: null }] }).amount, null);
});
test('API permits overlapping markets, rejects conflicting players, stale writes and late picks', async () => {
  const kick_off = '2099-01-03T15:00:00Z';
  let week = {
    target_date: kick_off.slice(0, 10),
    id: 1,
    status: 'active',
    special_bets: [],
    special_version: 0,
  };
  let kickoff = new Date(kick_off);
  const supabase = {
    from(table) {
      let change;
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        single() {
          return { data: structuredClone(week) };
        },
        update(value) {
          change = value;
          return this;
        },
        maybeSingle() {
          week = { ...week, ...change };
          return { data: week };
        },
        in() {
          return {
            data: [1, 2].map((id) => ({
              id,
              kick_off,
              special_prices: { Home: 1.5, Draw: 4, Yes: id === 1 ? 1.8 : null },
              match_status: 'NS',
              home_team: 'Home',
              away_team: 'Away',
            })),
          };
        },
      };
    },
  };
  const { POST } = load('app/api/specials/route', {
    '@/lib/specials': specials,
    '@/lib/supabase': { supabase },
    '@/types': load('types/index'),
    '@/lib/utils': { roundKickoff: () => kickoff },
    'next/server': { NextResponse: Response },
  });
  const send = async (data) =>
    (await POST({ json: async () => ({ week: 1, version: week.special_version, ...data }) })).status;
  assert.equal(await send({ action: 'create', markets: ['Result', 'BTTS'], stake: 5 }), 200);
  assert.equal(week.special_bets[1].suffix, 2);
  const pick = { action: 'save', market: 'Result', player: 'Kezza', picks: [home, draw] };
  assert.equal(await send(pick), 200);
  assert.equal(week.special_bets[0].picks[0].price, 1.5);
  assert.equal(week.special_bets[0].picks[1].price, 4);
  assert.equal(await send({ action: 'place', market: 'Result', odds: 9999 }), 200);
  assert.equal(week.special_bets[0].placed, 6);
  assert.equal(await send({ action: 'unplace', market: 'Result' }), 200);
  assert.equal(await send({ ...pick, player: 'Tommy' }), 400);
  assert.equal(await send({ ...pick, market: 'BTTS' }), 400);
  assert.equal(await send({ ...pick, version: 0 }), 409);
  assert.equal(
    await send({ ...pick, market: 'BTTS', picks: [home, draw].map((p) => ({ ...p, choice: 'Yes' })) }),
    200,
  );
  assert.equal(week.special_bets[1].picks[1].price, null);
  assert.equal(await send({ action: 'place', market: 'BTTS', odds: 9999 }), 400);
  kickoff = new Date(0);
  assert.equal(await send(pick), 400);
});

test('special stars rank five distinct fixtures independently without changing O2.5 stars or league order', () => {
  const fixtures = Array.from({ length: 7 }, (_, i) => ({
    id: i + 1,
    is_star_pick: i === 0,
    special_prices: { Home: 1.2 + i / 10, Draw: 4, Away: 6, Yes: 2 - i / 10 },
  }));
  const result = specials.topSpecialPicks(fixtures, 'Result');
  const btts = specials.topSpecialPicks(fixtures, 'BTTS');
  assert.deepEqual(
    Array.from(result, (p) => p.fixture.id),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    Array.from(btts, (p) => p.fixture.id),
    [7, 6, 5, 4, 3],
  );
  assert.equal(result[0].choice, 'Home');
  assert.equal(btts[0].choice, 'Yes');
  assert.equal(fixtures[0].is_star_pick, true);
  assert.equal(fixtures[0].id, 1);
});

test('unpriced result recommendations use both teams, exclude missing form and can pick draws', () => {
  const form = (result) => Array(5).fill({ result, homeScore: 1, awayScore: 1 });
  const fixtures = [
    { id: 1, home_form: form('L'), away_form: form('W') },
    { id: 2, home_form: form('D'), away_form: form('D') },
    { id: 3, home_form: [], away_form: [] },
    { id: 4, home_form: form('W'), away_form: form('W') },
  ];
  assert.deepEqual(
    Array.from(specials.topSpecialPicks(fixtures, 'Result'), (p) => p.choice),
    ['Away', 'Draw'],
  );
  assert.equal(specials.topSpecialPicks(fixtures, 'BTTS').length, 3);
});
