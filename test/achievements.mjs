// Hall of Fame: the achievement rules, the club-1st log and that it stays
// hidden while a week's times are secret. Made-up data, no network.
//
//   node test/achievements.mjs
import assert from 'node:assert/strict';
import { ACHIEVEMENTS, LEGENDS, computeHallOfFame, inferFirstLog, updateFirstLog } from '../site/achievements.js';
import { hideTimes } from '../scripts/secret-times.mjs';

const DAY = 86400;
const T0 = Date.parse('2026-10-01T17:00:00Z') / 1000;
const at = (sec) => new Date(sec * 1000).toISOString();
const who = (list, id) => list.find((a) => a.id === id).earned.map((e) => e.accountId).sort();

assert.equal(ACHIEVEMENTS.length, 30, 'thirty achievements');
assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, 30, 'unique ids');
assert.ok(LEGENDS.length >= 5 && LEGENDS.length <= 8, '5 to 8 legends');

// A week: maps with [accountId, time, setAt] records; standings in place order.
function week(n, standings, maps) {
  const start = T0 + n * 7 * DAY;
  return {
    kind: 'weeklyshorts', campaignId: 1000 + n, name: `Week ${n}`, seasonUid: `s${n}`, start, end: start + 7 * DAY, closed: true,
    standings: standings.map((accountId, i) => ({ accountId, clubPos: i + 1, points: 100 - i })),
    maps: maps.map((recs, i) => ({
      uid: `w${n}m${i}`, name: `${i + 1} - Map`, authorTime: 30000,
      records: recs.map(([accountId, time, setAt]) => ({ accountId, time, at: setAt == null ? null : at(start + setAt) })),
    })),
  };
}

// --- club 1st log ---------------------------------------------------------------
{
  const map = { records: [
    { accountId: 'a', time: 20000, at: at(T0 + 100) },
    { accountId: 'b', time: 19000, at: at(T0 + 200) },
    { accountId: 'c', time: 25000, at: at(T0 + 50) },
  ] };
  assert.deepEqual(inferFirstLog(map).map((e) => e.accountId), ['c', 'a', 'b'], 'inferred from when bests were set');

  // Exact log kept from then on: a snipes b back, then b snipes a back.
  let log = updateFirstLog(undefined, map, at(T0 + 300));
  assert.deepEqual(log.map((e) => e.accountId), ['c', 'a', 'b']);
  const m2 = { records: [{ accountId: 'a', time: 18000, at: at(T0 + 400) }, { accountId: 'b', time: 19000, at: at(T0 + 200) }] };
  log = updateFirstLog({ firstLog: log }, m2, at(T0 + 500));
  assert.deepEqual(log.at(-1), { accountId: 'a', at: at(T0 + 400) }, 'new leader logged with when the best was set');
  assert.equal(updateFirstLog({ firstLog: log }, m2, at(T0 + 600)).length, log.length, 'same leader: nothing added');
  // While times are hidden the leader is whoever has club place 1.
  const hidden = { records: [{ accountId: 'a', time: null, clubPos: 2 }, { accountId: 'b', time: null, clubPos: 1 }] };
  assert.equal(updateFirstLog({ firstLog: log }, hidden, at(T0 + 700)).at(-1).accountId, 'b');
  // One visible time among hidden ones isn't a new leader (Week 106)...
  const lone = { records: [{ accountId: 'c', time: 23443, at: at(T0 + 800) }, { accountId: 'b', time: null, clubPos: 1 }, { accountId: 'a', time: null, clubPos: 2 }] };
  assert.deepEqual(inferFirstLog(lone), []);
  const good = updateFirstLog({ firstLog: log }, hidden, at(T0 + 700));
  assert.deepEqual(updateFirstLog({ ...hidden, firstLog: good }, lone, at(T0 + 900)), good);
  // ...and a false entry saved because of one is removed.
  const bad = [...good, { accountId: 'c', at: at(T0 + 800) }];
  assert.deepEqual(updateFirstLog({ ...lone, firstLog: bad }, hidden, at(T0 + 900)), good, 'false 1st removed');
  assert.deepEqual(updateFirstLog({ ...lone, firstLog: good }, hidden, at(T0 + 900)), good, 'correct log untouched');
}

// --- the achievements -------------------------------------------------------------
const weeks = [
  // a wins three in a row; d is last in week 3 and wins week 4.
  week(1, ['a', 'b', 'c'], [
    [['a', 25000, 100], ['b', 26500, 50]], [['a', 25000, 100]], [['a', 25000, 100]], [['a', 25000, 100]], [['a', 25000, 100]],
  ]),
  week(2, ['a', 'c', 'b'], [[['a', 31000, 100], ['b', 31005, 200]]]),
  week(3, ['a', 'b', 'd'], [[['b', 40000, 7 * DAY - 600], ['a', 41500, 100]]]),
  week(4, ['d', 'a', 'b'], [[['d', 29500, 100]]]),
];
// Snipes on one map, as an exact log: a, b, a (back), b (back).
weeks[0].maps[1].firstLog = [
  { accountId: 'a', at: at(T0 + 7 * DAY + 10) }, { accountId: 'b', at: at(T0 + 7 * DAY + 20) },
  { accountId: 'a', at: at(T0 + 7 * DAY + 30) }, { accountId: 'b', at: at(T0 + 7 * DAY + 40) },
];
const season = {
  kind: 'seasonal', campaignId: 1, name: 'Fall', start: T0, end: T0 + 90 * DAY, closed: false,
  maps: Array.from({ length: 10 }, (_, i) => ({
    uid: `s${i}`, name: `Fall - ${i + 1}`, authorTime: 30000,
    records: [{ accountId: 'c', time: 28500, at: at(T0 + i) }],
    improvements: { c: { n: 6, last: at(T0 + i) } },
  })),
};
const weeklyRanks = {
  a: [{ seasonUid: 's1', rank: 180, at: at(T0 + 14 * DAY) }, { seasonUid: 's3', rank: 90, at: at(T0 + 28 * DAY) }],
  b: [{ seasonUid: 's2', rank: 4000, at: null }],
};
// A week from an earlier quarter, with no seasonal campaign saved: its own season.
const old = week(-14, ['b', 'a'], [[['b', 29000, 100]]]);
const hof = computeHallOfFame({ weeks: [old, ...weeks], seasons: [season], weeklyRanks, now: T0 + 200 * DAY });
assert.deepEqual(hof.seasons.map((p) => p.name), ['Fall', 'Summer 2026'], 'saved season, then a calendar quarter for older weeks');
const res = hof.seasons[0].achievements;
const past = hof.seasons[1].achievements;

assert.deepEqual(who(res, 'world-5000'), ['a', 'b']);
assert.deepEqual(who(res, 'world-250'), ['a']);
assert.equal(res.find((x) => x.id === 'world-250').earned[0].detail, 'Week 1: world #180', 'names the week');
assert.deepEqual(who(res, 'week-win'), ['a', 'd']);
assert.deepEqual(who(past, 'week-win'), ['b'], 'the earlier week only counts in its own season');
assert.deepEqual(who(res, 'week-wins-3'), ['a']);
assert.deepEqual(who(res, 'week-streak-3'), ['a']);
assert.deepEqual(who(res, 'comeback'), ['d'], 'last in week 3, 1st in week 4');
assert.deepEqual(who(res, 'sweep'), ['a'], 'fastest on all five maps of week 1');
assert.deepEqual(who(res, 'snipe'), ['a', 'b']);
assert.deepEqual(who(res, 'snipe-back'), ['a', 'b'], 'each took 1st back from the one who took it');
assert.deepEqual(who(res, 'photo-finish'), ['a'], 'week 2 by 0.005 s');
assert.deepEqual(who(res, 'daylight'), ['a', 'b'], 'week 1 map 1 by 1 s+, week 3 by 1.5 s');
assert.deepEqual(who(res, 'author'), ['a', 'b', 'd']);
assert.deepEqual(who(res, 'author-week'), ['a'], 'author on all five maps of week 1');
assert.deepEqual(who(res, 'season-authors-10'), ['c']);
assert.deepEqual(who(res, 'last-hour'), ['b']);
assert.deepEqual(who(res, 'season-complete'), ['c']);
assert.deepEqual(who(res, 'map-master'), ['c'], 'club 1st on 5+ season maps');
assert.deepEqual(who(res, 'season-champ'), [], 'season still running');

// Legends: all time.
assert.deepEqual(who(hof.legends, 'world-100'), ['a']);
assert.deepEqual(who(hof.legends, 'world-50'), []);
assert.deepEqual(who(hof.legends, 'season-authors-all'), ['c'], 'author on all 10 maps of the season');
assert.deepEqual(who(hof.legends, 'week-streak-5'), []);
assert.deepEqual(who(hof.legends, 'snipe-backs-10'), []);

// Five wins in a row, and a finished season's champion.
const five = [1, 2, 3, 4, 5].map((n) => week(n, ['e', 'a'], []));
const done = { ...season, closed: true, standings: [{ accountId: 'e', clubPos: 1, points: 9 }] };
const hof5 = computeHallOfFame({ weeks: five, seasons: [done], now: T0 + 200 * DAY });
assert.deepEqual(who(hof5.legends, 'week-streak-5'), ['e']);
assert.deepEqual(who(hof5.seasons[0].achievements, 'season-champ'), ['e']);

// A running week counts for nothing in the club-week results.
const running = { ...week(5, ['b', 'a'], []), closed: false, end: T0 + 300 * DAY };
assert.deepEqual(who(computeHallOfFame({ weeks: [running], now: T0 + 40 * DAY }).seasons[0].achievements, 'week-win'), []);

// --- secret weeks -----------------------------------------------------------------
const secret = hideTimes(weeks[0]);
assert.ok(secret.maps.every((m) => !('firstLog' in m)), 'the club-1st log is left out while times are secret');
assert.deepEqual(who(computeHallOfFame({ weeks: [{ ...secret, closed: false, end: T0 + 300 * DAY }], now: T0 + 10 * DAY }).seasons[0].achievements, 'snipe'), [],
  'no snipes can be read from a secret week');

console.log('Hall of Fame: all checks passed');
