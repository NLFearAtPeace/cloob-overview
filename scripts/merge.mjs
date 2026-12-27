// Merges a fresh fetch (<rawDir>/live.json) into the saved history (<storeDir>),
// which is what the website reads.
//
//   node scripts/merge.mjs raw store
//
// store/
//   latest.json          club, members, current season/week ids, weekly rank history
//   seasons/index.json   list of saved seasons
//   seasons/<id>.json    one seasonal campaign with club times
//   weeks/index.json     list of saved Weekly Shorts weeks
//   weeks/<id>.json      one week with club times
//
// A week or season is "frozen" once it has been closed for 6 hours: after
// that its saved results are never overwritten, so history stays as it was
// when the week ended even if players improve their times later.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { updateFirstLog } from '../site/achievements.js';

const FREEZE_AFTER_SECONDS = 6 * 3600;

// Improvements: how many times each player beat their own best on a map,
// counted by comparing each fetch with the one saved before (every ~2 hours,
// so two improvements between fetches count as one). A new best shows as a
// faster time, or, while times are hidden, a newer "set at" date.
// Saved per map as improvements[accountId] = { n, last }.
const newer = (a, b) => Boolean(a && b && Date.parse(a) > Date.parse(b));
export function countImprovements(oldMaps, maps, now) {
  for (const map of maps ?? []) {
    const old = oldMaps?.find((m) => m.uid === map.uid);
    const imp = { ...(old?.improvements ?? {}) };
    for (const r of map.records ?? []) {
      const o = old?.records?.find((x) => x.accountId === r.accountId);
      if (!o) continue; // first time we see this player here: nothing to compare with
      const faster = r.time != null && o.time != null && r.time < o.time;
      if (faster || newer(r.at, o.at)) {
        imp[r.accountId] = { n: (imp[r.accountId]?.n ?? 0) + 1, last: r.at ?? new Date(now * 1000).toISOString() };
      }
    }
    if (Object.keys(imp).length) map.improvements = imp;
  }
}

// Saved maps brought up to date from a fetch without any times: each member's
// club place (if this fetch has places), members new on the map, and when each
// best was set. A best set after the saved one makes the saved time outdated,
// so it becomes unknown; countImprovements then sees the newer date.
export function withPlaces(savedMaps, freshMaps) {
  return (savedMaps ?? []).map((m) => {
    const fresh = freshMaps?.find((x) => x.uid === m.uid);
    if (!fresh?.records?.length) return m;
    const byId = new Map(fresh.records.map((r) => [r.accountId, r]));
    const hasPlaces = fresh.records.some((r) => r.clubPos);
    const ids = new Set((m.records ?? []).map((r) => r.accountId));
    // Members new on this map since the saved copy are added (time unknown).
    const added = fresh.records.filter((r) => !ids.has(r.accountId)).map((r) => ({ ...r, time: null, worldRank: null }));
    return {
      ...m,
      records: [...(m.records ?? []), ...added].map((saved) => {
        const f = byId.get(saved.accountId);
        const r = newer(f?.at, saved.at) ? { ...saved, time: null, worldRank: null, at: f.at } : saved;
        if (!hasPlaces) return r;
        const { clubPos, ...rest } = r;
        return f?.clubPos ? { ...rest, clubPos: f.clubPos } : rest;
      }),
    };
  });
}

// Fresh standings, with each member's saved live world rank where the fresh
// copy has none.
export function keepWorldRanks(saved, fresh) {
  const old = new Map((saved ?? []).filter((s) => s.worldRank).map((s) => [s.accountId, s]));
  return (fresh ?? []).map((s) => (s.worldRank || !old.has(s.accountId)
    ? s : { ...s, worldRank: old.get(s.accountId).worldRank, rankAt: old.get(s.accountId).rankAt ?? null }));
}

// Holes in a fetch filled from the saved copy: a failed standings call or a
// failed map must not blank (or freeze as blank) what an earlier run had.
export function fillGaps(saved, fresh) {
  if (!saved) return fresh;
  return {
    ...fresh,
    standings: fresh.standings?.length ? fresh.standings : saved.standings ?? fresh.standings,
    maps: (fresh.maps ?? []).map((m) => {
      const old = saved.maps?.find((x) => x.uid === m.uid);
      return m.records?.length || !old?.records?.length ? m : { ...m, records: old.records };
    }),
  };
}

// A finished week keeps the results it ended with: Nadeo gives all-time
// bests, so one driven after the end is swapped for the saved one.
export function dropLate(saved, fresh) {
  if (fresh.kind !== 'weeklyshorts' || !fresh.closed || !fresh.end) return fresh;
  const late = (r) => Boolean(r.at && Date.parse(r.at) / 1000 >= fresh.end);
  return {
    ...fresh,
    maps: (fresh.maps ?? []).map((m) => {
      if (!m.records?.some(late)) return m;
      const old = saved?.maps?.find((x) => x.uid === m.uid);
      return {
        ...m,
        records: m.records.flatMap((r) => {
          if (!late(r)) return [r];
          const o = old?.records?.find((x) => x.accountId === r.accountId);
          return o && !late(o) ? [o] : []; // first driven after the end: not part of the week
        }),
      };
    }),
  };
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

const hasTimes = (c) => Boolean(c?.standings?.length) || Boolean(c?.maps?.some((m) => m.records?.length));
const hasMapTimes = (c) => Boolean(c?.maps?.some((m) => m.records?.some((r) => r.time != null)));

async function saveCampaign(dir, campaign, now) {
  const path = join(dir, `${campaign.campaignId}.json`);
  const existing = await readJson(path);
  // Frozen weeks are final, unless they were frozen without any map times
  // (an earlier bug) and this run has them.
  if (existing?.frozen && (hasMapTimes(existing) || !hasMapTimes(campaign))) {
    // Times stay as they were, but world ranks missing from an earlier run
    // are added if this run has them for the same time.
    let added = 0;
    for (const map of existing.maps ?? []) {
      const fresh = campaign.maps?.find((m) => m.uid === map.uid);
      for (const r of map.records ?? []) {
        if (r.worldRank || r.time == null) continue;
        const match = fresh?.records?.find((x) => x.accountId === r.accountId && x.time === r.time && x.worldRank);
        if (match) { r.worldRank = match.worldRank; added++; }
      }
    }
    if (!added) return 'kept (frozen)';
    await writeFile(path, JSON.stringify(existing));
    return `kept (frozen), added ${added} world ranks`;
  }
  // A run without Nadeo data must not overwrite one that had it.
  if (existing && hasTimes(existing) && !hasTimes(campaign)) return 'kept (has times)';
  if (existing?.maps?.length) campaign = fillGaps(existing, campaign);
  campaign = dropLate(existing, campaign);
  // If this run couldn't get map times, keep the ones saved before.
  // The club places on each map (clubPos) and the dates of new bests still
  // come from this run.
  if (existing && hasMapTimes(existing) && !hasMapTimes(campaign)) campaign = { ...campaign, maps: withPlaces(existing.maps, campaign.maps) };

  // Live world ranks for the week: if this run couldn't get one, keep the
  // last one seen (rankAt says when it was).
  if (existing?.standings && campaign.standings) campaign = { ...campaign, standings: keepWorldRanks(existing.standings, campaign.standings) };

  if (existing && campaign.maps !== existing.maps) countImprovements(existing.maps, campaign.maps, now);
  else if (existing) for (const m of campaign.maps ?? []) { const o = existing.maps?.find((x) => x.uid === m.uid); if (o?.improvements) m.improvements = o.improvements; }

  // Who held club 1st on each map, in order (for the Hall of Fame's snipes).
  for (const m of campaign.maps ?? []) {
    const log = updateFirstLog(existing?.maps?.find((x) => x.uid === m.uid), m, new Date(now * 1000).toISOString());
    if (log.length) m.firstLog = log;
  }

  // Final only once it's whole: standings and every map's records are in.
  const whole = Boolean(campaign.standings?.length) && campaign.maps.every((m) => m.records != null);
  const frozen = Boolean(campaign.closed && hasMapTimes(campaign) && whole && campaign.end && now >= campaign.end + FREEZE_AFTER_SECONDS);
  await writeFile(path, JSON.stringify({ ...campaign, frozen, savedAt: new Date(now * 1000).toISOString() }));
  return frozen ? 'saved (now frozen)' : 'saved';
}

async function writeIndex(dir) {
  const files = (await readdir(dir)).filter((f) => /^\d+\.json$/.test(f));
  const items = [];
  for (const f of files) {
    const c = await readJson(join(dir, f));
    if (!c) continue;
    items.push({
      campaignId: c.campaignId, name: c.name, week: c.week, year: c.year, seasonUid: c.seasonUid,
      start: c.start, end: c.end, closed: c.closed, frozen: c.frozen, hasTimes: hasTimes(c),
      standings: c.standings?.map((s) => ({ accountId: s.accountId, clubPos: s.clubPos })) ?? null,
    });
  }
  items.sort((a, b) => (b.start ?? 0) - (a.start ?? 0) || b.campaignId - a.campaignId);
  await writeFile(join(dir, 'index.json'), JSON.stringify(items));
  return items;
}

export async function main(rawDir = 'raw', storeDir = 'store', now = Math.floor(Date.now() / 1000)) {
  const live = await readJson(join(rawDir, 'live.json'));
  if (!live) throw new Error(`No ${join(rawDir, 'live.json')} to merge`);

  const seasonsDir = join(storeDir, 'seasons');
  const weeksDir = join(storeDir, 'weeks');
  await mkdir(seasonsDir, { recursive: true });
  await mkdir(weeksDir, { recursive: true });

  if (live.season) console.log(`Season ${live.season.name}: ${await saveCampaign(seasonsDir, live.season, now)}`);
  // The season before it, for a few days after it ended, so its last times count.
  if (live.previousSeason) console.log(`Season ${live.previousSeason.name}: ${await saveCampaign(seasonsDir, live.previousSeason, now)}`);
  for (const w of live.weeks ?? []) console.log(`${w.name}: ${await saveCampaign(weeksDir, w, now)}`);

  const seasons = await writeIndex(seasonsDir);
  const weeks = await writeIndex(weeksDir);

  // Weekly world ranks only ever grow: keep everything seen before, add new.
  const previous = await readJson(join(storeDir, 'latest.json'));
  const weeklyRanks = {};
  const ids = new Set([...Object.keys(previous?.weeklyRanks ?? {}), ...Object.keys(live.weeklyRanks ?? {})]);
  for (const id of ids) {
    const bySeason = new Map();
    for (const r of previous?.weeklyRanks?.[id] ?? []) bySeason.set(r.seasonUid, r);
    for (const r of live.weeklyRanks?.[id] ?? []) bySeason.set(r.seasonUid, r);
    weeklyRanks[id] = [...bySeason.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  }

  // Remember names of past members so old results still show a name.
  const knownNames = { ...(previous?.knownNames ?? {}) };
  // While trackmania.io is down a name is only the start of the account ID:
  // keep the real one seen before. An empty member list means the fetch
  // failed, so the saved club and members stay.
  const isId = (m) => !m.name || m.accountId.startsWith(m.name);
  const fresh = (live.members ?? []).map((m) => (isId(m) && knownNames[m.accountId] ? { ...m, name: knownNames[m.accountId] } : m));
  const members = fresh.length ? fresh : previous?.members ?? [];
  const club = fresh.length || !previous?.club ? live.club : previous.club;
  for (const m of members) knownNames[m.accountId] = m.name;

  const latest = {
    generatedAt: live.generatedAt,
    sources: live.sources,
    errors: live.errors,
    club,
    members,
    knownNames,
    currentSeasonId: live.season?.campaignId ?? seasons[0]?.campaignId ?? null,
    currentWeekId: live.weeks?.[0]?.campaignId ?? weeks[0]?.campaignId ?? null,
    weeklyRanks,
  };
  await writeFile(join(storeDir, 'latest.json'), JSON.stringify(latest));
  console.log(`Store: ${seasons.length} season(s), ${weeks.length} week(s)`);
  return latest;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2], process.argv[3]).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
