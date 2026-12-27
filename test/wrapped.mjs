// Season Wrapped's rules: which weeks count, 1sts, snipes, best map, rival, types.
//   node test/wrapped.mjs
import assert from 'node:assert/strict';
import { computeWrapped, defaultSeason, inTheAir, powerHour, TYPES } from '../site/wrapped-data.js';

const DAY = 86400; const S = 1.79e9; const E = S + 90 * DAY;
const at = (d) => new Date((S + d * DAY) * 1000).toISOString();
const rec = (accountId, time, d) => ({ accountId, time, at: at(d) });
const map = (uid, records, more = {}) => ({ uid, name: uid, authorTime: 10000, goldTime: 11000, silverTime: 12000, bronzeTime: 14000, records, ...more });
const season = { kind: 'seasonal', campaignId: 1, name: 'Fall', start: S, end: E, standings: [{ accountId: 'a', clubPos: 1, points: 9 }, { accountId: 'b', clubPos: 2, points: 5 }],
  maps: [
    map('m1', [rec('b', 10500, 1), rec('a', 9900, 2)], { improvements: { a: { n: 3 } } }), // a snipes b, by 0.6 s
    map('m2', [rec('a', 9000, 3), rec('b', 99000, 4)]), // b only parked: not a's best map
    map('m3', [rec('a', 9000, 3)]), // alone: no 1st
    map('m4', [rec('b', 9000, 5), rec('a', 9050, 4)]), // b snipes back, by 0.05 s
  ] };
const week = (id, end, closed = true) => ({ campaignId: id, name: `Week ${id}`, seasonUid: `u${id}`, start: end - 7 * DAY, end, closed,
  standings: [{ accountId: 'b', clubPos: 1 }, { accountId: 'a', clubPos: 2 }], maps: [map(`w${id}`, [rec('b', 9500, 6), rec('a', 9800, 5)])] });
const weeks = [week(12, S + 20 * DAY), week(10, S), week(11, S + 2 * DAY), week(13, E + DAY), week(14, S + 30 * DAY, false)];
const run = (now = S + 80 * DAY) => computeWrapped({ season, weeks, ids: ['a', 'b', 'c'], weeklyRanks: { a: [{ seasonUid: 'u11', rank: 900 }, { seasonUid: 'u12', rank: 700 }, { seasonUid: 'u10', rank: 5 }] }, now });

const w = run(); const a = w.members.get('a'); const b = w.members.get('b');
assert.deepEqual(w.weeks.map((x) => x.campaignId), [11, 12], 'finished weeks ending in the season, in order');
assert.equal(w.over, false); assert.equal(run(E).over, true);
assert.equal(w.members.has('c'), false, 'no times, no Wrapped');
assert.deepEqual([a.driven, a.mapCount, a.medals.author, a.improved], [6, 6, 6, 3]);
assert.deepEqual([a.firsts, a.seasonFirsts, b.firsts, b.seasonFirsts, b.weekFirsts], [2, 2, 3, 1, 2], 'alone on a map is no 1st');
assert.deepEqual([a.snipes, a.victim, b.snipes, b.victim], [1, { id: 'b', n: 1 }, 3, { id: 'a', n: 3 }]);
assert.equal(a.sniped, 3); assert.equal(w.club.snipes, 4);
assert.equal(a.best.map.uid, 'm1', 'a real fight beats a parked car'); assert.equal(a.best.gap, 600);
assert.equal(a.nearest.map.uid, 'm4'); assert.equal(a.nearest.toFirst, 50);
assert.deepEqual([a.rival.id, a.rival.won, a.rival.lost, a.rival.took, a.rival.gave], ['b', 2, 3, 1, 3]);
assert.deepEqual([b.wins, b.podiums, a.wins, a.weeksPlayed], [2, 2, 0, 2]);
assert.equal(a.bestRank.rank, 700, 'ranks from other seasons don’t count');
assert.ok(a.type && b.type && a.type.id !== b.type.id, 'everyone their own type');

// A week with secret times gives nothing away; more members than types still get one.
const secret = computeWrapped({ season: { ...season, maps: [map('s', [rec('a', 9000, 1), { accountId: 'b', time: null }])] }, ids: ['a', 'b'], now: S });
assert.equal(secret.members.get('a').firsts, 0); assert.equal(secret.members.has('b'), false);
const crowd = Array.from({ length: TYPES.length + 5 }, (_, i) => `p${i}`);
const big = computeWrapped({ season: { ...season, maps: [map('x', crowd.map((id, i) => rec(id, 9000 + i * 20, i)))] }, ids: crowd, now: S });
assert.ok([...big.members.values()].every((m) => m.type?.why));

// Which season it opens on, and when Home shows it.
const [old, cur] = [{ campaignId: 1, start: S, end: E }, { campaignId: 2, start: E, end: E + 90 * DAY }];
assert.equal(defaultSeason([old], S + DAY), old);
assert.equal(defaultSeason([cur, old], E + 5 * DAY), old, 'a new season doesn’t hide the last one');
assert.equal(defaultSeason([cur, old], E + 80 * DAY), cur);
assert.deepEqual([S + DAY, E - DAY, E + 20 * DAY, E + 22 * DAY].map((t) => inTheAir(old, t)), [false, true, true, false]);

assert.equal(powerHour([at(1)]), null);
const p = powerHour([20, 20, 20, 3, 4, 5, 6, 7], (d) => d); assert.deepEqual([p.hour, p.n, p.of], [20, 3, 8]);
console.log('Season Wrapped: all good');
