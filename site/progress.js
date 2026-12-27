// How far along the course each run is, so gaps and race order are right even
// where the track crosses itself, runs over itself or someone respawns.
//
// Each run is lined up with a reference run as a whole (dynamic time warping
// on every 4th position, in 3D), rather than sample by sample, so one wrong
// match can't stick. `prog[i]` is the distance in metres along the reference
// at sample i, and never goes backwards.

const EVERY = 4;
const FAR = 60; // metres: past this a run is on a different route

const points = (xyz) => { const n = xyz.length / 3; return Array.from({ length: n }, (_, i) => [xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]]); };
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export function reference(xyz) {
  const pts = points(xyz);
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1] + dist(pts[i], pts[i - 1]));
  return { pts, along, length: along.at(-1) };
}

export function align(ref, xyz) {
  const pts = points(xyz);
  const thin = (list) => { const o = list.filter((_, i) => i % EVERY === 0); return o; };
  const A = thin(pts); const B = thin(ref.pts);
  const n = A.length; const m = B.length;
  let prev = new Float64Array(m); let row = new Float64Array(m);
  const dir = new Uint8Array(n * m); // 0 both move on, 1 only the run, 2 only the reference
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < m; k++) {
      let best = i || k ? Infinity : 0; let d = 0;
      if (i && k && prev[k - 1] < best) best = prev[k - 1];
      if (i && prev[k] < best) { best = prev[k]; d = 1; }
      if (k && row[k - 1] < best) { best = row[k - 1]; d = 2; }
      row[k] = best + Math.min(FAR, dist(A[i], B[k])); dir[i * m + k] = d;
    }
    [prev, row] = [row, prev];
  }
  const match = new Array(n).fill(Infinity);
  for (let i = n - 1, k = m - 1; ;) {
    match[i] = Math.min(match[i], k);
    if (!i && !k) break;
    const d = dir[i * m + k];
    if (d !== 2) i--;
    if (d !== 1) k--;
  }
  const prog = []; const off = [];
  for (let q = 0; q < pts.length; q++) {
    const f = q / EVERY; const a = Math.min(Math.floor(f), n - 1); const b = Math.min(a + 1, n - 1);
    const at = Math.min(ref.pts.length - 1, (match[a] + (match[b] - match[a]) * (f - a)) * EVERY);
    // The match is only good to a few samples: slide to the nearest point of
    // the reference line around it, between samples too.
    const mid = Math.round(at); let near = Infinity; let v = ref.along[mid];
    for (let j = Math.max(0, mid - 2 * EVERY); j < Math.min(ref.pts.length - 1, mid + 2 * EVERY); j++) {
      const s = ref.pts[j]; const e = ref.pts[j + 1]; const p = pts[q];
      const l2 = (e[0] - s[0]) ** 2 + (e[1] - s[1]) ** 2 + (e[2] - s[2]) ** 2;
      const u = l2 ? Math.max(0, Math.min(1, ((p[0] - s[0]) * (e[0] - s[0]) + (p[1] - s[1]) * (e[1] - s[1]) + (p[2] - s[2]) * (e[2] - s[2])) / l2)) : 0;
      const d = Math.hypot(p[0] - s[0] - (e[0] - s[0]) * u, p[1] - s[1] - (e[1] - s[1]) * u, p[2] - s[2] - (e[2] - s[2]) * u);
      if (d < near) { near = d; v = ref.along[j] + (ref.along[j + 1] - ref.along[j]) * u; }
    }
    prog.push(Math.max(v, prog.at(-1) ?? 0));
    off.push(near > FAR);
  }
  return { prog, off };
}

// When a run (with prog, step and time in ms) first got this far, in ms.
export function timeAt(r, d) {
  const p = r.prog; let lo = 0; let hi = p.length - 1;
  if (d >= p[hi]) return r.time;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (p[mid] < d) lo = mid + 1; else hi = mid; }
  if (!lo) return 0;
  const span = p[lo] - p[lo - 1];
  return Math.min(r.time, (lo - 1 + (span ? (d - p[lo - 1]) / span : 1)) * r.step);
}

// Where the checkpoints are along the reference, in metres: the closest pass
// to each checkpoint mark. Marks passed at nearly the same moment (a wide or
// doubled checkpoint) count once.
export function checkpoints(ref, marks) {
  const found = [];
  for (const [tag, x, z] of marks ?? []) {
    if (!/checkpoint/i.test(tag)) continue;
    let best = 24; let at = null;
    ref.pts.forEach((p, i) => { const d = Math.hypot(p[0] - x, p[2] - z); if (d < best) { best = d; at = ref.along[i]; } });
    if (at != null) found.push(at);
  }
  found.sort((a, b) => a - b);
  return found.filter((d, i) => d > 20 && d < ref.length - 20 && (!i || d - found[i - 1] > 25));
}

// Split a course into at most `max` sectors at its checkpoints (or evenly).
// Returns the distance at the end of each sector.
export function sectors(ref, marks, max = 6) {
  let cps = checkpoints(ref, marks);
  if (!cps.length) cps = [0.25, 0.5, 0.75].map((f) => f * ref.length);
  while (cps.length > max - 1) { // drop the checkpoint that leaves the shortest sector
    let worst = 0; let len = Infinity;
    cps.forEach((d, i) => { const l = (cps[i + 1] ?? ref.length) - (cps[i - 1] ?? 0); if (l < len) { len = l; worst = i; } });
    cps.splice(worst, 1);
  }
  return [...cps, ref.length];
}

// Each run's time in each sector (ms), and each sector's fastest.
export function sectorTimes(runs, ends) {
  const rows = runs.map((r) => {
    let last = 0;
    return ends.map((d, i) => { const t = i === ends.length - 1 ? r.time : timeAt(r, d); const s = t - last; last = t; return s; });
  });
  return { rows, best: ends.map((_, i) => Math.min(...rows.map((row) => row[i]))) };
}
