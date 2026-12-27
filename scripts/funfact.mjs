// Trackmania fun facts for Discord, one every 48 hours. The "Fun fact"
// workflow runs this daily and posts the result with scripts/discord.mjs.
//
//   node scripts/funfact.mjs funfacts/facts.md events/funfact.json [--force]
//
// No saved state: the time picks the fact. Every 48-hour slot since 1970 gets
// the next fact in a fixed shuffled order, so all of them come up once before
// any repeats. The daily run only posts on the first UTC day of a slot (every
// other day); --force (a run by hand) posts the current slot's fact anyway.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';

export const TITLE = '🏎️ Trackmania fun fact';
export const DAY_MS = 24 * 60 * 60 * 1000;
export const SLOT_MS = 2 * DAY_MS;

// True on the first UTC day of each 48-hour slot.
export const isPostDay = (now = Date.now()) => Math.floor(now / DAY_MS) % 2 === 0;

// facts.md → [{ heading, text }]. Facts are separated by lines of "---";
// the part before the first one is notes for editors.
export function parseFacts(md) {
  return md.replace(/\r\n/g, '\n').split(/^---[ \t]*$/m).slice(1)
    .map((block) => block.trim()).filter(Boolean)
    .map((block) => {
      const [heading, ...rest] = block.split('\n');
      return { heading: heading.trim(), text: rest.join('\n').trim() };
    });
}

// Same shuffle every run for the same number of facts (seeded PRNG).
export function order(n, seed = 0x7a3c) {
  const idx = Array.from({ length: n }, (_, i) => i);
  let s = (seed ^ n) >>> 0;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 2 ** 32; };
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  return idx;
}

export function pick(facts, now = Date.now()) {
  if (!facts.length) return null;
  const slot = Math.floor(now / SLOT_MS);
  return facts[order(facts.length)[slot % facts.length]];
}

export const toMessage = (fact) => ({
  title: TITLE,
  text: `${fact.heading}\n${fact.text}`.slice(0, 3900),
  url: null,
  markdown: true,
});

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const [factsPath = 'funfacts/facts.md', outPath = 'events/funfact.json'] = args.filter((a) => a !== '--force');
  const facts = parseFacts(await readFile(factsPath, 'utf8'));
  const fact = pick(facts);
  if (!fact) { console.log('::error::No fun facts found.'); process.exit(1); }
  await mkdir(dirname(outPath), { recursive: true });
  if (!force && !isPostDay()) {
    await writeFile(outPath, '[]');
    console.log('Not a fun fact day (one every 48 hours): nothing to post.');
  } else {
    await writeFile(outPath, JSON.stringify([toMessage(fact)], null, 1));
    console.log(`${facts.length} facts. Posting: ${fact.heading}`);
  }
}
