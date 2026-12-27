// Small summary of every replay for the site: the course's outline, the
// club's best and the world record on each map. The replay files are too big
// to load just for that.
//
//   node scripts/replay-cards.mjs _site/data/replays     (writes cards.json there)
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const POINTS = 72;

// The run as an SVG path in a 100 x 60 box, turned a quarter if it's taller than wide.
export function outline(xyz) {
  const n = xyz.length / 3;
  let pts = Array.from({ length: n }, (_, i) => [xyz[i * 3], xyz[i * 3 + 2]]);
  const span = (k) => { let lo = Infinity; let hi = -Infinity; for (const p of pts) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return [lo, hi - lo]; };
  if (span(1)[1] > span(0)[1] * 1.15) pts = pts.map(([x, z]) => [-z, x]);
  const [x0, w] = span(0); const [y0, ht] = span(1);
  const k = Math.min(92 / (w || 1), 52 / (ht || 1));
  const ox = (100 - w * k) / 2; const oy = (60 - ht * k) / 2;
  const out = [];
  for (let i = 0; i < POINTS; i++) {
    const p = pts[Math.round((i / (POINTS - 1)) * (n - 1))];
    const s = `${(ox + (p[0] - x0) * k).toFixed(1)} ${(oy + (p[1] - y0) * k).toFixed(1)}`;
    if (out.at(-1) !== s) out.push(s);
  }
  return `M${out.join('L')}`;
}

export function card(data) {
  const best = data.runs[0];
  return {
    line: outline(best.xyz), n: data.runs.length,
    best: { accountId: best.accountId, time: best.time },
    ...(data.wr ? { wr: { accountId: data.wr.accountId, name: data.wr.name, time: data.wr.time } } : {}),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2] ?? '_site/data/replays';
  const index = JSON.parse(await readFile(join(dir, 'index.json'), 'utf8').catch(() => '{"weeks":[]}'));
  const cards = {};
  for (const m of (index.weeks ?? []).flatMap((w) => w.maps)) {
    try { cards[m.mapUid] = card(JSON.parse(await readFile(join(dir, `${m.mapUid}.json`), 'utf8'))); } catch (e) { console.warn(`::warning::no card for ${m.mapUid}: ${e.message}`); }
  }
  await writeFile(join(dir, 'cards.json'), JSON.stringify(cards));
  console.log(`Replay cards: ${Object.keys(cards).length}`);
}
