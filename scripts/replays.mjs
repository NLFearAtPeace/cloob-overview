// Builds the top-down replays for Weekly Shorts and season maps: for each map, every
// club member's best run (from their ghost) and a sketch of the map (from the
// map file). Runs in its own job without the Nadeo secrets: the download
// links come from the fetch job, and the files download without a login.
//
//   node scripts/replays.mjs raw/replay-sources.json store out
//
// (Season and week entries share one list in index.json, `weeks`, with
// `kind` telling them apart.)
// Reads store/replays/index.json (what's already built) and writes, to
// (Weekly Shorts weeks only once they've ended; see isOpenWeek.)
// out/replays/, a new index.json plus <mapUid>.json for each map that is new,
// whose club times changed, or that was built by an older BUILD. A week's replays stop changing 6 hours after
// it ends, the same as its results (see merge.mjs).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';
import { readGhostPath } from './gbx/ghost.mjs';
import { mapLayer } from './gbx/layer.mjs';

const FREEZE_AFTER_SECONDS = 6 * 3600;
const STEP = 50; // ms between samples in the output
const MAX_BYTES = { ghost: 10 * 1024 * 1024, map: 40 * 1024 * 1024 };

const readJson = async (path, fallback) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return fallback; } };
const { userAgent } = await loadConfig();

// Only Nadeo's file hosts, only https, never with credentials, size-capped.
async function download(url, kind) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !/(^|\.)nadeo\.(live|online)$/.test(u.hostname)) throw new Error(`not a Nadeo file host: ${u.hostname}`);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(u, { headers: { 'User-Agent': userAgent }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (Number(res.headers.get('content-length')) > MAX_BYTES[kind]) throw new Error('file too large');
      const bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > MAX_BYTES[kind]) throw new Error('file too large');
      return bytes;
    } catch (e) {
      if (attempt >= 2 || /too large/.test(e.message)) throw new Error(`${kind} download (${u.hostname}): ${e.message}`);
      await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
    }
  }
}

// A ghost can hold several car tracks: the player's car, other cars that
// were on screen during the run (e.g. the medal ghosts on season maps, all
// starting at 0), and, on maps that swap the car mid-run, the player's next
// car. The player's car is the one that is at the finish at the run's time;
// without the map's finish positions, the one sampled most evenly every 50 ms.
// Later tracks that start after it ends are the same run in another car.
const near = (p, goals) => Math.min(...goals.map(([x, z]) => Math.hypot(p.x - x, p.z - z)));
export function runTracks(ghost, endTime, goals = []) {
  const all = ghost.tracks.filter((tr) => tr.length).map((tr) => {
    const pts = [...tr].sort((a, b) => a.t - b.t);
    const gaps = pts.slice(1).map((p, i) => p.t - pts[i].t).sort((a, b) => a - b);
    return { from: pts[0].t, to: pts[pts.length - 1].t, pts, step: gaps[gaps.length >> 1] ?? Infinity };
  });
  if (!all.length) return [];
  const score = goals.length
    ? (tr) => near(at(tr.pts, endTime), goals)
    : (tr) => Math.abs(tr.step - STEP) * 1e6 - tr.pts.length;
  const main = all.reduce((best, tr) => (score(tr) < score(best) ? tr : best));
  // Car swaps: the cars driven before it, each ending before the next starts,
  // and any after it.
  const run = [main];
  for (;;) {
    const prev = all.filter((tr) => tr.to < run[0].from).sort((a, b) => b.to - a.to)[0];
    if (!prev) break;
    run.unshift(prev);
  }
  for (const tr of all) if (tr.from > run[run.length - 1].to) run.push(tr);
  return run;
}

// Where a sorted track is at time t (linear between samples, held at the ends).
function at(pts, t) {
  let lo = 0; let hi = pts.length - 1;
  if (t <= pts[0].t) return pts[0];
  if (t >= pts[hi].t) return pts[hi];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].t <= t) lo = mid; else hi = mid; }
  const a = pts[lo]; const b = pts[hi]; const k = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k };
}

// Positions every 50 ms as a flat [x, y, z, ...] list, rounded to 10 cm.
export function path(ghost, endTime, goals = []) {
  const tracks = runTracks(ghost, endTime, goals);
  if (!tracks.length || tracks.reduce((n, tr) => n + tr.pts.length, 0) < 2) throw new Error('ghost has no positions');
  const out = [];
  const r1 = (v) => Math.round(v * 10) / 10;
  for (let t = 0; t <= endTime; t += STEP) {
    let tr = tracks[0];
    for (const x of tracks) if (x.from <= t) tr = x; // the car in use at t
    const p = at(tr.pts, t);
    out.push(r1(p.x), r1(p.y), r1(p.z));
  }
  return out;
}

// For the log: the layout of a ghost with more than one track.
const describe = (ghost) => ghost.tracks.map((tr) => `[begin ${tr.begin} end ${tr.end} t ${tr[0]?.t}..${tr[tr.length - 1]?.t} n ${tr.length}]`).join(' ');

// Bump to rebuild every replay that isn't frozen (after a fix to the builder).
const BUILD = 5;
const keyOf = (m) => `v${BUILD}|${m.ghosts.map((g) => `${g.accountId}:${g.time}`).sort().join(',')}${m.wr ? `|wr:${m.wr.accountId}:${m.wr.time}` : ''}`;

async function buildMap(week, m) {
  // The map file first: its finish positions tell which car in a ghost is the player's.
  let complete = true; // false: something didn't download, try again next run
  let file = null; let goals = [];
  if (m.fileUrl) {
    try {
      file = await download(m.fileUrl, 'map');
      try {
        goals = mapLayer(file, [-1e6, -1e6, 1e6, 1e6], 0).marks.filter(([tag]) => /goal|finish/i.test(tag)).map(([, x, z]) => [x, z]);
      } catch { /* no finish positions: fall back to the evenly sampled track */ }
    } catch (e) { complete = false; console.warn(`::warning::${week.name} map ${m.n}: ${e.message}`); }
  }

  const runs = [];
  for (const g of m.ghosts) {
    try {
      const ghost = readGhostPath(await download(g.url, 'ghost'));
      if (ghost.tracks.length > 1) console.log(`${week.name} map ${m.n} ${g.accountId.slice(0, 8)}: ${ghost.tracks.length} tracks ${describe(ghost)}`);
      runs.push({ accountId: g.accountId, time: g.time, step: STEP, xyz: path(ghost, g.time, goals) });
    } catch (e) {
      complete = false;
      console.warn(`::warning::${week.name} map ${m.n}: a ghost failed: ${e.message}`);
    }
  }
  if (!runs.length) return null;
  runs.sort((a, b) => a.time - b.time);

  // The world record holder's run, for comparison (see fetch.mjs).
  let wr = null;
  if (m.wr) {
    try {
      const ghost = readGhostPath(await download(m.wr.url, 'ghost'));
      wr = { accountId: m.wr.accountId, name: m.wr.name, time: m.wr.time, step: STEP, xyz: path(ghost, m.wr.time, goals) };
    } catch (e) {
      complete = false;
      console.warn(`::warning::${week.name} map ${m.n}: the world record ghost failed: ${e.message}`);
    }
  }

  let layer = null; let author = null;
  if (file) {
    const all = runs.flatMap((r) => { const p = []; for (let i = 0; i < r.xyz.length; i += 3) p.push([r.xyz[i], r.xyz[i + 2]]); return p; });
    const xs = all.map((p) => p[0]); const zs = all.map((p) => p[1]);
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < minX) minX = xs[i];
      if (xs[i] > maxX) maxX = xs[i];
      if (zs[i] < minZ) minZ = zs[i];
      if (zs[i] > maxZ) maxZ = zs[i];
    }
    const bbox = [minX, minZ, maxX, maxZ];
    try { layer = mapLayer(file, bbox); } catch (e) { console.warn(`::warning::${week.name} map ${m.n}: map sketch failed: ${e.message}`); }
    try { // the author's run, if the map file has it
      const g = readGhostPath(file);
      if (g.tracks.length && g.end > 0) author = { accountId: null, name: 'Author', time: g.end, step: STEP, xyz: path(g, g.end, goals) };
    } catch { /* no author ghost in this map */ }
  }
  return { complete, data: { week: week.name, n: m.n, mapName: m.name, mapUid: m.uid, runs, author, wr, layer } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
const [sourcesPath = 'raw/replay-sources.json', storeDir = 'store', outDir = 'out'] = process.argv.slice(2);
const sources = await readJson(sourcesPath, { weeks: [] });
const index = await readJson(join(storeDir, 'replays', 'index.json'), { weeks: [] });
index.weeks ??= [];
const now = Math.floor(Date.now() / 1000);
await mkdir(join(outDir, 'replays'), { recursive: true });

let built = 0;
// A Weekly Shorts week gets replays only once it has ended: until then its
// times are hidden, and a replay would show everyone's line and time.
const isOpenWeek = (w) => (w.kind ?? 'weeklyshorts') === 'weeklyshorts' && !(w.closed || (w.end && now >= w.end));
index.weeks = index.weeks.filter((w) => !isOpenWeek(w));

for (const week of sources.weeks ?? []) {
  if (isOpenWeek(week)) continue;
  let entry = index.weeks.find((w) => w.campaignId === week.campaignId);
  const frozen = week.closed && week.end && now - week.end > FREEZE_AFTER_SECONDS;
  // A frozen week is built once per BUILD (so a new builder, e.g. the world
  // record runs, reaches the weeks still in the sources once).
  const current = entry?.maps.every((x) => x.key?.startsWith(`v${BUILD}|`));
  if (entry && frozen && current && entry.maps.length >= week.maps.filter((m) => m.ghosts.length).length) continue;
  if (!entry) { entry = { campaignId: week.campaignId, kind: week.kind ?? 'weeklyshorts', week: week.name, end: week.end, maps: [] }; index.weeks.push(entry); }
  for (const m of week.maps) {
    if (!m.ghosts.length) continue;
    const key = keyOf(m);
    const have = entry.maps.find((x) => x.mapUid === m.uid);
    if (have?.key === key) continue;
    const res = await buildMap(week, m);
    if (!res) continue;
    // A partly failed build is shown but rebuilt on the next run.
    const item = { n: m.n, name: m.name, mapUid: m.uid, key: res.complete ? key : `partial:${key}` };
    if (have) Object.assign(have, item); else entry.maps.push(item);
    entry.maps.sort((a, b) => a.n - b.n);
    await writeFile(join(outDir, 'replays', `${m.uid}.json`), JSON.stringify(res.data));
    built++;
    console.log(`${week.name} map ${m.n}: ${res.data.runs.length} runs${res.data.layer ? ', map sketch' : ''}${res.data.author ? ', author run' : ''}${res.data.wr ? ', world record' : ''}`);
  }
}
index.weeks.sort((a, b) => (b.end ?? 0) - (a.end ?? 0));
await writeFile(join(outDir, 'replays', 'index.json'), JSON.stringify(index));
console.log(`Replays: ${built} built, ${index.weeks.reduce((n, w) => n + w.maps.length, 0)} in total`);
}
