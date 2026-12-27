// Builds a demo site with a made-up club, so you can look around (and take
// screenshots) before setting anything up. No network, no accounts: the
// players, times, maps and replays are all invented. They go through the same
// merge step as real data, so the pages behave as they do on a live site.
//
//   node demo/build.mjs _demo      (or `npm run demo` to build and open it)
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { APP_NAME } from '../scripts/config.mjs';
import { main as merge } from '../scripts/merge.mjs';
import { main as hideSecretTimes } from '../scripts/secret-times.mjs';
import { card } from '../scripts/replay-cards.mjs';

const DAY = 86400; const WEEK = 7 * DAY;
const WEEKS = 16;
const PLAYERS = [ // name, how far off the author time they usually are
  ['DriftOtter', 0.012], ['Nitrolin', 0.016], ['SlideBiscuit', 0.026], ['KerbHopper', 0.034], ['TurboToast', 0.05], ['WallBounce', 0.075],
];
const RECORD_HOLDER = { accountId: 'd3300000-0000-4000-8000-0000000000ff', name: 'MadeUpRecord' };
const WORDS = [['Neon', 'Quiet', 'Rusty', 'Velvet', 'Paper', 'Copper', 'Lunar', 'Sunken', 'Crooked', 'Frosty'], ['Harbour', 'Spiral', 'Canyon', 'Orchard', 'Circuit', 'Lantern', 'Viaduct', 'Marble', 'Comet', 'Tide']];

// Repeatable pseudo-random numbers from a string.
function random(seed) {
  let s = 2166136261;
  for (const ch of seed) s = Math.imul(s ^ ch.charCodeAt(0), 16777619);
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}
const iso = (sec) => new Date(sec * 1000).toISOString();
const members = PLAYERS.map(([name], i) => ({ accountId: `d3300000-0000-4000-8000-00000000000${i + 1}`, name, role: i ? 'Member' : 'Creator', joined: 1760000000 + i * DAY }));

// ---- courses ----------------------------------------------------------------

// A road through 32 m blocks that never crosses itself, as cells and a smooth
// centre line with a point every metre or so.
function course(seed, blocks) {
  for (let attempt = 0; ; attempt++) {
    const r = random(`${seed}/${attempt}`);
    const cells = [[20, 20]]; const used = new Set(['20,20']);
    let dir = Math.floor(r() * 4); let straight = 0;
    while (cells.length < blocks) {
      const [x, z] = cells.at(-1);
      const turns = straight < 2 ? [0] : r() < 0.5 ? [0, 1, 3] : r() < 0.5 ? [1, 3, 0] : [3, 1, 0];
      const next = turns.map((t) => (dir + t) % 4).map((d) => [d, x + [0, 1, 0, -1][d], z + [1, 0, -1, 0][d]])
        .find(([, a, b]) => !used.has(`${a},${b}`) && a > 4 && b > 4 && a < 36 && b < 36);
      if (!next) break;
      straight = next[0] === dir ? straight + 1 : 0;
      dir = next[0]; cells.push([next[1], next[2]]); used.add(`${next[1]},${next[2]}`);
    }
    if (cells.length < blocks) continue;
    let line = cells.map(([x, z]) => [x * 32 + 16, z * 32 + 16]);
    for (let k = 0; k < 4; k++) { // round the corners
      line = [line[0], ...line.slice(1).flatMap((b, i) => { const a = line[i]; return [[a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]]; }), line.at(-1)];
    }
    const at = [0]; const turn = [0];
    for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    for (let i = 1; i < line.length - 1; i++) {
      const a = Math.atan2(line[i][1] - line[i - 1][1], line[i][0] - line[i - 1][0]); const b = Math.atan2(line[i + 1][1] - line[i][1], line[i + 1][0] - line[i][0]);
      turn.push(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
    }
    turn.push(0);
    return { cells, line, at, turn, length: at.at(-1), seed };
  }
}

// How long the course takes at a good pace: slower into and through corners.
const TOP = 78; // metres per second
function pace(c) {
  const v = c.turn.map((_, i) => {
    let bend = 0;
    for (let k = Math.max(0, i - 6); k <= Math.min(c.turn.length - 1, i + 6); k++) bend += Math.abs(c.turn[k]);
    return Math.min(TOP, 34 + 44 * Math.exp(-bend * 1.6));
  });
  v[0] = 6;
  for (let i = 1; i < v.length; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * 14 * (c.at[i] - c.at[i - 1])));
  for (let i = v.length - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 32 * (c.at[i + 1] - c.at[i])));
  return v;
}

// One run: the course at that pace, with the player's own line and slower bits.
function drive(c, time, who) {
  const r = random(`${c.seed}/${who}`);
  const wave = Array.from({ length: 5 }, (_, k) => [r() * 6.28, (k + 1) * (0.7 + r() * 0.6), r()]);
  const wobble = (f, amp) => amp * wave.reduce((n, [p, w, a]) => n + a * Math.sin(p + w * f * 6.28), 0) / 2.5;
  const v = pace(c); const t = [0];
  for (let i = 1; i < v.length; i++) t.push(t[i - 1] + ((c.at[i] - c.at[i - 1]) / ((v[i] + v[i - 1]) / 2)) * (1 + wobble(c.at[i] / c.length, 0.07)));
  const k = time / t.at(-1); const xyz = []; let i = 0;
  for (let ms = 0; ms <= time; ms += 50) {
    while (i < t.length - 2 && t[i + 1] * k < ms) i++;
    const f = Math.min(1, (ms / k - t[i]) / (t[i + 1] - t[i] || 1));
    const [ax, az] = c.line[i]; const [bx, bz] = c.line[i + 1];
    const len = Math.hypot(bx - ax, bz - az) || 1; const done = (c.at[i] + len * f) / c.length;
    const side = wobble(done * 2.5, 6) * Math.min(1, done * 20);
    xyz.push(...[ax + (bx - ax) * f - ((bz - az) / len) * side, 34, az + (bz - az) * f + ((bx - ax) / len) * side].map((n) => Math.round(n * 10) / 10));
  }
  return xyz;
}

function scenery(c) {
  const r = random(`${c.seed}/trees`); const road = new Set(c.cells.map((p) => p.join())); const items = [];
  const marks = c.cells.map(([x, z], i) => [i === 0 ? 'Spawn' : i === c.cells.length - 1 ? 'Goal' : i % 9 === 0 ? 'Checkpoint' : null, x * 32 + 16, z * 32 + 16]).filter(([tag]) => tag);
  for (const [x, z] of c.cells) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (road.has(`${x + dx},${z + dz}`) || r() < 0.35) continue;
      for (let k = 0; k < 3; k++) items.push(['plant', Math.round((x + dx + r()) * 32), Math.round((z + dz + r()) * 32), 34, Math.round(r() * 600) / 100, 3]);
    }
  }
  return { cells: c.cells.map(([x, z], i) => [marks.some((m) => m[1] === x * 32 + 16 && m[2] === z * 32 + 16) ? 'gate' : 'drive', x * 32, z * 32, 32, i % 4]), items, marks };
}

// ---- campaigns --------------------------------------------------------------

function makeMap(uid, name, position) {
  const r = random(uid); const c = course(uid, 34 + Math.floor(r() * 26)); const v = pace(c);
  let sec = 0;
  for (let i = 1; i < v.length; i++) sec += (c.at[i] - c.at[i - 1]) / ((v[i] + v[i - 1]) / 2);
  const author = Math.round(sec * 1000);
  const round = (k) => Math.ceil((author * k) / 1000) * 1000;
  return {
    course: c,
    info: { uid, mapId: uid, hasClones: false, position, name, authorTime: author, goldTime: round(1.06), silverTime: round(1.2), bronzeTime: round(1.5), thumbnail: null, records: null },
  };
}

// Everyone's attempts on a map: each new best a little faster than the last.
function attempts(map, start, end) {
  return members.flatMap((m, i) => {
    const r = random(`${map.info.uid}/${m.accountId}`);
    if (r() > 0.94 - i * 0.03) return [];
    const best = map.info.authorTime * (0.985 + PLAYERS[i][1] + (r() + r() - 1) * 0.045);
    const tries = 1 + Math.floor(r() * 5);
    return Array.from({ length: tries }, (_, k) => ({
      accountId: m.accountId, at: Math.round(start + (end - start) * Math.min(0.97, ((k + r()) / tries) ** 1.3)),
      time: Math.round(best * (1 + (tries - 1 - k) * (0.006 + r() * 0.008))),
    }));
  });
}

function snapshot(c, now) {
  const closed = now >= c.end;
  const points = new Map();
  const maps = c.maps.map((m) => {
    const best = new Map();
    for (const a of m.attempts) if (a.at <= now && !(best.get(a.accountId)?.time <= a.time)) best.set(a.accountId, a);
    const records = [...best.values()].sort((a, b) => a.time - b.time).map((a, i) => {
      const worldRank = Math.max(3, Math.round(((a.time / m.info.authorTime - 0.955) * 14) ** 3 * 9000));
      points.set(a.accountId, (points.get(a.accountId) ?? 0) + Math.round(9000 / (1 + worldRank / 4000)));
      return { accountId: a.accountId, time: a.time, worldRank, at: iso(a.at), ...(c.kind === 'weeklyshorts' && !closed ? { clubPos: i + 1 } : {}) };
    });
    return { ...m.info, records };
  });
  const standings = [...points].sort((a, b) => b[1] - a[1]).map(([accountId, p], i) => ({ accountId, clubPos: i + 1, points: p,
    ...(c.kind === 'weeklyshorts' && !closed ? { worldRank: overall(c, p), rankAt: iso(now) } : {}) }));
  const { maps: _, ...rest } = c;
  return { ...rest, closed, maps, standings, source: 'demo' };
}
const overall = (c, points) => Math.max(40, Math.round((1 - points / (c.maps.length * 9000)) * 16000));

const QUARTER = ['Winter', 'Spring', 'Summer', 'Fall'];
const quarterStart = (y, q) => Date.UTC(y, q * 3, 1, 15) / 1000;

export async function build(outDir = '_demo', now = Math.floor(Date.now() / 1000)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const data = join(outDir, 'data');
  await rm(outDir, { recursive: true, force: true });
  await cp(join(root, 'site'), outDir, { recursive: true });
  const raw = join(outDir, '.raw'); await mkdir(raw);

  // Weekly Shorts run Sunday 17:00 UTC to Sunday 17:00 UTC.
  const sunday = Math.floor((now - 3 * DAY - 17 * 3600) / WEEK) * WEEK + 3 * DAY + 17 * 3600;
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const start = sunday - (WEEKS - 1 - i) * WEEK; const n = i + 1;
    const maps = Array.from({ length: 5 }, (_x, k) => {
      const r = random(`name${n * 5 + k}`);
      const m = makeMap(`DemoWeek${String(n).padStart(3, '0')}Map${k + 1}xxxxxxxxxxxx`, `${WORDS[0][Math.floor(r() * 10)]} ${WORDS[1][Math.floor(r() * 10)]}`, k);
      return { ...m, attempts: attempts(m, start, start + WEEK) };
    });
    return { kind: 'weeklyshorts', campaignId: 1000 + n, name: `Week ${n}`, week: n, year: new Date(start * 1000).getUTCFullYear(), seasonUid: `demo-week-${n}`, start, end: start + WEEK, maps };
  });
  const d = new Date(now * 1000); let year = d.getUTCFullYear(); let q = Math.floor(d.getUTCMonth() / 3);
  if (now < quarterStart(year, q)) { q--; if (q < 0) { q = 3; year--; } }
  const seasonAt = (y, k) => {
    const name = `${QUARTER[k]} ${y}`; const start = quarterStart(y, k); const end = k === 3 ? quarterStart(y + 1, 0) : quarterStart(y, k + 1);
    const maps = Array.from({ length: 25 }, (_, i) => {
      const nn = String(i + 1).padStart(2, '0'); const m = makeMap(`DemoSeason${y}${k}Map${nn}xxxxxxxxxx`, `${name} - ${nn}`, i);
      return { ...m, attempts: attempts(m, start, end) };
    });
    return { kind: 'seasonal', campaignId: y * 10 + k, name, week: null, year: y, seasonUid: `demo-season-${y}-${k}`, start, end, maps };
  };
  const seasons = [q ? seasonAt(year, q - 1) : seasonAt(year - 1, 3), seasonAt(year, q)];

  // Replays the weeks as they happened, one update every 12 hours, through
  // the real merge step: it counts improvements and logs who held club 1st.
  const quiet = console.log; console.log = () => {};
  try {
    for (let t = weeks[0].start + DAY / 2; ; t = Math.min(now, t + DAY / 2)) {
      const season = seasons.filter((s) => s.start <= t).at(-1) ?? seasons[0];
      const open = weeks.filter((w) => w.start <= t && t < w.end + DAY).map((w) => snapshot(w, t)).reverse();
      const weeklyRanks = Object.fromEntries(members.map((m) => [m.accountId, weeks.filter((w) => w.end <= t).flatMap((w) => {
        const s = snapshot(w, w.end).standings.find((x) => x.accountId === m.accountId);
        return s ? [{ seasonUid: w.seasonUid, rank: overall(w, s.points), at: iso(w.end + 3600) }] : [];
      })]));
      const live = { generatedAt: iso(t), sources: { nadeo: false, tmio: false, demo: true }, errors: [], club: { id: 12345, name: APP_NAME, tag: 'DEMO' }, members, season: snapshot(season, t), weeks: open, weeklyRanks };
      await writeFile(join(raw, 'live.json'), JSON.stringify(live));
      await merge(raw, data, t);
      if (t >= now) break;
    }

    // Replays: this season's maps and the last three finished weeks.
    const dir = join(data, 'replays'); await mkdir(dir);
    const index = { weeks: [] }; const cards = {};
    for (const c of [seasons[1], ...weeks.filter((w) => w.end <= now).slice(-3)]) {
      const entry = { campaignId: c.campaignId, kind: c.kind, week: c.name, end: c.end, maps: [] };
      for (const [i, m] of snapshot(c, Math.min(now, c.end)).maps.entries()) {
        if (!m.records.length) continue;
        const { course: road } = c.maps[i]; const wrTime = Math.round(m.authorTime * 0.955);
        const run = (accountId, time, extra = {}) => ({ accountId, ...extra, time, step: 50, xyz: drive(road, time, accountId ?? 'author') });
        const replay = {
          week: c.name, n: i + 1, mapName: m.name, mapUid: m.uid, runs: m.records.map((r) => run(r.accountId, r.time)),
          author: run(null, m.authorTime, { name: 'Author' }), wr: run(RECORD_HOLDER.accountId, wrTime, { name: RECORD_HOLDER.name }), layer: scenery(road),
        };
        await writeFile(join(dir, `${m.uid}.json`), JSON.stringify(replay));
        cards[m.uid] = card(replay); entry.maps.push({ n: i + 1, name: m.name, mapUid: m.uid });
      }
      index.weeks.push(entry);
    }
    index.weeks.sort((a, b) => b.end - a.end);
    await writeFile(join(dir, 'index.json'), JSON.stringify(index));
    await writeFile(join(dir, 'cards.json'), JSON.stringify(cards));
    await writeFile(join(data, 'site-config.json'), JSON.stringify({ commentsApi: null }));
    await hideSecretTimes(data, now);
  } finally { console.log = quiet; }
  await rm(raw, { recursive: true });
  return outDir;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(`Demo site built in ${await build(process.argv[2])}/`);
}
