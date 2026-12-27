// Changelog posts: entry files → Discord messages, each posted only once.
// Temp folders, no network.
//
//   node test/changelog.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { titleFor, toMessage, pending } from '../scripts/changelog.mjs';
import { payload } from '../scripts/discord.mjs';

const SITE = 'https://example.github.io/portal/';

// Default title, link on top, markdown kept.
let m = toMessage('2026-12-16-a.md', '🏆 **NEW**\n- one\n', SITE);
assert.equal(m.title, '🏁 Club portal update');
assert.equal(toMessage('x.md', 'hi', SITE, 'Speed Club').title, titleFor('Speed Club'));
assert.equal(m.text, `${SITE}\n\n🏆 **NEW**\n- one`);
assert.equal(m.url, SITE);
// "# Title" first line replaces it.
m = toMessage('x.md', '# Big news\n\nbody', SITE);
assert.equal(m.title, 'Big news');
assert.equal(m.text, `${SITE}\n\nbody`);
// Long entries are cut to fit Discord.
assert.ok(toMessage('x.md', 'a'.repeat(5000), SITE).text.length <= 3900);

// Discord payload keeps markdown for changelogs, escapes everything else, never pings.
const p = payload(toMessage('x.md', '**bold** @everyone', SITE));
assert.match(p.embeds[0].description, /\*\*bold\*\*/);
assert.doesNotMatch(p.embeds[0].description, /@everyone/);
assert.deepEqual(p.allowed_mentions, { parse: [] });
assert.match(payload({ title: 't', text: '**x**' }).embeds[0].description, /\\\*\\\*x/);

// Only well-named, unposted entries, oldest first.
const root = await mkdtemp(join(tmpdir(), 'changelog-'));
const dir = join(root, 'changelog'); const store = join(root, 'store');
await mkdir(dir); await mkdir(store);
for (const f of ['2026-12-20-b.md', '2026-12-16-a.md', 'README.md', 'notes.txt']) await writeFile(join(dir, f), `# ${f}\nhi`);
assert.deepEqual(await pending(dir), ['2026-12-16-a.md', '2026-12-20-b.md']);
assert.deepEqual(await pending(dir, ['2026-12-16-a.md']), ['2026-12-20-b.md']);

// The CLI: adds entries in front of the other events and remembers them.
const script = fileURLToPath(new URL('../scripts/changelog.mjs', import.meta.url));
const events = join(root, 'events', 'events.json');
await mkdir(join(root, 'events'));
await writeFile(events, JSON.stringify([{ title: 'New club 1st', text: 'x' }]));
execFileSync('node', [script, dir, store, events]);
let list = JSON.parse(await readFile(events, 'utf8'));
assert.deepEqual(list.map((e) => e.title), ['2026-12-16-a.md', '2026-12-20-b.md', 'New club 1st']);
// Not marked as posted until --mark (after the deploy): a failed deploy posts them next time.
await assert.rejects(readFile(join(store, 'changelog-posted.json')));
execFileSync('node', [script, dir, store, join(root, 'events', 'again.json')]);
assert.equal(JSON.parse(await readFile(join(root, 'events', 'again.json'), 'utf8')).length, 2);
execFileSync('node', [script, '--mark', events, store]);
assert.deepEqual(JSON.parse(await readFile(join(store, 'changelog-posted.json'), 'utf8')), ['2026-12-16-a.md', '2026-12-20-b.md']);
execFileSync('node', [script, '--mark', events, store]); // marking twice changes nothing
assert.deepEqual(JSON.parse(await readFile(join(store, 'changelog-posted.json'), 'utf8')), ['2026-12-16-a.md', '2026-12-20-b.md']);
// Next run: nothing new to post; works without an events file too.
execFileSync('node', [script, dir, store, join(root, 'events', 'second.json')]);
list = JSON.parse(await readFile(join(root, 'events', 'second.json'), 'utf8'));
assert.deepEqual(list, []);

// The entries in the repo are all well named.
const repo = fileURLToPath(new URL('../changelog', import.meta.url));
for (const f of await pending(repo)) assert.ok(toMessage(f, await readFile(join(repo, f), 'utf8'), SITE).text.length > SITE.length);

console.log('changelog: all good');
