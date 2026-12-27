// Portal changelogs for Discord. Each user-visible change adds one file to
// changelog/ (see changelog/README.md). After the next website update, the
// notify job posts every entry it hasn't posted before, so the post only goes
// out once the change is actually live.
//
//   node scripts/changelog.mjs changelog store events/events.json
//   node scripts/changelog.mjs --mark events/events.json store   (after deploy)
//
// New entries are added to the front of the events file that
// scripts/discord.mjs posts. Which entries were already posted is saved on
// the data branch (store/changelog-posted.json), but only by --mark, once the
// website deploy has worked: a failed deploy leaves them to post next time.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';

export const titleFor = (clubName) => `🏁 ${clubName || 'Club'} portal update`;
export const ENTRY = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/;
const MAX_TEXT = 3900; // Discord allows 4096 in an embed description

const readJson = async (path) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch { return null; } };

// One entry file → one Discord message. An optional first line "# Title"
// replaces the default title. The site link goes at the top, as in the
// hand-written changelogs.
export function toMessage(file, md, siteUrl = '', clubName = '') {
  let body = md.replace(/\r\n/g, '\n').trim();
  let title = titleFor(clubName);
  const h = body.match(/^# (.+)\n*/);
  if (h) { title = h[1].trim(); body = body.slice(h[0].length).trim(); }
  const text = [siteUrl, body].filter(Boolean).join('\n\n');
  return {
    title: title.slice(0, 250),
    text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text,
    url: siteUrl || null,
    markdown: true,
    entry: file,
  };
}

// Entries in the folder that haven't been posted yet, oldest first.
export async function pending(dir, posted = []) {
  let files = [];
  try { files = await readdir(dir); } catch { return []; }
  return files.filter((f) => ENTRY.test(f) && !posted.includes(f)).sort();
}

// Adds the entries in an events file to the posted list. Returns how many.
export async function mark(eventsPath, storeDir) {
  const statePath = join(storeDir, 'changelog-posted.json');
  const posted = (await readJson(statePath)) ?? [];
  const add = ((await readJson(eventsPath)) ?? []).map((e) => e.entry).filter((f) => f && ENTRY.test(f) && !posted.includes(f));
  if (add.length) await writeFile(statePath, `${JSON.stringify([...posted, ...add], null, 1)}\n`);
  return add.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv[2] === '--mark') {
  const [eventsPath = 'events/events.json', storeDir = 'store'] = process.argv.slice(3);
  console.log(`Changelog entries marked as posted: ${await mark(eventsPath, storeDir)}`);
} else if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir = 'changelog', storeDir = 'store', eventsPath = 'events/events.json'] = process.argv.slice(2);
  const cfg = await loadConfig();
  const statePath = join(storeDir, 'changelog-posted.json');
  const posted = (await readJson(statePath)) ?? [];
  const todo = await pending(dir, posted);
  const msgs = [];
  for (const f of todo) msgs.push(toMessage(f, await readFile(join(dir, f), 'utf8'), cfg.siteUrl, cfg.clubName || (await readJson(join(storeDir, 'latest.json')))?.club?.name));
  const list = msgs.concat((await readJson(eventsPath)) ?? []);
  await mkdir(dirname(eventsPath), { recursive: true });
  await writeFile(eventsPath, JSON.stringify(list, null, 1));
  console.log(`Changelog entries to post: ${todo.length}`);
  for (const f of todo) console.log(`- ${f}`);
}
