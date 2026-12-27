// The portal's own rules: places, feed, replay progress and saving results.
//   node test/portal.mjs
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { activity, battles, fmtTime, phaseOf, placesOn, rivalry, targets } from '../site/logic.js';
import { align, reference, sectors, sectorTimes, timeAt } from '../site/progress.js';
import { allRivalries, faceOff } from '../site/rivalry.js';
import { firstLogOf } from '../site/achievements.js';
import { dropLate, fillGaps, main } from '../scripts/merge.mjs';
import { hideTimes } from '../scripts/secret-times.mjs';
import { outline } from '../scripts/replay-cards.mjs';

const T = 1.79e9; const at = (h) => new Date((T + h * 3600) * 1000).toISOString();
const rec = (accountId, time, h, more = {}) => ({ accountId, time, at: at(h), ...more });

// Places: ties share one; a lone visible time proves nothing while others are hidden.
const map = { uid: 'm1', name: 'One', authorTime: 10000, records: [rec('a', 10100, 1), rec('b', 9900, 2), rec('c', 10100, 3)] };
assert.deepEqual([...placesOn(map)], [['a', 2], ['b', 1], ['c', 2]]);
const half = { uid: 'm2', name: 'Two', records: [rec('a', 9000, 1), rec('b', null, 2, { clubPos: 1 })] };
assert.deepEqual([...placesOn(half)], [['b', 1]]);
assert.equal(fmtTime(61005), '1:01.005');
assert.equal(phaseOf({ end: T }, T + 1), 'ended'); assert.equal(phaseOf({ end: T }, T - 1), 'live');

// Fights, targets, rivalries, feed.
const c = { kind: 'seasonal', campaignId: 1, name: 'S', maps: [map, half] };
assert.deepEqual(battles(c).map((x) => [x.first, x.gap]), [['b', 200]]);
assert.deepEqual(targets(c, 'a').map((x) => [x.rival, x.gap, x.place]), [['b', 200, 1]]);
assert.deepEqual(rivalry([c], ['a', 'b']).get('b').get('a'), { won: 1, of: 1 });
const feed = activity([c], 10, (T + 1e6) * 1000);
assert.deepEqual(feed.map((e) => [e.type, e.who]), [['best', 'c'], ['snipe', 'b'], ['best', 'a']]);
assert.deepEqual(activity([{ ...c, secret: true }]), [], 'nothing from a secret week');

// Rivalries. In `gaps`, each week's two maps have b slower than a by that much (ms on 10 s).
const history = (gaps, last = T) => gaps.map((g, i) => ({
  kind: 'weeklyshorts', campaignId: i + 1, name: `Week ${i + 1}`, closed: true, end: last - (gaps.length - 1 - i) * 604800,
  standings: [{ accountId: 'a', clubPos: g > 0 ? 1 : 2 }, { accountId: 'b', clubPos: g > 0 ? 2 : 1 }],
  maps: [0, 1].map((k) => ({ uid: `w${i}${k}`, name: 'M', authorTime: 10000, records: [rec('a', 10000, i), rec('b', 10000 + g, i + 1)] })),
}));
const trend = (gaps) => { const t = faceOff(history(gaps), 'a', 'b').trend; return t && [t.who, t.kind, t.n]; };
assert.deepEqual(trend([400, 400, 400, 400, 100, 100, 100, 100]), ['b', 'closing', 4], 'losing by less is gaining');
assert.deepEqual(trend([100, 100, 100, 400, 400, 400]), ['a', 'away', 3]);
assert.deepEqual(trend([200, 200, -200, -200]), ['b', 'passed', 2]);
assert.deepEqual(trend([200, 210, 190, 220]), [null, 'steady', 2]);
assert.equal(trend([200, 200, 200]), null, 'too few weeks');
const old = history([400, 400, 100, 100], T - 60 * 86400);
assert.equal(faceOff([...old, { kind: 'weeklyshorts', campaignId: 99, closed: true, end: T, maps: [] }], 'a', 'b').trend, null, 'not met lately');
const duel = faceOff(history([200, -100, -100, 0]), 'a', 'b'); const back = faceOff(history([200, -100, -100, 0]), 'b', 'a');
assert.deepEqual(duel.score, { a: 2, b: 4, tied: 2 }); assert.deepEqual(back.score, { a: 4, b: 2, tied: 2 });
assert.deepEqual(duel.took, { a: 0, b: 4 }); assert.deepEqual(back.took, { a: 4, b: 0 });
assert.deepEqual([duel.weekScore, duel.run], [{ a: 1, b: 3, tied: 0 }, { who: 'b', n: 3 }]);
assert.deepEqual(duel.authors, { a: 8, b: 6 });
// While times are secret, the running week counts by club place only.
const secret = { kind: 'weeklyshorts', campaignId: 5, name: 'Week 5', end: Date.now() / 1000 + 9e4, maps: [{ uid: 's', name: 'S', records: [rec('a', null, 1, { clubPos: 3 }), rec('b', null, 1, { clubPos: 1 })] }, { uid: 's2', name: 'S', records: [rec('a', null, 1)] }] };
const hush = faceOff([secret], 'a', 'b');
assert.equal(hush.maps.length, 0); assert.deepEqual([hush.live.n, hush.live.score], [1, { a: 0, b: 1, tied: 0 }]);
assert.deepEqual(allRivalries([c], ['a', 'b', 'c']).map((x) => `${x.a}${x.b}`).length, 3);

// A saved log that only knows the final leader gives way to the dates.
assert.equal(firstLogOf({ ...map, firstLog: [{ accountId: 'b', at: at(9) }] }).length, 2);
assert.equal(firstLogOf({ ...map, firstLog: [{ accountId: 'c', at: at(0) }] }).length, 1, 'a different ending: the saved log stands');

// Progress: a figure of eight driven twice as slowly keeps order at the crossing.
const eight = (n) => Array.from({ length: n }, (_, i) => { const a = (i / (n - 1)) * Math.PI * 2; return [Math.sin(a) * 400, 10, Math.sin(a * 2) * 200]; }).flat();
const ref = reference(eight(200));
const run = (n) => ({ time: (n - 1) * 50, step: 50, ...align(ref, eight(n)) });
const fast = run(200); const slow = run(400);
assert.ok(slow.prog.every((v, i) => !i || v >= slow.prog[i - 1]), 'never backwards');
for (const f of [0.25, 0.5, 0.75]) assert.ok(Math.abs(timeAt(slow, ref.length * f) / timeAt(fast, ref.length * f) - 2.005) < 0.03, `gap right at ${f}`);
const ends = sectors(ref, []); const { rows } = sectorTimes([fast, slow], ends);
assert.equal(ends.length, 4); assert.ok(rows.every((r, i) => Math.abs(r.reduce((a, b) => a + b, 0) - [fast, slow][i].time) < 1), 'sectors add up');
assert.match(outline(eight(200)), /^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+$/);

// Saving: a failed call never blanks or freezes a hole; late runs stay out.
const week = (more = {}) => ({ kind: 'weeklyshorts', campaignId: 7, name: 'Week 7', start: T, end: T + 100 * 3600, closed: true, standings: [{ accountId: 'b', clubPos: 1, points: 5 }], maps: [structuredClone(map)], ...more });
assert.equal(fillGaps(week(), week({ standings: null })).standings.length, 1);
assert.equal(fillGaps(week(), week({ maps: [{ ...map, records: null }] })).maps[0].records.length, 3);
const late = week({ maps: [{ ...map, records: [rec('a', 9000, 101), rec('b', 9900, 2), rec('d', 9100, 102)] }] });
assert.deepEqual(dropLate(week(), late).maps[0].records.map((r) => [r.accountId, r.time]), [['a', 10100], ['b', 9900]]);

const raw = await mkdtemp(join(tmpdir(), 'raw-')); const store = await mkdtemp(join(tmpdir(), 'store-'));
const live = { generatedAt: at(0), club: { name: 'Club' }, members: [{ accountId: 'aaaaaaaa-1', name: 'Ann' }], weeks: [week()], weeklyRanks: {} };
const save = async (over, h) => { await writeFile(join(raw, 'live.json'), JSON.stringify({ ...live, ...over })); return main(raw, store, T + h * 3600); };
const saved = async () => JSON.parse(await readFile(join(store, 'weeks/7.json'), 'utf8'));
const log = console.log; console.log = () => {};
await save({}, 101);
let latest = await save({ weeks: [week({ standings: null })], members: [], club: { name: 'Club 1' } }, 102);
assert.equal((await saved()).standings.length, 1); assert.equal(latest.members.length, 1); assert.equal(latest.club.name, 'Club');
latest = await save({ members: [{ accountId: 'aaaaaaaa-1', name: 'aaaaaaaa' }] }, 103);
assert.equal(latest.members[0].name, 'Ann', 'an ID never replaces a known name');
await save({ weeks: [week({ campaignId: 8, standings: null })] }, 120);
assert.equal(JSON.parse(await readFile(join(store, 'weeks/8.json'), 'utf8')).frozen, false, 'not final without standings');
await save({}, 120); assert.equal((await saved()).frozen, true);
console.log = log;

const hidden = hideTimes({ maps: [{ ...map, improvements: { a: { n: 2, last: at(1) } } }] });
assert.deepEqual(hidden.maps[0].improvements, { a: { n: 2 } }); assert.ok(!JSON.stringify(hidden).includes(at(1)), 'no dates leak while secret');

console.log('Portal rules: all checks passed');
