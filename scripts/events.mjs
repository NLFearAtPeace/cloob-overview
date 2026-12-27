// Works out what's new for Discord by comparing the saved history before and
// after a merge. Writes a list of messages (plain data, no secrets) that
// scripts/discord.mjs posts in a separate job.
//
//   node scripts/events.mjs before store out/events.json
//
// Messages:
//   - a Weekly Shorts week is live (first time it's seen, still running)
//   - a week's final results (when it becomes frozen, 6 h after it ends)
//   - a new club 1st on a map (someone takes the club's fastest time; while
//     times are secret, from the club place on the map)
//   - live standings for a running week when someone passes someone in the
//     club (also while times are secret), with live world ranks
// Nothing is posted on the very first run (no "before" history), so a fresh
// setup doesn't flood the channel.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { currentLeader, someHidden } from '../site/achievements.js';
import { loadConfig } from './config.mjs';
import { isSecret } from './secret-times.mjs';

const readJson = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };
const plain = (s) => String(s ?? '').replace(/\$([0-9a-f]{3}|[wnoitsgzhl<>]|\$)/gi, (m, c) => (c === '$' ? '$' : ''));

function fmtTime(ms) {
  const m = Math.floor(ms / 60000); const s = Math.floor((ms % 60000) / 1000); const r = String(ms % 1000).padStart(3, '0');
  return m ? `${m}:${String(s).padStart(2, '0')}.${r}` : `${s}.${r}`;
}
const fastest = (map) => (map.records ?? []).filter((r) => r.time != null).sort((a, b) => a.time - b.time)[0] ?? null;
const PLACE = ['🥇', '🥈', '🥉'];
// Who's 1st in the club on a map: fastest time, or club place 1 while any time is hidden.
const leader = (map) => currentLeader(map)?.accountId ?? null;

// "X passed Y" lines for members who moved up in the club since the last
// update, then the full live standings. null when nobody passed anyone.
export function standingsMoves(before, after, name) {
  const was = new Map((before ?? []).map((s) => [s.accountId, s.clubPos]));
  const now = (after ?? []).filter((s) => s.clubPos > 0).slice().sort((a, b) => a.clubPos - b.clubPos);
  const both = now.filter((s) => was.get(s.accountId) > 0);
  const moves = [];
  for (const s of both) {
    const passed = both.filter((o) => o !== s && was.get(o.accountId) < was.get(s.accountId) && o.clubPos > s.clubPos);
    if (passed.length) moves.push(`⬆️ ${name(s.accountId)} passed ${passed.map((o) => name(o.accountId)).join(', ').replace(/, ([^,]*)$/, ' and $1')}`);
  }
  if (!moves.length) return null;
  const table = now.map((s) => [
    `${PLACE[s.clubPos - 1] ?? `${s.clubPos}.`} ${name(s.accountId)}`,
    s.worldRank ? `world #${s.worldRank.toLocaleString('en')}` : null,
    `${(s.points ?? 0).toLocaleString('en')} pts`,
  ].filter(Boolean).join(' · '));
  return `${moves.join('\n')}\n\n${table.join('\n')}`;
}

export async function events(beforeDir, storeDir, siteUrl = '', nowSec = Math.floor(Date.now() / 1000)) {
  const latest = await readJson(join(storeDir, 'latest.json'));
  if (!latest || !(await readJson(join(beforeDir, 'latest.json')))) return [];
  const name = (id) => latest.members?.find((m) => m.accountId === id)?.name ?? latest.knownNames?.[id] ?? 'Someone';
  const link = (hash) => (siteUrl ? `${siteUrl.replace(/\/$/, '')}/${hash}` : null);
  const out = [];

  for (const kind of ['weeks', 'seasons']) {
    const after = (await readJson(join(storeDir, kind, 'index.json'))) ?? [];
    const before = (await readJson(join(beforeDir, kind, 'index.json'))) ?? [];
    for (const item of after) {
      const old = before.find((b) => b.campaignId === item.campaignId);
      const c = await readJson(join(storeDir, kind, `${item.campaignId}.json`));
      if (!c) continue;
      const prev = old ? await readJson(join(beforeDir, kind, `${item.campaignId}.json`)) : null;
      const page = link(`#${kind === 'weeks' ? 'weekly' : 'season'}/${c.campaignId}`);

      if (kind === 'weeks' && !old && !c.closed) {
        out.push({
          title: `Weekly Shorts · ${plain(c.name)} is live`,
          text: c.maps.map((m) => plain(m.name)).join('\n'),
          url: page,
        });
      }

      if (kind === 'weeks' && c.frozen && !prev?.frozen) {
        const top = (c.standings ?? []).slice().sort((a, b) => a.clubPos - b.clubPos).slice(0, 3);
        const winners = c.maps.map((m) => {
          const f = fastest(m);
          return f ? `${plain(m.name)} — ${name(f.accountId)} ${fmtTime(f.time)}` : null;
        }).filter(Boolean);
        out.push({
          title: `Weekly Shorts · ${plain(c.name)} results`,
          text: [
            top.length ? top.map((s) => `${PLACE[s.clubPos - 1] ?? `${s.clubPos}.`} ${name(s.accountId)} · ${s.points.toLocaleString('en')} pts`).join('\n') : null,
            winners.length ? `\nFastest in club per map:\n${winners.join('\n')}` : null,
          ].filter(Boolean).join('\n'),
          url: page,
        });
        continue; // the results already name each map's fastest
      }

      // Live standings for a running week: when anyone moves up past someone
      // in the club. Based on the week's points, so it also posts while the
      // times are secret, with each member's live world rank where known.
      if (kind === 'weeks' && prev && !c.closed && !c.frozen) {
        const msg = standingsMoves(prev.standings, c.standings, name);
        const leaders = (c.maps ?? []).map((m) => [m, leader(m)]).filter(([, id]) => id)
          .map(([m, id]) => `${plain(m.name)} — ${name(id)}`);
        if (msg) {
          out.push({
            title: `Weekly Shorts · ${plain(c.name)} live standings`,
            text: leaders.length ? `${msg}\n\nWinning each map:\n${leaders.join('\n')}` : msg,
            url: page,
          });
        }
      }

      // New club 1st on a map: only while the campaign is still changing, and
      // only where there was a 1st before (not on a map's first times). Not
      // while a week's times are secret (48 h after it starts until it ends).
      if (!prev || c.frozen) continue;
      // While secret: a new club 1st by club place (no times), like in the game.
      if (kind === 'weeks' && isSecret(c, nowSec)) {
        for (const m of c.maps ?? []) {
          const now = leader(m);
          const was = leader(prev.maps?.find((x) => x.uid === m.uid) ?? {});
          if (!now || !was || now === was) continue;
          out.push({
            title: `New club 1st · ${plain(m.name)}`,
            text: `${name(now)} took 1st from ${name(was)} (time secret until Sunday).\n${plain(c.name)}`,
            url: page,
          });
        }
        continue;
      }
      for (const m of c.maps ?? []) {
        const old = prev.maps?.find((x) => x.uid === m.uid) ?? {};
        if (someHidden(m) || someHidden(old)) continue; // can't tell who's fastest
        const now = fastest(m);
        const was = fastest(old);
        if (!now || !was || now.accountId === was.accountId || now.time >= was.time) continue;
        out.push({
          title: `New club 1st · ${plain(m.name)}`,
          text: `${name(now.accountId)} took 1st with ${fmtTime(now.time)}, ${fmtTime(was.time - now.time)} faster than ${name(was.accountId)}.\n${plain(c.name)}`,
          url: page,
        });
      }
    }
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [beforeDir = 'before', storeDir = 'store', outPath = 'out/events.json'] = process.argv.slice(2);
  const cfg = await loadConfig();
  const list = await events(beforeDir, storeDir, cfg.siteUrl);
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(list, null, 1));
  console.log(`Discord messages: ${list.length}`);
  for (const e of list) console.log(`- ${e.title}`);
}
