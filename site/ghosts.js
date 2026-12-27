// Replay viewer: everyone's best run on one map, racing at the same time.
// Two map styles: flat (drawn here) and 3D (map3d.js, loaded when picked).
//
// Data (scripts/replays.mjs): runs with x/y/z positions every `step` ms, read
// from the players' ghosts; an optional author run and world record run
// (`wr`); and an optional map layer (blocks, items and checkpoints).
// Without a layer, the driven lines themselves are drawn as the road.
//
//   const v = ghostViewer(data, { nameOf, colorOf, start, onShare })
//   v.element; v.time(); v.seek(ms)
//
// Order and gaps come from progress.js: how far along the course each run is.
import { h as el, svg } from './dom.js';
import { reference, align, timeAt, sectors, sectorTimes } from './progress.js';
import { fmtTime } from './logic.js';

const AUTHOR_COLOR = '#b8c2d0';
const WR_COLOR = '#ffffff';
const SPEEDS = [0.25, 0.5, 1, 2, 4];

// Map layer colours (dark theme): [fill, outline].
const CELL = {
  drive: ['#26344a', '#33465f'],
  gate: ['#26344a', '#33465f'],
  water: ['#0f3550', '#14476b'],
  wall: ['#3a4150', '#4a5366'],
  deco: ['#161d29', null],
};
const ITEM = { drive: '#2c3c55', edge: '#56627a', plant: '#183a24' };

const signed = (ms, digits = 2) => `${ms < 0 ? '−' : '+'}${(Math.abs(ms) / 1000).toFixed(digits)}`;
const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* private mode */ } return null; };

export function ghostViewer(data, { nameOf = (id) => id.slice(0, 8), colorOf = () => '#27c4ff', start = 0, onShare = null } = {}) {
  // ---- runs: club members by time, then the world record and the author --------
  const toPts = (xyz) => { const p = []; for (let k = 0; k < xyz.length; k += 3) p.push([xyz[k], xyz[k + 2]]); return p; };
  const runs = data.runs.map((r) => ({ ...r, pts: toPts(r.xyz), color: colorOf(r.accountId), name: nameOf(r.accountId), shown: true }));
  // A club member may hold the world record: then their own run is marked.
  const wrMember = data.wr ? runs.find((r) => r.accountId === data.wr.accountId) : null;
  if (wrMember) wrMember.name += ' (WR)';
  const wr = data.wr && !wrMember ? { ...data.wr, pts: toPts(data.wr.xyz), color: WR_COLOR, name: `WR ${data.wr.name}`, isWr: true, extra: 'World record', shown: true } : null;
  const author = data.author ? { ...data.author, pts: toPts(data.author.xyz), color: AUTHOR_COLOR, name: 'Author', isAuthor: true, extra: 'Map author', shown: false } : null;
  const everyone = [...runs, wr, author].filter(Boolean);
  const isShown = (r) => r.shown;

  // Rotate everything a quarter turn if the course is taller than wide.
  const span = (list, k) => { let lo = Infinity; let hi = -Infinity; for (const p of list) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); } return [lo, hi]; };
  const all0 = runs.flatMap((r) => r.pts);
  const [z0, z1] = span(all0, 1); const [x0, x1] = span(all0, 0);
  const rotate = z1 - z0 > (x1 - x0) * 1.15;
  const R = rotate ? ([x, z]) => [-z, x] : (p) => p;
  for (const r of everyone) r.pts = r.pts.map(R);
  const pts = runs.flatMap((r) => r.pts);
  const [minU, maxU] = span(pts, 0); const [minV, maxV] = span(pts, 1);

  // ---- map layer as polygons in the same (rotated) space ----------------------
  const layer = data.layer ?? { cells: [], items: [], marks: [] };
  const hasLayer = layer.cells.length + layer.items.length > 0;
  const ys = layer.cells.map((c) => c[3]);
  const yMin = Math.min(...ys, 0); const yMax = Math.max(...ys, 1);
  const shadeOf = (y) => 0.75 + 0.45 * ((y - yMin) / (yMax - yMin || 1)); // higher floors lighter
  const square = (cx, cz, size, yaw) => {
    const c = Math.cos(yaw); const s = Math.sin(yaw); const h = size / 2;
    return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([a, b]) => R([cx + a * c + b * s, cz - a * s + b * c]));
  };
  const cells = layer.cells.map(([kind, x, z, y, rot, free]) => {
    // (x, z) is the block's corner; grid blocks fill a 32 m cell, free blocks turn by a yaw.
    const c = free ? Math.cos(rot) : 1; const s = free ? Math.sin(rot) : 0;
    const poly = [[0, 0], [32, 0], [32, 32], [0, 32]].map(([a, b]) => R([x + a * c + b * s, z - a * s + b * c]));
    return { kind, poly, k: shadeOf(y), y };
  }).sort((a, b) => a.y - b.y); // low first, so upper floors draw on top
  const items = layer.items.map(([kind, x, z, , yaw, size]) => ({ kind, poly: square(x, z, size, yaw), c: R([x, z]), size }));
  const marks = layer.marks.map(([tag, x, z]) => ({ tag, p: R([x, z]) }));

  // ---- progress along the course ------------------------------------------------
  const ref = reference((data.wr ?? data.runs[0]).xyz);
  for (const r of everyone) Object.assign(r, align(ref, r.xyz));
  const ends = sectors(ref, layer.marks);

  // ---- elements ----------------------------------------------------------------
  const lastTime = () => Math.max(...everyone.filter(isShown).map((r) => r.time));
  let end = lastTime();
  const canvas = el('canvas', { class: 'ghost-canvas', role: 'img', tabindex: 0, 'aria-label': `Map seen from above with ${runs.length} players' best runs` });
  const icon = (d) => svg('svg', { viewBox: '0 0 24 24', width: 20, height: 20, fill: 'currentColor', 'aria-hidden': 'true' }, svg('path', { d }));
  const PLAY = 'M7 4.5v15l13-7.5z'; const PAUSE = 'M6 4.5h4.5v15H6zM13.5 4.5H18v15h-4.5z';
  const playBtn = el('button', { class: 'ghost-play', type: 'button' });
  const iconBtn = (label, title, onclick, cls = 'ghost-icon') => el('button', { class: cls, type: 'button', title, 'aria-label': title, onclick }, label);
  const slider = el('input', { type: 'range', min: 0, max: end, step: 1, value: 0, 'aria-label': 'Race time' });
  const ticks = el('div', { class: 'ghost-ticks', 'aria-hidden': 'true' });
  const clock = el('span', { class: 'ghost-clock' }, '0.000');
  const speed = el('select', { 'aria-label': 'Playback speed' }, SPEEDS.map((s) => el('option', { value: s, selected: s === 1 }, `${s}×`)));
  const follow = el('select', { 'aria-label': 'Camera' },
    el('option', { value: '' }, 'Free camera'),
    el('option', { value: 'leader' }, 'Follow the leader'),
    everyone.map((r, i) => el('option', { value: String(i) }, `Follow ${r.name}`)));
  const versus = el('select', { 'aria-label': 'Compare with' },
    el('option', { value: 'leader' }, 'Gaps to the leader'),
    everyone.map((r, i) => el('option', { value: String(i) }, `Gaps to ${r.name}`)));
  const facingBox = el('input', { type: 'checkbox' });
  const facingLabel = el('label', { class: 'ghost-check', title: 'The map turns so the followed car always drives up the screen' }, facingBox, ' Turn with the car');
  const styleBtns = [['simple', 'Flat map'], ['detailed', '3D map']].map(([v, label]) => el('button', { type: 'button', 'data-v': v, onclick: () => setMode(v) }, label));
  const note = el('p', { class: 'ghost-key', role: 'status' });
  const zoomBar = el('div', { class: 'ghost-zoombar' },
    iconBtn('+', 'Zoom in', () => zoomBy(1.5)), iconBtn('−', 'Zoom out', () => zoomBy(1 / 1.5)),
    iconBtn('⟲', 'Reset view', () => { view = { zoom: 1, cu: null, cv: null }; setFollow(''); m3d?.reset(); wake(); }));

  // Live standings: one row per run, reordered as they race.
  const rows = new Map(everyone.map((r, i) => {
    const eye = el('button', { type: 'button', class: 'ghost-eye', 'aria-pressed': String(r.shown), 'aria-label': `Show ${r.name}`, title: 'Show or hide this run', onclick: () => show(r, !r.shown) }, el('span', { style: `--c:${r.color}` }));
    const pos = el('b', { class: 'ghost-pos' }); const gap = el('span', { class: 'ghost-gap' }); const kmh = el('span', { class: 'ghost-kmh' });
    const row = el('li', { class: r.extra ? 'extra' : null }, pos, eye,
      el('button', { type: 'button', class: 'ghost-name', title: `Follow ${r.name}`, onclick: () => { show(r, true); setFollow(followId === String(i) ? '' : String(i)); } }, r.name),
      gap, kmh, el('span', { class: 'ghost-total' }, fmtTime(r.time)));
    return [r, { row, eye, pos, gap, kmh, last: '' }];
  }));
  const board = el('ol', { class: 'ghost-board' }, [...rows.values()].map((x) => x.row));

  function show(r, on) {
    if (!on && !r.extra && runs.filter(isShown).length === 1 && r.shown) return; // keep at least one player
    r.shown = on; rows.get(r).eye.setAttribute('aria-pressed', String(on)); rows.get(r).row.classList.toggle('off', !on);
    if (!on && followId === String(everyone.indexOf(r))) setFollow('leader');
    end = lastTime(); slider.max = end; if (t > end) t = end;
    placeTicks(); drawChart(); wake();
  }

  let t = Math.max(0, Math.min(start, end)); let playing = false; let last = 0;
  let awakeUntil = Infinity; // paused and nothing changing: stop redrawing
  function wake(ms = 700) { awakeUntil = Math.max(awakeUntil === Infinity ? 0 : awakeUntil, performance.now() + ms); }
  function setPlaying(on) {
    if (on && t >= end) t = 0;
    playing = on;
    const label = on ? 'Pause' : t >= end ? 'Replay' : 'Play';
    playBtn.replaceChildren(icon(on ? PAUSE : PLAY), label);
    wake();
  }
  function seek(ms, keepPlaying = false) { t = Math.max(0, Math.min(end, ms)); if (!keepPlaying) setPlaying(false); wake(); }

  // View: zoom over the fitted size, and the world point at the centre (null = middle).
  let view = { zoom: 1, cu: null, cv: null };
  let followId = '';
  function setFollow(v) {
    followId = v; follow.value = v;
    if (v) { const r = everyone[Number(v)]; if (v !== 'leader' && !r.shown) show(r, true); }
    if (v && view.zoom < 2.5) view.zoom = 3;
    if (!v) facingBox.checked = false; // needs a car to turn with
    for (const [r, x] of rows) x.row.classList.toggle('followed', v === String(everyone.indexOf(r)));
    wake();
  }
  follow.addEventListener('change', () => setFollow(follow.value));
  versus.addEventListener('change', () => { drawChart(); wake(); });
  facingBox.addEventListener('change', () => { if (facingBox.checked && !followId) setFollow('leader'); wake(); });
  let turn = 0; // flat map: current rotation (radians), eased towards the car's heading
  let lastHeading = null;

  // 3D map: loaded on first use; the flat map stays up until it's ready.
  let m3d = null; let m3dLoading = null; let mode = 'simple';
  async function setMode(v) {
    mode = v; store('replayMapStyle', v);
    const mark = () => styleBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === mode)));
    mark();
    if (v === 'detailed' && !m3d) {
      note.textContent = 'Loading the 3D map…';
      m3dLoading ??= import('./map3d.js').then((x) => x.createMap3D(data, everyone));
      try {
        const made = await m3dLoading;
        if (gone) { made.dispose(); return; } // left the page while it loaded
        if (!m3d) for (const type of ['pointerdown', 'pointermove', 'wheel']) made.element.addEventListener(type, () => wake(), { passive: true });
        m3d = made; note.textContent = '';
      } catch (e) {
        console.warn('3D map not available:', e);
        m3dLoading = null; mode = 'simple'; mark();
        note.textContent = 'The 3D map couldn’t start on this device (it needs WebGL), so the flat map is shown.';
      }
    }
    const on3d = mode === 'detailed' && m3d;
    canvas.hidden = Boolean(on3d);
    if (on3d && !m3d.element.isConnected) canvas.after(m3d.element);
    if (m3d) m3d.element.hidden = !on3d;
    wake();
  }

  function posAt(r, time) {
    if (time >= r.time) return { p: r.pts.at(-1), done: true, i: r.pts.length - 1 };
    const f = time / r.step; const i = Math.min(Math.floor(f), r.pts.length - 2); const k = f - i;
    const a = r.pts[i]; const b = r.pts[i + 1] ?? a;
    return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], done: false, i };
  }

  // Where the car is (x, y, z in the game's own coordinates) and which way it points.
  function pos3At(r, time) {
    const n = r.xyz.length / 3; const f = Math.min(time, r.time) / r.step;
    const i = Math.min(Math.floor(f), n - 2); const k = Math.min(1, f - i); const a = i * 3; const b = a + 3;
    return [0, 1, 2].map((c) => r.xyz[a + c] + (r.xyz[b + c] - r.xyz[a + c]) * k);
  }
  // Heading: the direction of travel over the next ~0.3 s, as an angle in the
  // ground plane: world = atan2(dx, dz); flat map = angle in its own (u, v) space.
  function headingAt(r, time) {
    const a = pos3At(r, Math.min(time, r.time - 300)); const b = pos3At(r, Math.min(time + 300, r.time));
    const dx = b[0] - a[0]; const dz = b[2] - a[2];
    if (Math.hypot(dx, dz) < 0.5) return null; // standing still: keep the last one
    const [du, dv] = rotate ? [-dz, dx] : [dx, dz];
    return { world: Math.atan2(dx, dz), flat: Math.atan2(dv, du) };
  }

  // km/h over the last 0.2 s; null across a respawn jump.
  function speedAt(r, time) {
    if (time >= r.time) return null;
    const a = pos3At(r, Math.max(0, time - 100)); const b = pos3At(r, Math.min(r.time, time + 100));
    const v = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / 0.2 * 3.6;
    return v > 1100 ? null : Math.round(v);
  }

  // Race order at time t: finished runs by finish time, then by distance covered.
  function order(time, list) {
    return list.map((r) => {
      const { done, i } = posAt(r, time);
      const next = Math.min(i + 1, r.prog.length - 1); const k = time / r.step - i;
      return { r, done, i, dist: done ? Infinity : r.prog[i] + (r.prog[next] - r.prog[i]) * Math.max(0, Math.min(1, k)) };
    }).sort((a, b) => (a.done && b.done ? a.r.time - b.r.time : b.dist - a.dist || a.r.time - b.r.time));
  }
  // Seconds between two runs at time t: how long ago one was where the other is now.
  function gapBetween(x, base) {
    if (x.r === base.r) return 0;
    if (x.done && base.done) return x.r.time - base.r.time;
    if (x.dist <= base.dist) return Math.max(0, t - timeAt(base.r, x.dist));
    return -Math.max(0, t - timeAt(x.r, base.dist));
  }

  let geom = null; // the transform used for the last frame, for pointer maths
  function draw() {
    const visible = everyone.filter(isShown);
    const ranked = order(t, visible);
    updatePanels(ranked);
    const target = followId ? (followId === 'leader' ? ranked.find((x) => !x.done)?.r ?? ranked[0].r : everyone[Number(followId)]) : null;
    const heading = target ? headingAt(target, t) ?? lastHeading : null;
    lastHeading = heading;
    if (mode === 'detailed' && m3d) {
      m3d.render({
        cars: everyone.map((r) => ({ xyz: pos3At(r, t), heading: headingAt(r, Math.min(t, r.time - 1))?.world ?? null, visible: isShown(r), done: t >= r.time, name: r.name, color: r.color })),
        target: target ? { xyz: pos3At(target, t), heading: heading?.world ?? null } : null,
        facing: facingBox.checked,
      });
      return;
    }
    const dpr = window.devicePixelRatio || 1; const W = canvas.clientWidth; const H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#0b0f17'; g.fillRect(0, 0, W, H);

    if (target) {
      const { p } = posAt(target, t);
      // Glide rather than jump when the leader changes.
      const cu0 = view.cu ?? (minU + maxU) / 2; const cv0 = view.cv ?? (minV + maxV) / 2;
      const far = Math.hypot(p[0] - cu0, p[1] - cv0) > 400;
      view.cu = far ? p[0] : cu0 + (p[0] - cu0) * 0.25; view.cv = far ? p[1] : cv0 + (p[1] - cv0) * 0.25;
    }
    const padX = Math.min(70, W * 0.1); const padY = 34;
    const k0 = Math.min((W - 2 * padX) / (maxU - minU || 1), (H - 2 * padY) / (maxV - minV || 1));
    const k = k0 * view.zoom;
    const cu = view.cu ?? (minU + maxU) / 2; const cv = view.cv ?? (minV + maxV) / 2;
    // Facing forward: turn the map so the car's direction of travel points up the screen.
    const want = facingBox.checked && target && heading ? -Math.PI / 2 - heading.flat : 0;
    if (!target || !facingBox.checked) turn = 0;
    else turn += Math.atan2(Math.sin(want - turn), Math.cos(want - turn)) * 0.12;
    const ca = Math.cos(turn); const sa = Math.sin(turn);
    geom = { W, H, k, cu, cv };
    const X = (p) => W / 2 + ((p[0] - cu) * ca - (p[1] - cv) * sa) * k;
    const Y = (p) => H / 2 + ((p[0] - cu) * sa + (p[1] - cv) * ca) * k;
    const poly = (ps) => { g.beginPath(); ps.forEach((p, i) => (i ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p)))); g.closePath(); };
    const line = (r) => { g.beginPath(); r.pts.forEach((p, i) => (i ? g.lineTo(X(p), Y(p)) : g.moveTo(X(p), Y(p)))); };
    g.lineJoin = 'round'; g.lineCap = 'round';

    // Map sketch: scenery, then driveable surfaces (lower floors first), edges, plants.
    if (hasLayer) {
      for (const c of cells) {
        const [fill, edge] = CELL[c.kind] ?? CELL.deco;
        poly(c.poly); g.globalAlpha = Math.min(1, 0.85 * c.k); g.fillStyle = fill; g.fill();
        if (edge && k * 32 > 10) { g.globalAlpha = 1; g.strokeStyle = edge; g.lineWidth = 1; g.stroke(); }
      }
      g.globalAlpha = 1;
      for (const it of items) {
        if (it.kind === 'plant') {
          g.beginPath(); g.arc(X(it.c), Y(it.c), Math.max(1.5, (it.size / 2) * k), 0, Math.PI * 2);
          g.fillStyle = ITEM.plant; g.fill();
        } else { poly(it.poly); g.fillStyle = ITEM[it.kind]; g.fill(); }
      }
    }
    // The driven lines: a soft road underneath (the whole road if there's no map), then each colour.
    for (const r of runs) { line(r); g.strokeStyle = hasLayer ? 'rgba(80,110,150,0.25)' : '#1b2636'; g.lineWidth = Math.max(hasLayer ? 6 : 14, 7 * k); g.stroke(); }
    for (const r of visible) {
      line(r); g.strokeStyle = `${r.color}99`; g.lineWidth = 2;
      if (r.isAuthor) g.setLineDash([6, 5]);
      else if (r.isWr) g.setLineDash([2, 4]);
      g.stroke(); g.setLineDash([]);
    }

    // Checkpoints, start and finish from the map; or START/FINISH labels without one.
    const m = Math.max(5, 3 * k);
    for (const mk of marks) {
      const x = X(mk.p); const y = Y(mk.p);
      if (mk.tag === 'Spawn') {
        g.beginPath(); g.arc(x, y, m, 0, Math.PI * 2); g.fillStyle = '#2fe07f'; g.fill();
      } else if (mk.tag === 'Goal') {
        const s = m * 1.6; const q = s / 2;
        for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) { g.fillStyle = (a + b) % 2 ? '#0b0f17' : '#ffffff'; g.fillRect(x - s / 2 + a * q, y - s / 2 + b * q, q, q); }
      } else {
        g.beginPath(); g.moveTo(x, y - m); g.lineTo(x + m, y); g.lineTo(x, y + m); g.lineTo(x - m, y); g.closePath();
        g.fillStyle = '#f5c542'; g.fill(); g.strokeStyle = '#0b0f17'; g.lineWidth = 1.5; g.stroke();
      }
    }
    if (!marks.length) {
      const s = runs[0].pts[0]; const f = runs[0].pts.at(-1);
      g.font = '700 11px system-ui, sans-serif'; g.fillStyle = '#93a3b8'; g.textAlign = 'center';
      for (const [p, label] of [[s, 'START'], [f, 'FINISH']]) g.fillText(label, X(p), Y(p) + 24);
      g.textAlign = 'left';
    }

    // Dots, slowest first so the fastest is drawn on top.
    const dots = [...visible].reverse().map((r) => { const { p, done } = posAt(r, t); return { r, x: X(p), y: Y(p), done }; });
    for (const d of dots) {
      g.beginPath(); g.arc(d.x, d.y, 7, 0, Math.PI * 2);
      g.fillStyle = d.r.color; g.fill();
      g.lineWidth = 2; g.strokeStyle = d.done ? '#ffffff' : '#0b0f17'; g.stroke();
    }
    // Name tags: stacked so bunched-up dots don't overlap, on the side with room.
    g.font = '600 12px system-ui, sans-serif';
    const tags = dots.map((d) => ({ ...d, ty: d.y - 10 })).sort((a, b) => a.ty - b.ty);
    for (let i = 1; i < tags.length; i++) {
      const prev = tags[i - 1];
      if (Math.abs(tags[i].x - prev.x) < 90 && tags[i].ty - prev.ty < 15) tags[i].ty = prev.ty + 15;
    }
    for (const d of tags) {
      const w = g.measureText(d.r.name).width;
      const left = d.x + 12 + w > W - 4;
      const tx = left ? d.x - 12 - w : d.x + 12;
      g.fillStyle = 'rgba(11,15,23,0.75)'; g.fillRect(tx - 3, d.ty - 11, w + 6, 15);
      g.fillStyle = d.r.color; g.fillText(d.r.name, tx, d.ty);
    }
  }

  // Live standings, clock and slider.
  let shownOrder = '';
  function updatePanels(ranked) {
    const club = ranked.filter((x) => !x.r.extra);
    const baseId = versus.value;
    const base = baseId === 'leader' ? club[0] : order(t, [everyone[Number(baseId)]])[0];
    ranked.forEach((x) => {
      const u = rows.get(x.r);
      const d = gapBetween(x, base);
      const lost = !x.done && x.r.off[x.i];
      const gap = t <= 0 ? '' : x.r === base.r ? (x.done ? 'Finished' : baseId === 'leader' ? 'Leader' : '') : lost ? 'other route' : signed(d);
      const v = t > 0 ? speedAt(x.r, t) : null;
      const p = x.r.extra ? '' : String(club.indexOf(x) + 1);
      const sig = `${p}|${gap}|${v}`;
      if (u.last === sig) return; // only touch the page when something changed
      u.last = sig;
      u.pos.textContent = p; u.gap.textContent = gap; u.gap.className = `ghost-gap${gap[0] === '−' ? ' win' : gap[0] === '+' ? ' loss' : ''}`;
      u.kmh.textContent = x.done ? '🏁' : v == null ? '' : `${v} km/h`;
    });
    const hidden = everyone.filter((r) => !r.shown);
    for (const r of hidden) { const u = rows.get(r); if (u.last !== 'off') { u.last = 'off'; u.pos.textContent = ''; u.gap.textContent = ''; u.kmh.textContent = ''; } }
    const next = [...ranked.map((x) => x.r), ...hidden];
    const key = next.map((r) => everyone.indexOf(r)).join();
    // Don't move the rows under someone's keyboard focus.
    if (key !== shownOrder && !board.contains(document.activeElement)) { shownOrder = key; board.append(...next.map((r) => rows.get(r).row)); }
    clock.textContent = fmtTime(Math.min(t, end));
    slider.value = String(Math.round(Math.min(t, end)));
    slider.setAttribute('aria-valuetext', `${(t / 1000).toFixed(1)} seconds`);
    cursor?.();
  }

  // ---- where the time goes: gap over the course, and sector times -----------------
  const chartBox = el('div', { class: 'gap-chart' });
  const chartNote = el('p', { class: 'ghost-key gap-read' });
  let cursor = null;
  const chartBase = () => (versus.value === 'leader' ? runs[0] : everyone[Number(versus.value)]);
  function drawChart() {
    const base = chartBase(); const W = 1000; const H = 260; const N = 200; const L = 58; const RIGHT = 120; const T = 14; const B = 26;
    const list = everyone.filter((r) => r.shown && r !== base);
    const xs = Array.from({ length: N + 1 }, (_, i) => (i / N) * ref.length);
    const lines = list.map((r) => ({ r, g: xs.map((d) => (timeAt(r, d) - timeAt(base, d)) / 1000) }));
    const ends_ = lines.map((l) => l.g.at(-1));
    // The scale fits the final gaps, so one long detour doesn't flatten the rest.
    const sorted = lines.flatMap((l) => l.g).sort((a, b) => a - b);
    const pick = (f) => sorted[Math.round(f * (sorted.length - 1))] ?? 0;
    let lo = Math.min(0, pick(0.02), ...ends_); let hi = Math.max(0.05, pick(0.96), ...ends_);
    const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    const X = (d) => L + (d / ref.length) * (W - L - RIGHT); const Y = (v) => T + ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - T - B);
    const raw = (hi - lo) / 4; const mag = 10 ** Math.floor(Math.log10(raw)); const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw);
    const grid = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) grid.push(Math.abs(v) < 1e-9 ? 0 : v);
    // Names at the right end, nudged apart.
    const labels = lines.map((l) => ({ l, y: Y(l.g.at(-1)) })).sort((a, b) => a.y - b.y);
    labels.forEach((x, i) => { if (i) x.y = Math.max(x.y, labels[i - 1].y + 16); });
    const over = (labels.at(-1)?.y ?? 0) - (H - 6); if (over > 0) labels.forEach((x) => { x.y -= over; });
    const now = svg('line', { y1: T, y2: H - B, class: 'gap-now' });
    const plot = svg('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Time gap to ${base.name} along the course` },
      grid.map((v) => [svg('line', { x1: L, x2: W - RIGHT, y1: Y(v), y2: Y(v), class: v === 0 ? 'zero' : 'grid' }),
        (() => { const x = svg('text', { x: L - 8, y: Y(v) + 4, 'text-anchor': 'end' }); x.textContent = v === 0 ? '0' : signed(v * 1000, step < 0.1 ? 2 : 1); return x; })()]).flat(),
      ends.slice(0, -1).map((d) => svg('line', { x1: X(d), x2: X(d), y1: T, y2: H - B, class: 'cp' })),
      ends.map((d, i) => { const x = svg('text', { x: X((d + (ends[i - 1] ?? 0)) / 2), y: H - 8, 'text-anchor': 'middle' }); x.textContent = `S${i + 1}`; return x; }),
      lines.map(({ r, g }) => svg('polyline', { points: g.map((v, i) => `${X(xs[i]).toFixed(1)},${Y(v).toFixed(1)}`).join(' '), stroke: r.color, class: 'gap-line', 'stroke-dasharray': r.isAuthor ? '7 5' : r.isWr ? '2 4' : null })),
      labels.map(({ l, y }) => { const x = svg('text', { x: W - RIGHT + 8, y: y + 4, class: 'gap-name' }); x.style.fill = l.r.color; x.textContent = `${l.r.name.replace(/^WR .*/, 'WR').slice(0, 12)}`; return x; }),
      now);
    const at = (e) => { const b = plot.getBoundingClientRect(); return Math.max(0, Math.min(ref.length, (((e.clientX - b.left) / b.width) * W - L) / (W - L - RIGHT) * ref.length)); };
    let down = false;
    plot.addEventListener('pointerdown', (e) => { down = true; plot.setPointerCapture(e.pointerId); seek(timeAt(base, at(e))); });
    plot.addEventListener('pointerup', () => { down = false; }); plot.addEventListener('pointercancel', () => { down = false; });
    const idle = `Gap to ${base.name} along the course: a line going down is losing time. Click to jump there.`;
    plot.addEventListener('pointermove', (e) => {
      const d = at(e); if (down) seek(timeAt(base, d));
      chartNote.replaceChildren(`${Math.round((d / ref.length) * 100)}% in, at ${fmtTime(Math.round(timeAt(base, d)))}: `, ...list.map((r) => ({ r, v: timeAt(r, d) - timeAt(base, d) })).sort((a, b) => a.v - b.v).map(({ r, v }) => el('span', {}, el('i', { style: `background:${r.color}` }), `${r.name} ${signed(v)}`)));
    });
    plot.addEventListener('pointerleave', () => { chartNote.textContent = idle; });
    chartNote.textContent = idle;
    chartBox.replaceChildren(plot);
    cursor = () => { const { i, done } = posAt(base, t); const x = X(done ? ref.length : base.prog[i]); now.setAttribute('x1', x); now.setAttribute('x2', x); };
    cursor();
  }
  const { rows: secs, best } = sectorTimes(runs, ends);
  const wrSecs = wr ? sectorTimes([wr], ends).rows[0] : null;
  const ideal = Math.round(best.reduce((a, b) => a + b, 0)); const saved = runs[0].time - ideal;
  const secTime = (ms) => (Math.max(0, ms) / 1000).toFixed(2);
  const secCells = (row, isWr) => row.map((s, i) => el('td', { class: `num${!isWr && s === best[i] ? ' p1' : ''}` },
    el('span', { class: 'time' }, secTime(s)), el('span', { class: 'wr' }, s === best[i] ? 'best' : signed(s - best[i]))));
  const sectorTable = el('div', { class: 'scroll', role: 'region', tabindex: 0, 'aria-label': 'Sector times' }, el('table', { class: 'sectors' },
    el('thead', {}, el('tr', {}, el('th', { scope: 'col', class: 'map' }, 'Player'),
      ends.map((d, i) => el('th', { scope: 'col', class: 'num' }, el('button', { type: 'button', class: 'link', title: 'Jump to this sector', onclick: () => seek(timeAt(runs[0], ends[i - 1] ?? 0)) }, `S${i + 1}`))),
      el('th', { scope: 'col', class: 'num' }, 'Total'))),
    el('tbody', {}, runs.map((r, i) => el('tr', {}, el('th', { scope: 'row', class: 'map' }, el('i', { class: 'dot', style: `background:${r.color}` }), r.name), secCells(secs[i]), el('td', { class: 'num time' }, fmtTime(r.time)))),
      wr ? el('tr', { class: 'extra' }, el('th', { scope: 'row', class: 'map' }, el('i', { class: 'dot', style: `background:${WR_COLOR}` }), wr.name), secCells(wrSecs, true), el('td', { class: 'num time' }, fmtTime(wr.time))) : null)));

  function placeTicks() {
    const lead = runs[0];
    ticks.replaceChildren(...ends.slice(0, -1).map((d) => el('i', { style: `left:${(timeAt(lead, d) / end) * 100}%` })));
  }

  // ---- the loop: draws only while something is moving ------------------------------
  let gone = false;
  const sizes = new ResizeObserver(() => wake());
  function frame(now) {
    if (!main.isConnected) { // page changed: stop everything, free the GPU
      gone = true; m3d?.dispose(); sizes.disconnect(); document.removeEventListener('keydown', keys);
      return;
    }
    if (playing) {
      // Capped: a hidden browser tab stops this loop, and time shouldn't jump after.
      t += Math.min(now - last, 100) * Number(speed.value);
      if (t >= end) { t = end; setPlaying(false); }
    }
    last = now;
    if (playing || now < awakeUntil) draw();
    requestAnimationFrame(frame);
  }

  // ---- zoom and pan: wheel, drag, pinch, buttons, keys -------------------------
  function zoomBy(f, sx, sy) {
    wake();
    if (mode === 'detailed' && m3d) { m3d.zoomBy(f); return; }
    if (!geom) return;
    const { W, H, k, cu, cv } = geom;
    const nz = Math.max(0.6, Math.min(40, view.zoom * f));
    const nk = k * (nz / view.zoom);
    if (sx == null || followId) { sx = W / 2; sy = H / 2; }
    // Keep the world point under the cursor in place.
    const wu = cu + (sx - W / 2) / k; const wv = cv + (sy - H / 2) / k;
    view = { zoom: nz, cu: wu - (sx - W / 2) / nk, cv: wv - (sy - H / 2) / nk };
  }
  // The wheel scrolls the page until the map is clicked (or Ctrl is held).
  canvas.addEventListener('wheel', (e) => {
    if (document.activeElement !== canvas && !e.ctrlKey && !document.fullscreenElement) return;
    e.preventDefault();
    const b = canvas.getBoundingClientRect();
    zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - b.left, e.clientY - b.top);
  }, { passive: false });
  const pointers = new Map(); let pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.classList.add('dragging');
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId); if (!prev || !geom) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur); wake();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
      const r = canvas.getBoundingClientRect();
      if (pinch) zoomBy(d / pinch, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
      pinch = d;
    } else if (pointers.size === 1) {
      if (Math.hypot(cur.x - prev.x, cur.y - prev.y) === 0) return;
      if (followId) setFollow('');
      view.cu = geom.cu - (cur.x - prev.x) / geom.k; view.cv = geom.cv - (cur.y - prev.y) / geom.k;
      geom.cu = view.cu; geom.cv = view.cv;
    }
  });
  const up = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey || !main.isConnected) return;
    const at = document.activeElement;
    if (at && /^(INPUT|SELECT|TEXTAREA)$/.test(at.tagName) && at !== slider) return;
    if (at?.tagName === 'BUTTON' || at?.tagName === 'A') { if (e.key === ' ' || e.key === 'Enter') return; }
    const shift = e.shiftKey ? 5000 : 1000;
    const act = {
      ' ': () => setPlaying(!playing), k: () => setPlaying(!playing),
      ArrowLeft: () => seek(t - shift, true), ArrowRight: () => seek(t + shift, true),
      ',': () => seek(t - 50), '.': () => seek(t + 50), Home: () => seek(0), End: () => seek(end),
      f: () => full(), '+': () => zoomBy(1.5), '=': () => zoomBy(1.5), '-': () => zoomBy(1 / 1.5),
    }[e.key] ?? (/^[1-9]$/.test(e.key) && runs[e.key - 1] ? () => setFollow(String(e.key - 1)) : null);
    if (act) { e.preventDefault(); act(); }
  }
  document.addEventListener('keydown', keys);
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : main.requestFullscreen?.())?.catch?.(() => {});

  playBtn.addEventListener('click', () => setPlaying(!playing));
  slider.addEventListener('input', () => seek(Number(slider.value) >= end - 1 ? end : Number(slider.value)));

  const main = el('div', { class: 'ghost-main' },
    el('div', { class: 'ghost-stage' }, canvas, zoomBar),
    el('div', { class: 'ghost-controls' },
      playBtn,
      el('div', { class: 'ghost-line' }, slider, ticks),
      clock, speed,
      onShare ? iconBtn('🔗', 'Copy a link to this moment', () => onShare(Math.round(t))) : null,
      document.fullscreenEnabled ? iconBtn('⛶', 'Full screen', full) : null));
  const element = el('div', { class: 'ghost-viewer' },
    el('div', { class: 'ghost-top' }, main,
      el('aside', { class: 'ghost-side' },
        el('h3', {}, 'Live standings'), board,
        el('p', { class: 'ghost-key' }, 'Click a name to follow it, or its dot to hide it.'),
        el('div', { class: 'ghost-options' },
          hasLayer ? el('div', { class: 'seg seg-btn', role: 'group', 'aria-label': 'Map style' }, styleBtns) : null,
          follow, versus, facingLabel, note))),
    el('details', { class: 'ghost-help' }, el('summary', {}, 'Keys and map legend'),
      el('p', { class: 'ghost-key' }, 'Space plays and pauses. ← → jump 1 second (with Shift, 5). , and . step one frame. 1 to 9 follow a player. F is full screen. Click the map, then scroll to zoom; drag to move. In 3D, drag turns the camera, and Shift + drag or two fingers move it.'),
      hasLayer ? el('p', { class: 'ghost-key' }, 'The map is drawn from the map file: blue is road and platforms (lighter is higher up), dark blue is water, grey is walls, green is trees. ◆ checkpoint, ● start, ▦ finish.') : null),
    el('section', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, 'Where the time goes')),
      chartBox, chartNote, sectorTable,
      saved > 4 && runs.length > 1 && !runs.some((r) => r.off.includes(true)) ? el('p', { class: 'ghost-key' }, 'The club’s best sectors put together: ', el('strong', {}, fmtTime(ideal)), `, ${(saved / 1000).toFixed(2)} s faster than ${runs[0].name}’s run.`) : null,
      el('p', { class: 'ghost-key' }, 'Sectors run between checkpoints, and are measured from the replays, so they can be a few hundredths out.')));

  if (author) rows.get(author).row.classList.add('off');
  placeTicks(); drawChart(); setPlaying(false);
  sizes.observe(canvas);
  if (store('replayMapStyle') === 'detailed' && hasLayer) setMode('detailed'); else styleBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === 'simple')));
  requestAnimationFrame((now) => { last = now; wake(1500); frame(now); });
  return { element, time: () => t, seek };
}
