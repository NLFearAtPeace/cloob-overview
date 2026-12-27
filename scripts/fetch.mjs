// Fetches everything the portal shows and writes it to <outDir>/live.json.
//
//   node scripts/fetch.mjs raw
//
// With NADEO_LOGIN and NADEO_PASSWORD set (a dedicated server account), it
// gets club times, world ranks and club standings from Nadeo. Without them it
// still works, using trackmania.io only: members, map lists and each member's
// Weekly Shorts world rank history.
//
// Optional environment variables:
//   WEEKS         how many recent Weekly Shorts weeks to fetch (default: config.weeksPerRun)
//   TROPHY_PAGES  how many trophy-history pages per member (default: config.trophyPagesPerRun)
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig, NOT_SET_UP } from './config.mjs';
import { createNadeo } from './nadeo.mjs';
import { createTmio } from './tmio.mjs';

const clampInt = (value, fallback, min, max) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export async function main(outDir = 'raw', overrides = {}) {
  const cfg = { ...await loadConfig(), ...overrides };
  if (!cfg.clubId) throw new Error(NOT_SET_UP);
  const { userAgent } = cfg;
  const weeksToFetch = clampInt(process.env.WEEKS, cfg.weeksPerRun ?? 3, 1, 104);
  const trophyPages = clampInt(process.env.TROPHY_PAGES, cfg.trophyPagesPerRun ?? 2, 1, 50);
  const now = Math.floor(Date.now() / 1000);

  const errors = [];
  const soft = async (what, fn, fallback) => {
    try {
      return await fn();
    } catch (e) {
      errors.push(`${what}: ${e.message}`);
      console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : '! '}${what}: ${e.message}`);
      return fallback;
    }
  };

  const tmio = createTmio({ userAgent });

  let nadeo = null;
  if (process.env.NADEO_LOGIN && process.env.NADEO_PASSWORD) {
    nadeo = await soft('Nadeo', () =>
      createNadeo({ login: process.env.NADEO_LOGIN, password: process.env.NADEO_PASSWORD, userAgent }), null);
  } else {
    console.log('No Nadeo credentials: using trackmania.io data only.');
  }

  // ---- Club and members ----------------------------------------------------
  const clubInfo = await soft('club info', () => tmio.club(cfg.clubId), null);
  const club = { id: cfg.clubId, name: cfg.clubName || clubInfo?.name || `Club ${cfg.clubId}`, tag: clubInfo?.tag ?? '' };

  const tmMembers = await soft('club members (trackmania.io)', () => tmio.clubMembers(cfg.clubId), []);
  let members = tmMembers.map((m) => ({
    accountId: m.player.id, name: m.player.name, role: m.role, joined: m.joinTime,
  }));
  if (nadeo) {
    const list = await soft('club members (Nadeo)', () => nadeo.clubMembers(cfg.clubId), null);
    if (list?.length) {
      const names = new Map(members.map((m) => [m.accountId, m.name]));
      members = list.map((m) => ({
        accountId: m.accountId, name: names.get(m.accountId) ?? null, role: m.role, joined: m.creationTimestamp,
      }));
    }
  }
  for (const m of members) {
    if (m.name) continue;
    const p = await soft(`name for ${m.accountId}`, () => tmio.player(m.accountId), null);
    m.name = p?.displayname ?? m.accountId.slice(0, 8);
  }
  console.log(`Club ${club.name}: ${members.length} members`);

  // ---- Helpers ---------------------------------------------------------------
  const mapMeta = (meta, uid, position) => ({
    uid,
    mapId: meta?.mapId ?? null,
    hasClones: Boolean(meta?.hasClones),
    position,
    name: meta?.name ?? `Map ${position + 1}`,
    authorTime: meta?.authorScore ?? null,
    goldTime: meta?.goldScore ?? null,
    silverTime: meta?.silverScore ?? null,
    bronzeTime: meta?.bronzeScore ?? null,
    thumbnail: meta?.thumbnailUrl ?? null,
    records: null,
  });

  // Fill worldRank on every record that has a time.
  //
  // Nadeo has several ways to ask for the world position of a time, and not
  // all of them answer for a dedicated server account. The first time this
  // runs, each way is tried once on one real time (the results are logged)
  // and the first one that works is used for everything else in the run.
  const rankCounts = { found: 0, failed: 0 };
  let rankMethod; // undefined = not probed yet, null = nothing works
  const worldFromBatch = (res, mapUid) => {
    const zones = res.find((r) => r.mapUid === mapUid)?.zones ?? [];
    return ((zones.find((z) => z.zoneName === 'World') ?? zones[0])?.ranking?.position) ?? null;
  };
  const METHODS = [
    { name: 'batch, Personal_Best', kind: 'batch', group: 'pb' },
    { name: 'batch, season group', kind: 'batch', group: 'season' },
    { name: 'surround, Personal_Best', kind: 'single', group: 'pb', onlyWorld: true },
    { name: 'surround, Personal_Best, all zones', kind: 'single', group: 'pb', onlyWorld: false },
    { name: 'surround, season group', kind: 'single', group: 'season', onlyWorld: true },
  ];
  const groupFor = (method, campaign) =>
    (method.group === 'season' && !campaign.closed ? campaign.seasonUid : 'Personal_Best');

  async function rankOne(method, campaign, map, time) {
    const groupUid = groupFor(method, campaign);
    if (method.kind === 'batch') {
      return worldFromBatch(await nadeo.worldPositions([{ mapUid: map.uid, score: time, groupUid }]), map.uid);
    }
    return nadeo.worldPositionFor(map.uid, time, { groupUid, onlyWorld: method.onlyWorld });
  }

  async function probeRankMethod(campaign) {
    const map = campaign.maps.find((m) => m.records?.some((r) => r.time != null));
    if (!map) return undefined; // nothing to test with yet
    const time = map.records.find((r) => r.time != null).time;
    for (const method of METHODS) {
      if (method.group === 'season' && campaign.closed) continue;
      let pos = null;
      let note = '';
      try {
        pos = await rankOne(method, campaign, map, time);
      } catch (e) {
        note = e.message;
      }
      console.log(`World rank method "${method.name}": ${pos ? `works (#${pos})` : `no result ${note}`}`.slice(0, 400));
      if (pos) return method;
    }
    console.log('World ranks: no method works for this account, skipping them.');
    return null;
  }

  async function fillWorldRanks(campaign) {
    if (rankMethod === undefined) rankMethod = await probeRankMethod(campaign);
    if (!rankMethod) return;
    const maps = campaign.maps;
    if (rankMethod.kind === 'batch') {
      // One time per map per request, so go round by round.
      const withTimes = maps.map((m) => (m.records ?? []).filter((r) => r.time != null));
      const rounds = Math.max(0, ...withTimes.map((r) => r.length));
      for (let k = 0; k < rounds; k++) {
        const batch = [];
        maps.forEach((m, i) => { if (withTimes[i][k]) batch.push({ map: m, record: withTimes[i][k] }); });
        for (let s = 0; s < batch.length; s += 50) {
          const chunk = batch.slice(s, s + 50);
          const res = await soft('world ranks', () => nadeo.worldPositions(chunk.map((b) => ({
            mapUid: b.map.uid, score: b.record.time, groupUid: groupFor(rankMethod, campaign),
          }))), []);
          for (const b of chunk) {
            b.record.worldRank = worldFromBatch(res, b.map.uid);
            rankCounts[b.record.worldRank ? 'found' : 'failed']++;
          }
        }
      }
      return;
    }
    for (const map of maps) {
      for (const r of map.records ?? []) {
        if (r.time == null) continue;
        r.worldRank = await soft(`world rank on ${map.uid}`, () => rankOne(rankMethod, campaign, map, r.time), null);
        rankCounts[r.worldRank ? 'found' : 'failed']++;
      }
    }
  }

  // Club members' personal bests on one map. Tries the Core records endpoint
  // first (needs the map ID from trackmania.io), then the Live club leaderboard.
  const HIDDEN = 4294967295;
  // Download links for members' ghosts (replays of their best runs), kept out
  // of live.json: they only go to the replay builder (scripts/replays.mjs).
  const ghostUrls = new Map();
  const recordCounts = { core: 0, club: 0, empty: 0 };
  async function clubTimes(c, map, accountIds) {
    const label = `${c.name} map ${map.position + 1}`;
    let recs = null;
    if (map.mapId && accountIds.length) {
      recs = await soft(`club times for ${label} (records)`,
        () => nadeo.mapRecordsByAccounts(map.mapId, accountIds, map.hasClones), null);
      if (recs?.length) {
        recordCounts.core++;
        for (const r of recs) if (r.url && r.recordScore?.time > 0 && r.recordScore.time < HIDDEN) ghostUrls.set(`${map.uid}/${r.accountId}`, r.url);
        return recs
          .map((r) => {
            const t = r.recordScore?.time;
            // `at`: when the personal best was set. Nadeo shares it even while
            // Weekly Shorts times are hidden, so merge.mjs can count improvements.
            return { accountId: r.accountId, time: t == null || t >= HIDDEN ? null : t, worldRank: null, at: r.timestamp ?? null };
          })
          .sort((a, b) => (a.time ?? Infinity) - (b.time ?? Infinity));
      }
    }
    const top = await soft(`club times for ${label} (club leaderboard)`,
      () => nadeo.clubMapTop(cfg.clubId, map.uid), null);
    if (top?.length) {
      recordCounts.club++;
      return top.map((r) => ({ accountId: r.accountId, time: r.score >= 0 ? r.score : null, worldRank: null }));
    }
    recordCounts.empty++;
    // [] = Nadeo answered but nobody in the club has a time; null = couldn't tell.
    return top || recs ? [] : null;
  }

  // Each member's club place on one map of the running week (clubPos), from
  // the week's club leaderboard. Nadeo gives places even while the times are
  // hidden, so the site can still show who's 1st, 2nd and 3rd on each map.
  // Tries the week's own leaderboard first, then the map's general one
  // (Personal_Best), and counts what each gave, for the log.
  const placeCounts = { maps: 0, places: 0, tried: {} };
  async function clubPlaces(c, map) {
    // First map only: log what Nadeo's answer looks like (field names and
    // counts, no names or times), to see where the places are.
    if (map.position === 0) {
      for (const group of [c.seasonUid, 'Personal_Best']) {
        const raw = await soft(`club places shape (${group === 'Personal_Best' ? 'Personal_Best' : 'week'})`,
          () => nadeo.clubMapTopRaw(cfg.clubId, map.uid, group), null);
        const shape = (o) => (o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) =>
          [k, Array.isArray(v) ? `array(${v.length})${v[0] && typeof v[0] === 'object' ? ` of {${Object.keys(v[0]).join(',')}}` : ''}` : typeof v])) : String(o));
        console.log(`Club places shape (${group === 'Personal_Best' ? 'Personal_Best' : 'week'}): ${JSON.stringify(shape(raw))}`);
      }
    }
    let top = null;
    for (const group of [c.seasonUid, 'Personal_Best']) {
      const label = group === 'Personal_Best' ? 'Personal_Best' : 'week';
      const list = await soft(`club places for ${c.name} map ${map.position + 1} (${label})`,
        () => nadeo.clubMapTop(cfg.clubId, map.uid, group), null);
      const t = (placeCounts.tried[label] ??= { answered: 0, entries: 0, withPosition: 0 });
      if (list) t.answered++;
      t.entries += list?.length ?? 0;
      t.withPosition += (list ?? []).filter((x) => Number(x.position) > 0).length;
      if (list?.some((x) => Number(x.position) > 0)) { top = list; break; }
    }
    // Only needed while times are hidden: otherwise the times give the order.
    if (!top && map.records.some((r) => r.time == null)) top = await placesFromWorld(c, map);
    if (!top) return;
    placeCounts.maps++;
    const pos = new Map(top.map((t) => [t.accountId, Number(t.position)]));
    for (const r of map.records) {
      const p = pos.get(r.accountId);
      if (p > 0) { r.clubPos = p; placeCounts.places++; }
    }
  }

  // Fallback for club places: the club leaderboards answer {} for the
  // portal's account, but the map's world leaderboard has everyone in order
  // (scores hidden while secret). Pages through it (first 10,000 only, Nadeo's
  // limit) until every member with a time on the map is found, then numbers
  // the members found in that order. Members past 10,000 get no place.
  // Checked on the first map: if neither leaderboard answers, it stops asking.
  let worldPlacesOk; // undefined = not checked, null = tried, didn't work, string = group that works
  async function placesFromWorld(c, map) {
    if (worldPlacesOk === null) return null;
    const want = new Set(map.records.map((r) => r.accountId));
    if (!want.size) return null;
    const groups = worldPlacesOk ? [worldPlacesOk === 'week' ? c.seasonUid : 'Personal_Best'] : [c.seasonUid, 'Personal_Best'];
    for (const group of groups) {
      const label = group === 'Personal_Best' ? 'Personal_Best' : 'week';
      const found = new Map();
      let pages = 0;
      for (let offset = 0; offset < 10000 && found.size < want.size; offset += 100) {
        const page = await soft(`world places for ${c.name} map ${map.position + 1} (${label})`,
          () => nadeo.mapTopPage(map.uid, group, offset), null);
        pages++;
        for (const e of page ?? []) if (want.has(e.accountId) && !found.has(e.accountId)) found.set(e.accountId, Number(e.position));
        if (!page || page.length < 100) break;
      }
      placeCounts.world = (placeCounts.world ?? 0) + pages;
      if (worldPlacesOk === undefined) console.log(`Club places from world leaderboard (${label}): ${found.size} of ${want.size} members in ${pages} page(s)`);
      if (!found.size) continue;
      worldPlacesOk = label;
      return [...found.entries()].sort((a, b) => a[1] - b[1])
        .map(([accountId, worldPos], i, all) => ({ accountId, position: all.findIndex((x) => x[1] === worldPos) + 1 }));
    }
    if (worldPlacesOk === undefined) worldPlacesOk = null;
    return null;
  }

  // Live overall world rank for the running week, per member with points.
  // Nadeo ranks the week by points (not times), so this keeps working while
  // the times are secret. The first answer is checked: its points must match
  // the member's club points (so it really is that member's ranking, not the
  // portal account's own), otherwise it stops asking for the rest of the run.
  const weekRankCounts = { found: 0, failed: 0 };
  let weekRankOk; // undefined = not checked yet, false = doesn't work
  const worldOf = (res) => {
    const zones = res?.zones ?? [];
    return Number((zones.find((z) => z.zoneName === 'World') ?? zones[0])?.ranking?.position) || null;
  };
  async function weekWorldRanks(c, standings) {
    const out = new Map();
    if (weekRankOk === false) return out;
    for (const s of standings) {
      const points = Number(s.sp) || 0;
      if (points <= 0) continue;
      let res = null;
      let note = '';
      try { res = await nadeo.campaignRanking(c.seasonUid, s.accountId); } catch (e) { note = e.message; }
      const rank = worldOf(res);
      if (weekRankOk === undefined) {
        // Points can lag a little between the two leaderboards.
        const sp = Number(res?.sp);
        weekRankOk = Boolean(rank && Math.abs(sp - points) <= Math.max(50, points * 0.02));
        console.log(`Week world rank check: ${weekRankOk ? `works (#${rank})`
          : `no usable answer (rank ${rank ?? 'none'}, ${Number.isFinite(sp) ? `points ${sp} vs club ${points}` : 'no points'}) ${note}`}`.slice(0, 400));
        if (!weekRankOk) return out;
      }
      if (rank) { out.set(s.accountId, rank); weekRankCounts.found++; } else weekRankCounts.failed++;
    }
    return out;
  }

  // Build a campaign (season or week) from a Nadeo campaign object.
  async function campaignFromNadeo(c, kind) {
    const meta = await soft(`map info for ${c.name}`, () => tmio.campaign(kind, c.id), null);
    const metaByUid = new Map((meta?.playlist ?? []).map((m) => [m.mapUid, m]));
    const playlist = [...(c.playlist ?? [])].sort((a, b) => a.position - b.position);

    const maps = [];
    const open = c.endTimestamp ? now < c.endTimestamp : true;
    for (const p of playlist) {
      const map = mapMeta(metaByUid.get(p.mapUid), p.mapUid, p.position);
      map.records = await clubTimes(c, map, members.map((m) => m.accountId));
      if (kind === 'weeklyshorts' && open && map.records?.length) await clubPlaces(c, map);
      maps.push(map);
    }
    await fillWorldRanks({ maps, seasonUid: c.seasonUid, closed: c.endTimestamp ? now >= c.endTimestamp : false });

    const standings = await soft(`club standings for ${c.name}`,
      () => nadeo.clubCampaignTop(cfg.clubId, c.seasonUid), null);
    const closed = c.endTimestamp ? now >= c.endTimestamp : false;
    const liveRanks = kind === 'weeklyshorts' && !closed && standings?.length
      ? await weekWorldRanks(c, standings) : null;

    return {
      kind,
      campaignId: c.id,
      name: c.name,
      week: c.week > 0 ? c.week : null,
      year: c.year > 0 ? c.year : null,
      seasonUid: c.seasonUid,
      start: c.startTimestamp ?? null,
      end: c.endTimestamp ?? null,
      closed,
      maps,
      standings: standings
        ? standings.map((s) => ({
          accountId: s.accountId, clubPos: s.position, points: Number(s.sp) || 0,
          ...(liveRanks?.has(s.accountId) ? { worldRank: liveRanks.get(s.accountId), rankAt: new Date(now * 1000).toISOString() } : {}),
        }))
        : null,
      source: 'nadeo',
    };
  }

  // Build a campaign from trackmania.io only (map list, no times).
  async function campaignFromTmio(kind, listItem, next) {
    const d = await soft(`campaign ${listItem.name}`, () => tmio.campaign(kind, listItem.id), null);
    if (!d) return null;
    const week = /Week (\d+)/.exec(d.name ?? '');
    const end = next?.timestamp ?? null;
    return {
      kind,
      campaignId: d.id,
      name: d.name,
      week: week ? Number(week[1]) : null,
      year: null,
      seasonUid: d.leaderboarduid,
      start: listItem.timestamp ?? null,
      end,
      closed: end ? now >= end : false,
      maps: (d.playlist ?? []).map((m, i) => mapMeta(m, m.mapUid, i)),
      standings: null,
      source: 'tmio',
    };
  }

  // ---- Seasonal campaign ---------------------------------------------------
  let season = null;
  let previousSeason = null;
  if (nadeo) {
    const [c, before] = await soft('current season', () => nadeo.seasons(), []);
    if (c) season = await campaignFromNadeo(c, 'seasonal');
    // The last season gets a final update for 3 days after it ended.
    if (before?.endTimestamp && now >= before.endTimestamp && now - before.endTimestamp < 3 * 86400) previousSeason = await campaignFromNadeo(before, 'seasonal');
  }
  if (!season) {
    const list = await soft('season list', () => tmio.campaignList('seasonal', 0), null);
    const c = list?.campaigns?.[0];
    if (c) season = await campaignFromTmio('seasonal', c, null);
  }
  if (season) console.log(`Season: ${season.name} (${season.source})`);

  // ---- Weekly Shorts -------------------------------------------------------
  let weeks = [];
  if (nadeo) {
    const list = await soft('weekly shorts', () => nadeo.weeklyShorts(weeksToFetch), []);
    for (const c of list) weeks.push(await campaignFromNadeo(c, 'weeklyshorts'));
  }
  // What the replay builder needs: per map of each week and of the current
  // season, the map file and the members' ghosts.
  const replaySources = { weeks: [] };
  // The world record on each map (time, holder and ghost), for the replays'
  // "World Record" option. Skipped for a Weekly Shorts week that is still
  // open (its times are secret), and for the rest of the run once Nadeo
  // refuses: then the replays just have no world record.
  let wrOk = true;
  const wrNames = new Map(members.map((m) => [m.accountId, m.name]));
  async function worldRecord(w, m, mapId) {
    if (!wrOk || !mapId || (w.kind === 'weeklyshorts' && !w.closed)) return null;
    let top;
    try { top = await nadeo.mapWorldTop(m.uid); } catch (e) {
      wrOk = false;
      console.warn(`${process.env.GITHUB_ACTIONS ? '::warning::' : '! '}world records: ${e.message} (replays will have no world record this run)`);
      return null;
    }
    if (!top || top.score >= HIDDEN) return null;
    let url = ghostUrls.get(`${m.uid}/${top.accountId}`) ?? null;
    if (!url) {
      const recs = await soft(`world record ghost on ${w.name} map ${m.position + 1}`,
        () => nadeo.mapRecordsByAccounts(mapId, [top.accountId], m.hasClones), []);
      url = recs.find((r) => r.accountId === top.accountId && r.url)?.url ?? null;
    }
    if (!url) return null;
    if (!wrNames.has(top.accountId)) {
      const p = await soft(`name for ${top.accountId}`, () => tmio.player(top.accountId), null);
      wrNames.set(top.accountId, p?.displayname ?? null);
    }
    return { accountId: top.accountId, name: wrNames.get(top.accountId) ?? top.accountId.slice(0, 8), time: top.score, url };
  }
  let wrCount = 0;
  for (const w of nadeo ? [season, ...weeks].filter((c) => c?.source === 'nadeo') : []) {
    const files = await soft(`map files for ${w.name}`, () => nadeo.mapsByUid(w.maps.map((m) => m.uid)), []);
    const maps = [];
    for (const m of w.maps) {
      const wr = await worldRecord(w, m, m.mapId ?? files.find((f) => f.mapUid === m.uid)?.mapId);
      if (wr) wrCount++;
      maps.push({
        uid: m.uid, n: m.position + 1, name: m.name,
        fileUrl: files.find((f) => f.mapUid === m.uid)?.fileUrl ?? null,
        ghosts: (m.records ?? []).filter((r) => r.time != null && ghostUrls.has(`${m.uid}/${r.accountId}`))
          .map((r) => ({ accountId: r.accountId, time: r.time, url: ghostUrls.get(`${m.uid}/${r.accountId}`) })),
        wr,
      });
    }
    replaySources.weeks.push({ campaignId: w.campaignId, kind: w.kind, name: w.name, end: w.end, closed: w.closed, maps });
  }
  if (nadeo) console.log(`World records: ${wrCount} with a ghost${wrOk ? '' : ' (Nadeo refused, stopped asking)'}`);
  if (!weeks.length) {
    const items = [];
    for (let page = 0; items.length < weeksToFetch + 1 && page < 10; page++) {
      const list = await soft('weekly shorts list', () => tmio.campaignList('weeklyshorts', page), null);
      if (!list?.campaigns?.length) break;
      items.push(...list.campaigns);
      if (page + 1 >= (list.pageCount ?? 1)) break;
    }
    for (let i = 0; i < Math.min(weeksToFetch, items.length); i++) {
      const w = await campaignFromTmio('weeklyshorts', items[i], items[i - 1] ?? null);
      if (w) weeks.push(w);
    }
  }
  console.log(`Weekly Shorts: ${weeks.map((w) => w.name).join(', ') || 'none'}`);

  // ---- Weekly Shorts world rank history (trophies) -------------------------
  const weeklyRanks = {};
  for (const m of members) {
    const list = [];
    let seen = 0;
    for (let page = 0; page < trophyPages; page++) {
      const data = await soft(`trophies for ${m.name}`, () => tmio.trophies(m.accountId, page), null);
      const gains = data?.gains ?? [];
      for (const g of gains) {
        const a = g.achievement ?? {};
        if (a.trophyAchievementType === 'SoloRanking' && a.trophySoloRankingAchievementType === 'WeeklyShorts' && a.seasonId) {
          list.push({ seasonUid: a.seasonId, rank: g.details?.rank ?? null, at: g.timestamp });
        }
      }
      seen += gains.length;
      if (gains.length === 0 || seen >= (data?.total ?? 0)) break;
    }
    weeklyRanks[m.accountId] = list;
  }

  if (nadeo) {
    console.log(`Map times: ${recordCounts.core} maps from records, ${recordCounts.club} from club leaderboard, ${recordCounts.empty} with no club times`);
    console.log(`Club places (running week): ${placeCounts.places} places on ${placeCounts.maps} maps; tried ${JSON.stringify(placeCounts.tried)}; world leaderboard: ${worldPlacesOk ?? 'not usable'}, ${placeCounts.world ?? 0} page(s)`);
    const ranked = [season, ...weeks].filter(Boolean).flatMap((c) => c.maps).flatMap((m) => m.records ?? []);
    console.log(`Live week world ranks: ${weekRankCounts.found} found, ${weekRankCounts.failed} failed${weekRankOk === false ? ' (lookup not usable for this account)' : ''}`);
    console.log(`World ranks: ${ranked.filter((r) => r.worldRank).length} of ${ranked.filter((r) => r.time != null).length} times (method: ${rankMethod ? rankMethod.name : 'none'}, ${rankCounts.failed} failed)`);
  }

  const out = {
    generatedAt: new Date().toISOString(),
    sources: { nadeo: Boolean(nadeo), tmio: true },
    errors,
    club,
    members,
    season,
    ...(previousSeason ? { previousSeason } : {}),
    weeks,
    weeklyRanks,
  };

  await mkdir(outDir, { recursive: true });
  await writeFile(join(outDir, 'live.json'), JSON.stringify(out, null, 1));
  await writeFile(join(outDir, 'replay-sources.json'), JSON.stringify(replaySources));
  console.log(`Wrote ${join(outDir, 'live.json')} (${errors.length} warnings)`);
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
