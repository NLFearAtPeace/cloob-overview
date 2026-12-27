// A small flat-shaded 3D race car drawn on a <canvas>, with no libraries.
// It's an original low-poly open-wheel car. Home uses only its glowing pad;
// the car itself is drawn only when the real model (car3d.js) can't be shown. Units are roughly metres: x = right, y = up, z = back.
//
//   mountCar(canvas, { body: '#1f8bff', glow: '#27c4ff', spin: 0.35 })
//
// The car turns slowly and can be dragged to spin it. It stops drawing by
// itself once the canvas is removed from the page.

function hexToRgb(hex) {
  let s = hex.replace('#', '');
  if (s.length === 3) s = [...s].map((c) => c + c).join('');
  const n = parseInt(s, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const shade = (rgb, k) => `rgb(${rgb.map((c) => Math.max(0, Math.min(255, Math.round(c * k)))).join(',')})`;

// A box that can taper: front (z0) and back (z1) cross-sections {w (half width), y0, y1}.
function prism(m, z0, z1, a, b, col, xo = 0) {
  const v = [[xo - a.w, a.y0, z0], [xo + a.w, a.y0, z0], [xo + a.w, a.y1, z0], [xo - a.w, a.y1, z0],
    [xo - b.w, b.y0, z1], [xo + b.w, b.y0, z1], [xo + b.w, b.y1, z1], [xo - b.w, b.y1, z1]];
  for (const q of [[0, 3, 2, 1], [4, 5, 6, 7], [3, 7, 6, 2], [0, 1, 5, 4], [0, 4, 7, 3], [1, 2, 6, 5]]) {
    m.push({ p: q.map((i) => v[i]), c: col });
  }
}
function box(m, x, y, z, w, h, d, col) {
  const s = { w: w / 2, y0: y - h / 2, y1: y + h / 2 };
  prism(m, z - d / 2, z + d / 2, s, s, col, x);
}
function wheel(m, x, y, z, r, wd, tyre, rim) {
  const n = 16; const xi = x - wd / 2; const xo = x + wd / 2; const ring = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ring.push([Math.cos(a) * r, Math.sin(a) * r]); }
  for (let i = 0; i < n; i++) {
    const p = ring[i]; const q = ring[(i + 1) % n];
    m.push({ p: [[xi, y + p[1], z + p[0]], [xi, y + q[1], z + q[0]], [xo, y + q[1], z + q[0]], [xo, y + p[1], z + p[0]]], c: tyre });
  }
  const capO = []; const capI = []; const hub = [];
  for (let i = 0; i < n; i++) {
    capO.push([xo, y + ring[i][1], z + ring[i][0]]);
    capI.unshift([xi, y + ring[i][1], z + ring[i][0]]);
    hub.push([xo + 0.005 * Math.sign(x), y + ring[i][1] * 0.6, z + ring[i][0] * 0.6]);
  }
  m.push({ p: capO, c: tyre }, { p: capI, c: tyre }, { p: x > 0 ? hub : hub.reverse(), c: rim, rim: true });
}
function buildCar(B) {
  const m = []; const D = [34, 38, 48]; const T = [30, 31, 36]; const R = [190, 198, 210]; const W = [245, 247, 250];
  prism(m, -2.25, -0.9, { w: 0.22, y0: 0.30, y1: 0.46 }, { w: 0.52, y0: 0.28, y1: 0.70 }, B); // nose
  prism(m, -0.9, 0.55, { w: 0.52, y0: 0.28, y1: 0.70 }, { w: 0.62, y0: 0.28, y1: 0.78 }, B); // cockpit
  prism(m, 0.55, 1.75, { w: 0.62, y0: 0.28, y1: 0.78 }, { w: 0.30, y0: 0.30, y1: 0.52 }, B); // engine cover
  prism(m, -0.15, 0.55, { w: 0.30, y0: 0.70, y1: 0.74 }, { w: 0.20, y0: 0.70, y1: 1.22 }, D); // roll hoop
  box(m, 0, 0.92, -0.30, 0.32, 0.30, 0.34, W); // helmet
  box(m, -0.86, 0.48, 0.35, 0.44, 0.40, 1.25, B); box(m, 0.86, 0.48, 0.35, 0.44, 0.40, 1.25, B); // sidepods
  box(m, 0, 0.20, 0.1, 1.40, 0.10, 3.6, D); // floor
  box(m, 0, 0.22, -2.30, 2.20, 0.06, 0.46, D); // front wing
  box(m, -1.10, 0.30, -2.30, 0.05, 0.22, 0.50, B); box(m, 1.10, 0.30, -2.30, 0.05, 0.22, 0.50, B);
  box(m, 0, 1.18, 1.95, 2.00, 0.07, 0.52, D); // rear wing
  box(m, -1.02, 1.02, 1.95, 0.05, 0.40, 0.60, B); box(m, 1.02, 1.02, 1.95, 0.05, 0.40, 0.60, B);
  box(m, 0, 0.85, 1.75, 0.10, 0.62, 0.10, D); // wing post
  wheel(m, -1.08, 0.42, -1.35, 0.42, 0.34, T, R); wheel(m, 1.08, 0.42, -1.35, 0.42, 0.34, T, R);
  wheel(m, -1.12, 0.50, 1.35, 0.50, 0.52, T, R); wheel(m, 1.12, 0.50, 1.35, 0.50, 0.52, T, R);
  return m;
}

export function mountCar(canvas, { body = '#1f8bff', glow = '#27c4ff', spin = 0.35, showCar = true } = {}) {
  const mesh = buildCar(hexToRgb(body));
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let angle = 0.6; let drag = null; let last = performance.now(); let showBody = showCar;

  function draw() {
    const dpr = window.devicePixelRatio || 1; const W = canvas.clientWidth; const H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    }
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const cx = W / 2; const cy = H * 0.60; const scale = Math.min(W * 0.16, H * 0.24); const cam = 7.2; const tilt = 0.38;
    const ca = Math.cos(angle); const sa = Math.sin(angle); const ct = Math.cos(tilt); const st = Math.sin(tilt);
    const tf = (p) => {
      const x = p[0] * ca - p[2] * sa; const z = p[0] * sa + p[2] * ca; const y = p[1] - 0.5;
      return [x, y * ct + z * st, z * ct - y * st]; // seen from a little above
    };
    const pr = (p) => { const k = cam / (cam + p[2]); return [cx + p[0] * scale * k, cy - p[1] * scale * k]; };

    // glowing pad and shadow
    const py = cy + scale * 0.38;
    const pad = g.createRadialGradient(cx, py, 4, cx, py, scale * 1.9);
    pad.addColorStop(0, `${glow}55`); pad.addColorStop(0.55, `${glow}14`); pad.addColorStop(1, `${glow}00`);
    g.fillStyle = pad; g.beginPath(); g.ellipse(cx, py, scale * 2.1, scale * 0.62, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = `${glow}aa`; g.lineWidth = 2; g.beginPath(); g.ellipse(cx, py, scale * 1.75, scale * 0.5, 0, 0, Math.PI * 2); g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.ellipse(cx, cy + scale * 0.36, scale * 1.2, scale * 0.3, 0, 0, Math.PI * 2); g.fill();

    if (!showBody) return;
    // faces: transform, cull, light, sort back to front
    const L = [-0.45, 0.8, -0.4]; const ln = Math.hypot(...L); const Ln = L.map((c) => c / ln);
    const faces = [];
    for (const f of mesh) {
      const P = f.p.map(tf); const [a, b, c] = P;
      const ux = b[0] - a[0]; const uy = b[1] - a[1]; const uz = b[2] - a[2];
      const vx = c[0] - a[0]; const vy = c[1] - a[1]; const vz = c[2] - a[2];
      let nx = uy * vz - uz * vy; let ny = uz * vx - ux * vz; let nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      if (nx * a[0] + ny * a[1] + nz * (a[2] + cam) >= 0) continue;
      const lit = 0.42 + 0.75 * Math.max(0, nx * Ln[0] + ny * Ln[1] + nz * Ln[2]);
      const depth = P.reduce((s, p) => s + p[2], 0) / P.length;
      faces.push({ s: P.map(pr), d: depth, col: shade(f.c, lit), rim: f.rim });
    }
    faces.sort((x, y) => y.d - x.d);
    g.lineJoin = 'round';
    for (const f of faces) {
      g.beginPath(); g.moveTo(f.s[0][0], f.s[0][1]);
      for (let k = 1; k < f.s.length; k++) g.lineTo(f.s[k][0], f.s[k][1]);
      g.closePath(); g.fillStyle = f.col; g.fill();
      g.strokeStyle = f.rim ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.25)'; g.lineWidth = 0.6; g.stroke();
    }
  }

  function frame(now) {
    if (!canvas.isConnected) return; // page changed: stop
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!drag && !still) angle += dt * spin;
    draw();
    requestAnimationFrame(frame);
  }

  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, a: angle };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => { if (drag) { angle = drag.a + (e.clientX - drag.x) * 0.012; if (still) draw(); } });
  const end = () => { drag = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  requestAnimationFrame((t) => { last = t; frame(t); });
  return {
    showCar() { showBody = true; },
    // The real model is on top: this canvas is only decoration.
    padOnly() { canvas.style.pointerEvents = 'none'; canvas.setAttribute('aria-hidden', 'true'); canvas.removeAttribute('role'); },
  };
}
