// Fun facts: parsing, the no-repeat rotation and the Discord message.
//
//   node test/funfact.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFacts, order, pick, toMessage, isPostDay, DAY_MS, SLOT_MS, TITLE } from '../scripts/funfact.mjs';
import { payload } from '../scripts/discord.mjs';

const md = 'notes for editors\n\n---\n🏁 **One**\nfirst\n\n---\n🏁 **Two**\nsecond\nline\n---\n\n---\n🏁 **Three**\nthird\n';
const facts = parseFacts(md);
assert.deepEqual(facts.map((f) => f.heading), ['🏁 **One**', '🏁 **Two**', '🏁 **Three**']);
assert.equal(facts[1].text, 'second\nline');

// The shuffle is a fixed permutation.
for (const n of [1, 2, 7, 37, 100]) {
  const o = order(n);
  assert.deepEqual([...o].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i));
  assert.deepEqual(order(n), o);
}

// Every fact once per cycle of slots; the same fact all through a slot.
const t0 = 1_800_000_000_000;
const seen = new Set();
for (let k = 0; k < facts.length; k++) seen.add(pick(facts, t0 + k * SLOT_MS).heading);
assert.equal(seen.size, facts.length);
const start = Math.floor(t0 / SLOT_MS) * SLOT_MS;
assert.equal(pick(facts, start), pick(facts, start + SLOT_MS - 1));
assert.equal(pick([], t0), null);

// 48-hour slots; posts on exactly one of the two days in each slot, and the
// post day is the first day of the slot.
assert.equal(SLOT_MS, 2 * DAY_MS);
for (let d = 0; d < 10; d++) {
  const a = start + d * SLOT_MS;
  assert.equal(isPostDay(a + 3 * 3600e3), true);
  assert.equal(isPostDay(a + DAY_MS + 3 * 3600e3), false);
}

// Discord: markdown kept, nobody pinged.
const p = payload(toMessage({ heading: '🏁 **Hi** @everyone', text: 'x' }));
assert.equal(p.embeds[0].title, TITLE);
assert.match(p.embeds[0].description, /\*\*Hi\*\*/);
assert.doesNotMatch(p.embeds[0].description, /@everyone/);
assert.deepEqual(p.allowed_mentions, { parse: [] });

// The real file: enough facts, each with a heading and text, all short enough.
const real = parseFacts(await readFile(new URL('../funfacts/facts.md', import.meta.url), 'utf8'));
assert.ok(real.length >= 30, `only ${real.length} facts`);
for (const f of real) {
  assert.match(f.heading, /\*\*.+\*\*/, f.heading);
  assert.ok(f.text.length > 20 && f.text.length < 600, f.heading);
}
assert.equal(new Set(real.map((f) => f.heading)).size, real.length, 'duplicate headings');
console.log(`Fun fact tests passed (${real.length} facts).`);
