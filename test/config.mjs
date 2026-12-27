// Settings: what's filled in when config.json leaves it blank, and the check
// that keeps a copy that isn't set up yet from running. No network.
//
//   node test/config.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, cp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pagesUrl, withDefaults } from '../scripts/config.mjs';

assert.equal(pagesUrl('Some-One/my-club'), 'https://some-one.github.io/my-club/');
assert.equal(pagesUrl('Some-One/some-one.github.io'), 'https://some-one.github.io/');
assert.equal(pagesUrl(undefined), '');

const env = { GITHUB_REPOSITORY: 'Some-One/my-club' };
let c = withDefaults({ clubId: '42', clubName: ' ' }, env);
assert.equal(c.clubId, 42);
assert.equal(c.clubName, '');
assert.equal(c.siteUrl, 'https://some-one.github.io/my-club/');
assert.equal(c.userAgent, 'trackmania-club-overview / https://github.com/Some-One/my-club');
c = withDefaults({ clubId: 42, siteUrl: 'https://club.example', contact: 'me' }, env);
assert.equal(c.siteUrl, 'https://club.example/');
assert.equal(c.contact, 'me');
for (const bad of [0, -1, 1.5, 'abc', null, undefined]) assert.equal(withDefaults({ clubId: bad }, {}).clubId, 0);

// --check, as the workflow runs it.
const dir = await mkdtemp(join(tmpdir(), 'config-'));
await cp(fileURLToPath(new URL('../scripts/config.mjs', import.meta.url)), join(dir, 'scripts', 'config.mjs'));
const run = async (clubId, event) => {
  await writeFile(join(dir, 'config.json'), JSON.stringify({ clubId }));
  await writeFile(join(dir, 'out'), '');
  const res = spawnSync('node', [join(dir, 'scripts', 'config.mjs'), '--check'], { env: { PATH: process.env.PATH, GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: join(dir, 'out') }, encoding: 'utf8' });
  return { code: res.status, out: await readFile(join(dir, 'out'), 'utf8') };
};
assert.deepEqual(await run(0, 'schedule'), { code: 0, out: 'set=false\n' });
assert.deepEqual(await run(0, 'workflow_dispatch'), { code: 1, out: 'set=false\n' });
assert.deepEqual(await run(42, 'schedule'), { code: 0, out: 'set=true\n' });

// The demo builds, with a finished week, the running one and replays.
const demo = join(dir, 'demo');
execFileSync('node', [fileURLToPath(new URL('../demo/build.mjs', import.meta.url)), demo], { stdio: 'pipe' });
const json = async (p) => JSON.parse(await readFile(join(demo, 'data', p), 'utf8'));
const weeks = await json('weeks/index.json');
assert.ok(weeks[0].closed === false && weeks.slice(2).every((w) => w.frozen), 'one running week, older ones final');
assert.ok((await json('replays/index.json')).weeks.length >= 4);
console.log('OK: settings and demo');
