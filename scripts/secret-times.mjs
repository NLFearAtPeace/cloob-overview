// Secret times for the running Weekly Shorts week, like in the game: times
// are shown for the first 48 hours after the maps come out, then stay secret
// ("Unknown" on the site) until the week ends.
//
//   node scripts/secret-times.mjs _site/data
//
// Run on the website copy only (the publish job's "Build site" step). The
// `data` branch keeps the real times, so the week's results appear as usual
// once it ends. site/app.js applies the same rule in the browser, which
// covers the time between the 48-hour mark and the next update.
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SECRET_AFTER_SECONDS = 48 * 3600;

// True while a week's times must be secret: 48 h after it started, until it ends.
export function isSecret(c, now = Math.floor(Date.now() / 1000)) {
  if (!c || c.start == null || c.closed) return false;
  if (c.end != null && now >= c.end) return false;
  return now >= c.start + SECRET_AFTER_SECONDS;
}

// The week without anything that gives the times away: times, world ranks,
// when each best was set, the log of who held club 1st and when, and the order of the players on each map (sorted by
// time). The club standings (place and points for the week) and each
// member's club place on each map stay: like in the game, everyone can see
// who's ahead, just not the times.
export function hideTimes(c) {
  return {
    ...c,
    secret: true,
    maps: (c.maps ?? []).map(({ firstLog, improvements, ...m }) => ({
      ...m,
      ...(improvements ? { improvements: Object.fromEntries(Object.entries(improvements).map(([id, i]) => [id, { n: i.n }])) } : {}),
      records: m.records == null ? m.records : m.records
        .map((r) => ({ accountId: r.accountId, time: null, worldRank: null, ...(r.clubPos ? { clubPos: r.clubPos } : {}) }))
        .sort((a, b) => a.accountId.localeCompare(b.accountId)),
    })),
  };
}

const readJson = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };

export async function main(dataDir, now = Math.floor(Date.now() / 1000)) {
  const dir = join(dataDir, 'weeks');
  const files = (await readdir(dir).catch(() => [])).filter((f) => /^\d+\.json$/.test(f));
  const hidden = [];
  for (const f of files) {
    const c = await readJson(join(dir, f));
    if (!isSecret(c, now)) continue;
    await writeFile(join(dir, f), JSON.stringify(hideTimes(c)));
    hidden.push(c.campaignId);
  }
  const index = await readJson(join(dir, 'index.json'));
  if (Array.isArray(index)) {
    await writeFile(join(dir, 'index.json'), JSON.stringify(index.map((w) =>
      (hidden.includes(w.campaignId) || isSecret(w, now) ? { ...w, secret: true } : w))));
  }
  console.log(hidden.length ? `Secret times: hid week(s) ${hidden.join(', ')}` : 'Secret times: no week to hide');
  return hidden;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2] ?? '_site/data').catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
