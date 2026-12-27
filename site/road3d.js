// Works out a road surface for the Detailed map from where the cars drove.
// Cars sit on the road, so the road runs under their paths: the winner's
// line is the centre, and the road is made wide enough to cover everyone
// who drove near it. Where someone took a different route, that route gets
// a road of its own. Where cars were in the air (falling with constant
// downward acceleration, i.e. gravity) there's no road under them.
// Pure maths, no three.js, so it can be tested on its own.
//
//   buildRoad(runs, marks) -> { strips: [[{ x, y, z, nx, nz, lo, hi }, ...]], gates: [...] }
//   A strip point's road goes from (x, z) + n * lo to (x, z) + n * hi, at height y.

const HALF = 6;      // minimum half-width of the road, metres
const MARGIN = 2.5;  // road beyond the outermost car
const SAME_ROAD = 22; // further from the winner's line than this = another route
const SURFACE = 0.9; // car position is this far above the road

function points(r) {
  const p = [];
  for (let i = 0; i < r.xyz.length; i += 3) p.push({ x: r.xyz[i], y: r.xyz[i + 1], z: r.xyz[i + 2] });
  // In the air: vertical acceleration like gravity (the car's gravity varies
  // by car type) for at least 0.3 s. Measured over ±0.1 s, positions are 10 cm rounded.
  const dt = (r.step / 1000) * 2;
  const acc = p.map((_, i) => (i < 2 || i >= p.length - 2 ? 0 : (p[i + 2].y - 2 * p[i].y + p[i - 2].y) / (dt * dt)));
  const smooth = acc.map((_, i) => { const w = acc.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b); return w[w.length >> 1]; });
  const air = smooth.map((a) => a < -12 && a > -60);
  for (let i = 0; i < p.length;) {
    let j = i; while (j < p.length && air[j] === air[i]) j++;
    for (let k = i; k < j; k++) p[k].air = air[i] && j - i >= 6;
    i = j;
  }
  return p;
}

export function buildRoad(runs, marks = []) {
  if (!runs.length) return { strips: [], gates: [] };
  const all = runs.map(points);
  const ref = all[0].filter((_, i) => i % 2 === 0); // every 0.1 s is plenty
  // Direction of travel and its sideways normal at each point of the winner's line.
  ref.forEach((p, i) => {
    const a = ref[Math.max(0, i - 2)]; const b = ref[Math.min(ref.length - 1, i + 2)];
    let tx = b.x - a.x; let tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    Object.assign(p, { nx: -tz, nz: tx, offs: [] });
  });
  // Spatial index of the winner's ground points, 16 m cells.
  const grid = new Map(); const key = (x, z) => `${Math.floor(x / 16)},${Math.floor(z / 16)}`;
  ref.forEach((p, i) => { if (p.air) return; const k = key(p.x, p.z); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
  const nearest = (q) => {
    let best = -1; let bd = SAME_ROAD * SAME_ROAD;
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      for (const i of grid.get(key(q.x + dx * 16, q.z + dz * 16)) ?? []) {
        const p = ref[i]; if (Math.abs(p.y - q.y) > 5) continue;
        const d = (p.x - q.x) ** 2 + (p.z - q.z) ** 2; if (d < bd) { bd = d; best = i; }
      }
    }
    return best;
  };
  // Everyone else's ground points: widen the main road, or start a road of their own.
  const own = [];
  for (const run of all.slice(1)) {
    let cur = [];
    for (const q of run) {
      const i = q.air ? -1 : nearest(q);
      if (i >= 0) ref[i].offs.push((q.x - ref[i].x) * ref[i].nx + (q.z - ref[i].z) * ref[i].nz);
      if (!q.air && i < 0) cur.push(q); else { if (cur.length >= 8) own.push(cur); cur = []; }
    }
    if (cur.length >= 8) own.push(cur);
  }
  const lo = ref.map((p) => Math.min(-HALF, ...p.offs.map((o) => o - MARGIN)));
  const hi = ref.map((p) => Math.max(HALF, ...p.offs.map((o) => o + MARGIN)));
  // Smooth the edges: widest nearby, then averaged, so the road doesn't wobble.
  const ease = (arr, f) => {
    const w = arr.map((_, i) => f(...arr.slice(Math.max(0, i - 5), i + 6)));
    return w.map((_, i) => { const s = w.slice(Math.max(0, i - 3), i + 4); return s.reduce((a, b) => a + b, 0) / s.length; });
  };
  const LO = ease(lo, Math.min); const HI = ease(hi, Math.max);

  const strips = [];
  let cur = [];
  ref.forEach((p, i) => {
    if (p.air) { if (cur.length > 1) strips.push(cur); cur = []; return; }
    cur.push({ x: p.x, y: p.y - SURFACE, z: p.z, nx: p.nx, nz: p.nz, lo: LO[i], hi: HI[i] });
  });
  if (cur.length > 1) strips.push(cur);
  for (const seg of own) {
    const s = seg.filter((_, i) => i % 2 === 0);
    strips.push(s.map((p, i) => {
      const a = s[Math.max(0, i - 2)]; const b = s[Math.min(s.length - 1, i + 2)];
      let tx = b.x - a.x; let tz = b.z - a.z; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
      return { x: p.x, y: p.y - SURFACE, z: p.z, nx: -tz, nz: tx, lo: -HALF, hi: HALF };
    }));
  }

  // Merge overlapping roads: mark everywhere covered by road on a 1 m grid
  // (per 6 m height band), then only draw an edge where just outside it
  // there's no road. Where a separate route runs into the main road, the
  // white lines stop and the two surfaces read as one.
  const cover = new Set(); const ck = (x, z, y) => `${Math.round(x)},${Math.round(z)},${Math.round(y / 6)}`;
  for (const strip of strips) {
    for (let i = 1; i < strip.length; i++) {
      const a = strip[i - 1]; const b = strip[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z)));
      for (let k = 0; k <= steps; k++) {
        const f = k / steps; const x = a.x + (b.x - a.x) * f; const z = a.z + (b.z - a.z) * f; const y = a.y + (b.y - a.y) * f;
        const nx = a.nx + (b.nx - a.nx) * f; const nz = a.nz + (b.nz - a.nz) * f;
        const lo = a.lo + (b.lo - a.lo) * f; const hi = a.hi + (b.hi - a.hi) * f;
        for (let o = lo; o <= hi; o += 0.8) cover.add(ck(x + nx * o, z + nz * o, y));
      }
    }
  }
  const covered = (x, z, y) => [-1, 0, 1].some((d) => cover.has(ck(x, z, y + d * 6)));
  for (const strip of strips) {
    for (const p of strip) {
      p.edgeLo = !covered(p.x + p.nx * (p.lo - 1.6), p.z + p.nz * (p.lo - 1.6), p.y);
      p.edgeHi = !covered(p.x + p.nx * (p.hi + 1.6), p.z + p.nz * (p.hi + 1.6), p.y);
    }
  }

  // Gates: checkpoints, start and finish placed across the road where it's nearest.
  const gates = [];
  for (const [tag, x, z] of marks) {
    let best = -1; let bd = 40 * 40;
    ref.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = i; } });
    if (best < 0 || gates.some((g) => g.tag === tag && Math.abs(g.i - best) < 8)) continue;
    const p = ref[best];
    gates.push({ tag, i: best, x: p.x, y: p.y - SURFACE, z: p.z, nx: p.nx, nz: p.nz, lo: LO[best], hi: HI[best] });
  }
  return { strips, gates };
}
