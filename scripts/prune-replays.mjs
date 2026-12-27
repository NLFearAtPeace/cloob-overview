// Deletes replay files that index.json no longer lists (e.g. a Weekly Shorts
// week that is still running), so they aren't published.
//
//   node scripts/prune-replays.mjs store/replays
import { readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'store/replays';
const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8'));
const keep = new Set((index.weeks ?? []).flatMap((w) => w.maps.map((m) => `${m.mapUid}.json`)));
keep.add('index.json');
let removed = 0;
for (const f of await readdir(dir)) {
  if (!f.endsWith('.json') || keep.has(f)) continue;
  await unlink(join(dir, f));
  removed++;
}
console.log(`Replays: ${removed} file(s) no longer listed, removed`);
