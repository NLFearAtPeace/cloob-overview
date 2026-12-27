// End-to-end test of the Nadeo code path without a real account.
//
//   node test/mock-nadeo.mjs <outDir>
//
// Requests to Nadeo and trackmania.io are answered with made-up data: nothing
// goes over the network. It also checks that the credentials are only ever sent to Nadeo's login
// endpoint and that the access token only goes to Nadeo.
import assert from 'node:assert/strict';

// The scripts wait between requests to go easy on the real sites. Not needed here.
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => realTimeout(fn, 0, ...args);

const LOGIN_URL = 'https://prod.trackmania.core.nadeo.online/v2/authentication/token/basic';
const LOGIN = 'mock_login';
const PASSWORD = 'mock-password-123';
const BASIC = `Basic ${Buffer.from(`${LOGIN}:${PASSWORD}`).toString('base64')}`;
const TOKEN = 'mock-access-token';
const CORE_TOKEN = 'mock-core-token';

const seen = { login: 0, live: 0, core: 0, clubTop: 0, batch: 0, surround: 0, worldTop: 0, weekRank: 0, tmio: 0, other: [] };
// The made-up world record holder on every map (not a club member).
const WR_ID = '00000000-0000-4000-8000-00000000a11a';
let memberIds = [];

// Made-up trackmania.io answers.
const DAY = 86400;
const NOW = Math.floor(Date.now() / 1000);
const PLAYERS = ['Ada', 'Bo', 'Cy', 'Di', 'Eli'].map((name, i) => ({ id: `00000000-0000-4000-8000-00000000000${i + 1}`, name }));
const LISTS = {
  seasonal: [{ id: 900, name: 'Test Season', timestamp: NOW - 30 * DAY, maps: 25 }],
  // Newest first; the first one is still running.
  weeklyshorts: Array.from({ length: 15 }, (_, i) => ({ id: 800 - i, name: `Week ${100 - i}`, timestamp: NOW - DAY - i * 7 * DAY, maps: 5 })),
};
function tmioAnswer(path) {
  let m;
  if (/^club\/\d+$/.test(path)) return { name: 'Test Club', tag: 'TC' };
  if (/^club\/\d+\/members\/0$/.test(path)) return { members: PLAYERS.map((player, i) => ({ player, role: i ? 'Member' : 'Creator', joinTime: 1791090900 })), page_max: 1 };
  if ((m = /^campaigns\/(seasonal|weeklyshorts)\/0$/.exec(path))) return { campaigns: LISTS[m[1]], pageCount: 1 };
  if ((m = /^campaign\/(seasonal|weeklyshorts)\/(\d+)$/.exec(path))) {
    const c = LISTS[m[1]].find((x) => x.id === Number(m[2]));
    return { id: c.id, name: c.name, leaderboarduid: `uid-${c.id}`, playlist: Array.from({ length: c.maps }, (_, i) => ({ mapUid: `map${c.id}x${i}`, mapId: `id${c.id}x${i}`, name: `${c.name} track ${i + 1}`, authorScore: 30000 + i * 700, goldScore: 33000, silverScore: 38000, bronzeScore: 48000 })) };
  }
  if ((m = /^player\/([^/]+)\/trophies\/\d+$/.exec(path))) {
    return { total: 1, gains: [{ timestamp: '2026-01-01T00:00:00Z', details: { rank: 1234 }, achievement: { trophyAchievementType: 'SoloRanking', trophySoloRankingAchievementType: 'WeeklyShorts', seasonId: 'uid-799' } }] };
  }
  throw new Error(`unexpected trackmania.io request ${path}`);
}
const tm = async (path) => tmioAnswer(path);

// Deterministic pseudo-random numbers from a string.
function rand(seed) {
  let x = 2166136261;
  for (const ch of seed) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  return ((x >>> 0) % 100000) / 100000;
}

const campaignCache = new Map();
async function nadeoCampaign(kind, item) {
  if (!campaignCache.has(item.id)) {
    const d = await tm(`campaign/${kind}/${item.id}`);
    campaignCache.set(item.id, {
      id: d.id, seasonUid: d.leaderboarduid, name: d.name, clubId: 0,
      startTimestamp: item.timestamp, endTimestamp: item.end ?? item.timestamp + 7 * 86400,
      year: kind === 'weeklyshorts' ? 2026 : -1, week: kind === 'weeklyshorts' ? Number(/\d+/.exec(d.name)[0]) : -1,
      playlist: d.playlist.map((m, i) => ({ id: i, position: i, mapUid: m.mapUid, mapId: m.mapId, authorScore: m.authorScore })),
    });
  }
  return campaignCache.get(item.id);
}

// Fake club personal bests for a map. Open campaigns hide all but the best time.
function fakeRecords(mapUid) {
  const c = [...campaignCache.values()].find((x) => x.playlist.some((pl) => pl.mapUid === mapUid));
  const author = c.playlist.find((pl) => pl.mapUid === mapUid).authorScore;
  const open = c.endTimestamp > Date.now() / 1000;
  return memberIds
    .filter((id) => rand(id + mapUid) < 0.8)
    .map((id) => ({ accountId: id, score: Math.round(author * (0.98 + rand(mapUid + id) * 0.25)) }))
    .sort((a, b) => a.score - b.score)
    .map((r, i) => ({ ...r, position: i + 1, score: open && i > 0 ? -1 : r.score }));
}

// The world record on a map: a little under the author time.
function worldRecordTime(mapUid) {
  const c = [...campaignCache.values()].find((x) => x.playlist.some((pl) => pl.mapUid === mapUid));
  return Math.round(c.playlist.find((pl) => pl.mapUid === mapUid).authorScore * 0.95);
}

const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });

globalThis.fetch = async (url, opts = {}) => {
  const u = new URL(url);
  const auth = opts.headers?.Authorization;

  if (u.hostname === 'trackmania.io') {
    assert.equal(auth, undefined, 'no Authorization header may be sent to trackmania.io');
    seen.tmio++;
    if (u.pathname === `/api/player/${WR_ID}`) return json({ accountid: WR_ID, displayname: 'MockWorldRecord' });
    const body = tmioAnswer(u.pathname.replace('/api/', ''));
    if (/\/members\//.test(u.pathname)) memberIds.push(...body.members.map((m) => m.player.id));
    return json(body);
  }

  if (url === LOGIN_URL) {
    seen.login++;
    assert.equal(opts.method, 'POST');
    assert.equal(auth, BASIC, 'login uses Basic auth with the dedicated server account');
    const { audience } = JSON.parse(opts.body);
    assert.ok(['NadeoLiveServices', 'NadeoServices'].includes(audience));
    assert.match(opts.headers['User-Agent'], /trackmania-club-overview/);
    return json({ accessToken: audience === 'NadeoServices' ? CORE_TOKEN : TOKEN, refreshToken: 'mock-refresh' });
  }

  if (u.hostname === 'prod.trackmania.core.nadeo.online') {
    seen.core++;
    assert.equal(auth, `nadeo_v1 t=${CORE_TOKEN}`, 'core requests use the core token');
    assert.equal(u.pathname, '/v2/mapRecords/by-account/');
    const mapId = u.searchParams.get('mapId');
    const ids = u.searchParams.get('accountIdList').split(',');
    assert.ok(ids.every((id) => memberIds.includes(id)) || (ids.length === 1 && ids[0] === WR_ID), 'only club members (or the world record holder) are requested');
    const pl = [...campaignCache.values()].flatMap((c) => c.playlist).find((x) => x.mapId === mapId);
    if (ids[0] === WR_ID) {
      return json([{ accountId: WR_ID, mapId, gameMode: 'TimeAttack', medal: 4, url: `https://core.trackmania.nadeo.live/storageObjects/wr-${mapId}`,
        recordScore: { respawnCount: 0, score: 0, time: worldRecordTime(pl.mapUid) }, scopeType: 'PersonalBest' }]);
    }
    // Every 7th map answers empty, to exercise the club-leaderboard fallback.
    if (pl.position % 7 === 3) return json([]);
    return json(fakeRecords(pl.mapUid).map((r) => ({
      accountId: r.accountId, mapId, gameMode: 'TimeAttack', medal: 0,
      recordScore: { respawnCount: 4294967295, score: 0, time: r.score < 0 ? 4294967295 : r.score },
      scopeType: 'PersonalBest',
    })));
  }

  if (u.hostname === 'live-services.trackmania.nadeo.live') {
    seen.live++;
    assert.equal(auth, `nadeo_v1 t=${TOKEN}`, 'live requests use the access token');
    const p = u.pathname;

    if (p === '/api/campaign/official') {
      const list = await tm('campaigns/seasonal/0');
      return json({ itemCount: 1, campaignList: [await nadeoCampaign('seasonal', { ...list.campaigns[0], end: list.campaigns[0].timestamp + 90 * 86400 })] });
    }
    if (p === '/api/campaign/weekly-shorts') {
      const length = Number(u.searchParams.get('length'));
      const offset = Number(u.searchParams.get('offset'));
      assert.ok(length <= 10, 'weekly shorts fetched in pages of at most 10');
      const all = (await tm('campaigns/weeklyshorts/0')).campaigns;
      const list = all.slice(offset, offset + length);
      const out = [];
      for (let i = 0; i < list.length; i++) out.push(await nadeoCampaign('weeklyshorts', { ...list[i], end: all[offset + i - 1]?.timestamp }));
      return json({ itemCount: out.length, campaignList: out });
    }
    let m;
    if ((m = /^\/api\/token\/club\/(\d+)\/member$/.exec(p))) {
      return json({ clubMemberList: memberIds.map((id, i) => ({ accountId: id, clubId: Number(m[1]), role: i ? 'Member' : 'Creator', creationTimestamp: 1791090900 + i })), itemCount: memberIds.length });
    }
    if ((m = /^\/api\/token\/leaderboard\/group\/Personal_Best\/map\/([^/]+)\/club\/\d+\/top$/.exec(p))) {
      const mapUid = m[1];
      seen.clubTop++;
      const top = fakeRecords(mapUid).map((r) => ({ ...r, zoneId: 'z', zoneName: 'Region' }));
      return json({ groupUid: 'Personal_Best', mapUid, clubId: 12345, length: top.length, top });
    }
    // The week's own club leaderboard answers {} for a dedicated server account.
    if (/^\/api\/token\/leaderboard\/group\/[^/]+\/map\/[^/]+\/club\/\d+\/top$/.test(p)) return json({});
    if ((m = /^\/api\/token\/leaderboard\/group\/Personal_Best\/map\/([^/]+)\/top$/.exec(p))) {
      seen.worldTop++;
      assert.equal(u.searchParams.get('onlyWorld'), 'true');
      if (process.env.MOCK_NO_RANKS) return json({});
      return json({ groupUid: 'Personal_Best', mapUid: m[1], tops: [{ zoneId: 'w', zoneName: 'World', top: [
        { accountId: WR_ID, zoneId: 'w', zoneName: 'World', position: 1, score: worldRecordTime(m[1]) },
      ] }] });
    }
    if ((m = /^\/api\/token\/leaderboard\/group\/([^/]+)\/club\/\d+\/top$/.exec(p))) {
      const top = memberIds
        .map((id) => ({ accountId: id, zoneId: 'z', zoneName: 'Region', sp: String(Math.round(rand(id + m[1]) * 40000)) }))
        .sort((a, b) => Number(b.sp) - Number(a.sp))
        .map((r, i) => ({ ...r, position: i + 1 }));
      return json({ top, clubId: 12345, groupUid: m[1], length: top.length });
    }
    if ((m = /^\/api\/token\/leaderboard\/group\/([^/]+)$/.exec(p)) && u.searchParams.get('accountId')) {
      // A member's overall ranking for a campaign: same points as the club leaderboard above.
      seen.weekRank++;
      if (process.env.MOCK_NO_RANKS) return json({});
      const id = u.searchParams.get('accountId');
      const sp = Math.round(rand(id + m[1]) * 40000);
      return json({ groupUid: m[1], sp: String(sp), zones: [
        { zoneId: 'w', zoneName: 'World', ranking: { position: 40001 - sp, length: 0 } },
        { zoneId: 'z', zoneName: 'Region', ranking: { position: Math.ceil((40001 - sp) / 50), length: 0 } },
      ] });
    }
    if ((m = /^\/api\/token\/leaderboard\/group\/[^/]+\/map\/([^/]+)\/surround\/0\/0$/.exec(p))) {
      seen.surround++;
      // MOCK_NO_RANKS=1: answer like the real API does for a dedicated server account.
      if (process.env.MOCK_NO_RANKS) return json({});
      const score = Number(u.searchParams.get('score'));
      assert.equal(u.searchParams.get('onlyWorld'), 'true');
      const position = Math.max(1, Math.round((score % 9973) * 3.7));
      return json({ groupUid: 'Personal_Best', mapUid: m[1], tops: [{ zoneId: 'w', zoneName: 'World', top: [
        { accountId: 'x', position: position - 1, score: score - 1 },
        { accountId: 'me', position, score },
        { accountId: 'y', position: position + 1, score: score + 3 },
      ] }] });
    }
    if (p === '/api/token/leaderboard/group/map' && opts.method === 'POST') {
      seen.batch++;
      // MOCK_BATCH_EMPTY=1 behaves like the real API did: an empty answer.
      if (process.env.MOCK_BATCH_EMPTY || process.env.MOCK_NO_RANKS) return json([]);
      const body = JSON.parse(opts.body);
      assert.ok(body.maps.length <= 50, 'at most 50 maps per positions request');
      const uids = body.maps.map((x) => x.mapUid);
      assert.equal(new Set(uids).size, uids.length, 'no duplicate maps per positions request');
      return json(body.maps.map(({ mapUid }) => {
        const score = Number(u.searchParams.get(`scores[${mapUid}]`));
        return { groupUid: 'Personal_Best', mapUid, score, zones: [{ zoneId: 'w', zoneName: 'World', ranking: { position: Math.max(1, Math.round((score % 9973) * 3.7)), length: 500000 } }] };
      }));
    }
    throw new Error(`unexpected Nadeo request ${p}`);
  }

  seen.other.push(u.hostname);
  throw new Error(`unexpected host ${u.hostname}`);
};

process.env.NADEO_LOGIN = LOGIN;
process.env.NADEO_PASSWORD = PASSWORD;
process.env.WEEKS = process.env.WEEKS ?? '12';
process.env.TROPHY_PAGES = process.env.TROPHY_PAGES ?? '1';

const { main } = await import('../scripts/fetch.mjs');
const out = await main(process.argv[2] ?? 'raw-mock', { clubId: 12345, clubName: '' });

assert.equal(seen.login, 2, 'logs in once per audience');
assert.ok(seen.core > 0 && seen.clubTop > 0, 'uses records endpoint and club leaderboard fallback');
assert.deepEqual(seen.other, []);
assert.ok(out.sources.nadeo, 'used Nadeo data');
assert.equal(out.club.name, 'Test Club', 'the club’s own name when config.json has none');
assert.equal(out.weeklyRanks[memberIds[0]][0].rank, 1234);
assert.deepEqual(out.errors, [], 'no errors');
assert.equal(out.season.source, 'nadeo');
assert.ok(out.season.maps.length === 25 && out.season.maps.every((m) => Array.isArray(m.records)));
const allTimes = [out.season, ...out.weeks].flatMap((c) => c.maps).flatMap((m) => m.records).filter((r) => r.time != null);
if (process.env.MOCK_NO_RANKS) {
  assert.ok(allTimes.length && allTimes.every((r) => r.worldRank == null), 'no world ranks when no method works');
  assert.ok(seen.batch <= 2 && seen.surround <= 3, 'gives up after probing each method once');
} else {
  assert.ok(allTimes.length && allTimes.every((r) => r.worldRank > 0), 'every time has a world rank');
}
const { readFile } = await import('node:fs/promises');
const sources = JSON.parse(await readFile(`${process.argv[2] ?? 'raw-mock'}/replay-sources.json`, 'utf8'));
const wrs = sources.weeks.flatMap((w) => w.maps.map((m) => ({ w, m }))).filter(({ m }) => m.wr);
if (process.env.MOCK_NO_RANKS) assert.equal(wrs.length, 0, 'no world records when Nadeo refuses');
else {
  assert.ok(wrs.length > 0 && wrs.every(({ m }) => m.wr.accountId === WR_ID && m.wr.time > 0 && m.wr.url && m.wr.name), 'world records with a ghost and a name');
  assert.ok(wrs.every(({ w }) => w.kind !== 'weeklyshorts' || w.closed), 'no world records for an open Weekly Shorts week');
}
if (process.env.MOCK_BATCH_EMPTY) assert.equal(seen.batch, 2, 'batch endpoint only tried during the probe');
assert.ok(out.season.standings.length === memberIds.length);
// Live world ranks only for a running week, never for the season or a finished week.
const openWeeks = out.weeks.filter((w) => !w.closed && w.standings?.length);
assert.ok([out.season, ...out.weeks.filter((w) => w.closed)].every((c) => !c.standings?.some((s) => s.worldRank)), 'live world ranks only for the running week');
if (process.env.MOCK_NO_RANKS) {
  assert.ok(openWeeks.every((w) => w.standings.every((s) => !s.worldRank)), 'no live world ranks when Nadeo refuses');
  assert.ok(seen.weekRank <= 1, 'stops asking for live world ranks after one refusal');
} else {
  assert.ok(openWeeks.every((w) => w.standings.filter((s) => s.points > 0).every((s) => s.worldRank === 40001 - s.points && s.rankAt)), 'live world rank for every member with points');
}
assert.ok(out.weeks.length === Number(process.env.WEEKS));
assert.ok(!out.weeks[0].maps.some((m) => m.name.startsWith('Map ')), 'map names come from trackmania.io');
const serialized = JSON.stringify(out);
assert.ok(!serialized.includes(PASSWORD) && !serialized.includes(TOKEN) && !serialized.includes(CORE_TOKEN) && !serialized.includes(LOGIN), 'no secrets in output');
console.log(`OK: ${seen.live} Live + ${seen.core} Core requests (${seen.clubTop} fallbacks, ${seen.batch} batch rank, ${seen.surround} single rank), ${seen.tmio} trackmania.io requests, no secrets in output`);
