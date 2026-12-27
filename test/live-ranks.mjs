// Live Weekly Shorts world ranks: kept across runs by merge, shown on the
// website copy while times are secret, and the "live standings" Discord post.
// Temp folders, no network.
//
//   node test/live-ranks.mjs
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { countImprovements, keepWorldRanks, withPlaces } from '../scripts/merge.mjs';
import { events, standingsMoves } from '../scripts/events.mjs';
import { hideTimes } from '../scripts/secret-times.mjs';

const names = { a: 'Robin', b: 'Alex', c: 'Sam' };
const name = (id) => names[id];

// merge: a run without a live rank keeps the last one seen.
const kept = keepWorldRanks(
  [{ accountId: 'a', clubPos: 1, worldRank: 1500, rankAt: 't1' }, { accountId: 'b', clubPos: 2, worldRank: 3000, rankAt: 't1' }],
  [{ accountId: 'a', clubPos: 2, points: 10 }, { accountId: 'b', clubPos: 1, points: 20, worldRank: 900, rankAt: 't2' }, { accountId: 'c', clubPos: 3 }],
);
assert.deepEqual(kept, [
  { accountId: 'a', clubPos: 2, points: 10, worldRank: 1500, rankAt: 't1' },
  { accountId: 'b', clubPos: 1, points: 20, worldRank: 900, rankAt: 't2' },
  { accountId: 'c', clubPos: 3 },
]);

// Secret times: standings (with world ranks) stay on the website copy.
const secretWeek = hideTimes({ standings: [{ accountId: 'a', clubPos: 1, points: 5, worldRank: 42 }], maps: [] });
assert.equal(secretWeek.standings[0].worldRank, 42);

// Moves: who passed whom, then the full table.
const before = [{ accountId: 'a', clubPos: 3 }, { accountId: 'b', clubPos: 1 }, { accountId: 'c', clubPos: 2 }];
const after = [
  { accountId: 'a', clubPos: 1, points: 30000, worldRank: 1836 },
  { accountId: 'b', clubPos: 2, points: 29000, worldRank: 2000 },
  { accountId: 'c', clubPos: 3, points: 100 },
];
assert.equal(standingsMoves(before, after, name),
  '⬆️ Robin passed Alex and Sam\n\n🥇 Robin · world #1,836 · 30,000 pts\n🥈 Alex · world #2,000 · 29,000 pts\n🥉 Sam · 100 pts');
assert.equal(standingsMoves(before, before, name), null, 'no post when nobody moved');
// Someone new to the standings doesn't count as passing anyone.
assert.equal(standingsMoves([{ accountId: 'b', clubPos: 1 }], [{ accountId: 'a', clubPos: 1 }, { accountId: 'b', clubPos: 2 }], name), null);

// events(): posts for a running week (also while secret), not for a finished one.
async function store(dir, week) {
  await mkdir(join(dir, 'weeks'), { recursive: true });
  await writeFile(join(dir, 'latest.json'), JSON.stringify({ members: Object.entries(names).map(([accountId, n]) => ({ accountId, name: n })) }));
  await writeFile(join(dir, 'weeks', 'index.json'), JSON.stringify([{ campaignId: 7, name: week.name }]));
  await writeFile(join(dir, 'weeks', '7.json'), JSON.stringify(week));
}
const now = 2_000_000_000;
const week = (standings, extra = {}) => ({
  campaignId: 7, name: 'Week 104', start: now - 3 * 86400, end: now + 86400, closed: false, maps: [], standings, ...extra,
});
const root = await mkdtemp(join(tmpdir(), 'live-ranks-'));
await store(join(root, 'before'), week(before));
await store(join(root, 'after'), week(after));
let list = await events(join(root, 'before'), join(root, 'after'), 'https://x.test/', now);
assert.equal(list.length, 1);
assert.equal(list[0].title, 'Weekly Shorts · Week 104 live standings');
assert.match(list[0].text, /Robin passed Alex and Sam/);
assert.equal(list[0].url, 'https://x.test/#weekly/7');

await store(join(root, 'after2'), week(after, { closed: true, end: now - 60 }));
list = await events(join(root, 'before'), join(root, 'after2'), 'https://x.test/', now);
assert.ok(!list.some((e) => /live standings/.test(e.title)), 'no live standings post for a finished week');

// While secret: new club 1st from club places, and map leaders in the live standings post.
const secretMaps = (first) => [{ uid: 'm1', name: 'Snow Run', records: [
  { accountId: 'a', time: null, clubPos: first === 'a' ? 1 : 2 },
  { accountId: 'b', time: null, clubPos: first === 'b' ? 1 : 2 },
] }];
await store(join(root, 'sb'), week(before, { maps: secretMaps('b') }));
await store(join(root, 'sa'), week(after, { maps: secretMaps('a') }));
list = await events(join(root, 'sb'), join(root, 'sa'), 'https://x.test/', now);
const first = list.find((e) => e.title === 'New club 1st · Snow Run');
assert.ok(first, 'posts a new club 1st while secret');
assert.equal(first.text, 'Robin took 1st from Alex (time secret until Sunday).\nWeek 104');
assert.match(list.find((e) => /live standings/.test(e.title)).text, /Winning each map:\nSnow Run — Robin$/);
// No 1st post when the leader didn't change, or when the old copy had no places yet.
list = await events(join(root, 'sa'), join(root, 'sa'), 'https://x.test/', now);
assert.ok(!list.some((e) => e.title.startsWith('New club 1st')));
list = await events(join(root, 'before'), join(root, 'sa'), 'https://x.test/', now);
assert.ok(!list.some((e) => e.title.startsWith('New club 1st')));

// Nadeo shows only one member's time while the rest are hidden: the club
// places still decide who's 1st, in both directions (Week 106).
const lone = secretMaps('b');
lone[0].records[0] = { accountId: 'a', time: 23443 };
await store(join(root, 'lone'), week(before, { maps: lone }));
for (const [from, to] of [['sb', 'lone'], ['lone', 'sb']]) {
  list = await events(join(root, from), join(root, to), 'https://x.test/', now);
  assert.deepEqual(list, [], `no post from ${from} to ${to}`);
}
// Also before the 48-hour mark, where 1sts are posted with times.
const early = now - 2 * 86400;
const timedMaps = [{ ...lone[0], records: [{ accountId: 'b', time: 24000 }] }];
await store(join(root, 'timed'), week(before, { maps: timedMaps }));
list = await events(join(root, 'timed'), join(root, 'lone'), 'https://x.test/', early);
assert.deepEqual(list, [], 'no post with times when some are hidden');

// Improvements are still counted when the saved copy has a time and the fetch
// has none: newer bests come through, each counted once.
{
  const rec = (accountId, time, at, clubPos) => ({ accountId, time, worldRank: null, at, ...(clubPos ? { clubPos } : {}) });
  const step = (old, fresh) => { const maps = withPlaces(old, fresh); countImprovements(old, maps, now); return maps; };
  const [t1, t2, t3] = ['2026-12-23T01:00:00+00:00', '2026-12-23T02:00:00+00:00', '2026-12-23T03:00:00+00:00'];
  const saved = [{ uid: 'm', records: [rec('a', 23443, t1), rec('b', null, t1, 1)] }];
  for (const places of [true, false]) {
    const pos = (n) => (places ? n : undefined);
    let maps = step(saved, [{ uid: 'm', records: [rec('a', null, t1, pos(2)), rec('b', null, t2, pos(1))] }]);
    assert.deepEqual(maps[0].improvements, { b: { n: 1, last: t2 } }, 'hidden improvement counted');
    assert.equal(maps[0].records[0].time, 23443, 'a time that is still current is kept');
    maps = step(maps, [{ uid: 'm', records: [rec('a', null, t3, pos(2)), rec('b', null, t2, pos(1)), rec('c', null, t3)] }]);
    assert.deepEqual(maps[0].improvements, { b: { n: 1, last: t2 }, a: { n: 1, last: t3 } }, 'not counted twice');
    assert.equal(maps[0].records[0].time, null, 'an outdated time becomes unknown');
    assert.equal(maps[0].records.length, 3, 'new member added');
    assert.equal(maps[0].records[1].clubPos, 1);
    // The reveal: the real times don't count as improvements again.
    const real = [{ uid: 'm', records: [rec('a', 22000, t3), rec('b', 21000, t2), rec('c', 25000, t3)] }];
    countImprovements(maps, real, now);
    assert.deepEqual(real[0].improvements, maps[0].improvements, 'reveal adds nothing');
  }
}

console.log('OK: live world ranks kept, shown while secret, and posted when someone passes someone');
