// "Detailed map" for the replay viewer: the map drawn in 3D with three.js
// (./vendor/three), from the same data as the flat sketch: blocks become
// 32 m boxes at their real height, trees are low-poly pines and broadleaf
// trees, the road is worked out from where the cars drove (road3d.js), and
// every run is a 3D line with the Stadium car on it (carmodel.js, or a low-poly one from lowpoly.js). It's a simplified model of the map,
// not the game's graphics (those can't be downloaded).
//
//   const m = await createMap3D(data)   // throws if WebGL isn't available
//   m.element                           // canvas + name-tag overlay, fills its parent
//   m.render({ cars, target, facing })  // once per frame (see ghosts.js)
//   m.zoomBy(f); m.reset(); m.dispose()

import { loadCarModel } from './carmodel.js';

const KIND = {
  drive: { color: '#5c636e', top: 1, thick: 2 },
  gate: { color: '#5c636e', top: 1, thick: 2 },
  water: { color: '#1e6fa8', top: -1, thick: 1, opacity: 0.85 },
  wall: { color: '#aeb4bf', top: 8, thick: 8 },
  deco: { color: '#3f6b3a', top: 8, thick: 8 },
};
const deg = Math.PI / 180;

export async function createMap3D(data, runs) {
  const THREE = await import('three');
  // The real car (a light version), loaded with everything else so it's there
  // from the first frame; the low-poly one only if that fails.
  const [{ buildRoad }, { carGeometry, treeGeometry }, real, { RoomEnvironment }] = await Promise.all([
    import('./road3d.js'), import('./lowpoly.js'),
    loadCarModel('models/stadium-car-lite.glb').catch((e) => { console.warn(e.message); return null; }),
    import('./vendor/three/examples/jsm/environments/RoomEnvironment.js')]);

  const canvas = document.createElement('canvas');
  canvas.className = 'ghost-canvas ghost-3d';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', `3D view of ${data.runs.length} players' best runs on a model of the map`);
  const tagsCanvas = document.createElement('canvas');
  tagsCanvas.className = 'ghost-tags';
  tagsCanvas.setAttribute('aria-hidden', 'true');
  const element = document.createElement('div');
  element.className = 'ghost-3d-wrap';
  element.append(canvas, tagsCanvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.localClippingEnabled = true;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0b0f17');

  // ---- bounds --------------------------------------------------------------
  const pts = runs.flatMap((r) => { const p = []; for (let i = 0; i < r.xyz.length; i += 3) p.push([r.xyz[i], r.xyz[i + 1], r.xyz[i + 2]]); return p; });
  const minX = Math.min(...pts.map((p) => p[0])) - 30; const maxX = Math.max(...pts.map((p) => p[0])) + 30;
  const minZ = Math.min(...pts.map((p) => p[2])) - 30; const maxZ = Math.max(...pts.map((p) => p[2])) + 30;
  const cx = (minX + maxX) / 2; const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ);
  const layer = data.layer ?? { cells: [], items: [], marks: [] };
  const ground = Math.min(...layer.cells.map((c) => c[3]), ...pts.map((p) => p[1])) - 8;

  const solids = []; // what can hide a car (for the x-ray check)
  // Everything above the followed car can be cut away (stacked floors).
  const clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e6);
  const geos = []; const mats = [];
  const keep = (x) => { if (x.isBufferGeometry) geos.push(x); else mats.push(x); return x; };

  const groundMesh = new THREE.Mesh(keep(new THREE.PlaneGeometry(span + 800, span + 800)), keep(new THREE.MeshStandardMaterial({ color: '#43704a', roughness: 1 })));
  groundMesh.rotation.x = -Math.PI / 2; groundMesh.position.set(cx, ground, cz); groundMesh.receiveShadow = true;
  scene.add(groundMesh);

  // ---- blocks and trees: scenery only near the racing line -------------------
  const near = new Set();
  const cellKey = (x, z) => `${Math.floor(x / 8)},${Math.floor(z / 8)}`;
  for (const p of pts) for (let dx = -40; dx <= 40; dx += 8) for (let dz = -40; dz <= 40; dz += 8) near.add(cellKey(p[0] + dx, p[2] + dz));
  const isNear = (x, z, s) => { for (let a = 0; a < s; a += 8) for (let b = 0; b < s; b += 8) if (near.has(cellKey(x + a, z + b))) return true; return false; };

  const box = keep(new THREE.BoxGeometry(1, 1, 1)); box.translate(0.5, 0.5, 0.5); // corner origin
  const m4 = new THREE.Matrix4(); const q = new THREE.Quaternion(); const up = new THREE.Vector3(0, 1, 0); const v3 = new THREE.Vector3();
  for (const [kind, k] of Object.entries(KIND)) {
    const list = layer.cells.filter((c) => c[0] === kind && (kind === 'drive' || kind === 'gate' || kind === 'water' || isNear(c[1], c[2], 32)));
    if (!list.length) continue;
    const mat = keep(new THREE.MeshStandardMaterial({ color: k.color, roughness: 0.85, transparent: Boolean(k.opacity), opacity: k.opacity ?? 1, clippingPlanes: [clip] }));
    const mesh = new THREE.InstancedMesh(box, mat, list.length);
    list.forEach(([, x, z, y, rot, free], i) => {
      const top = y + k.top;
      q.setFromAxisAngle(up, free ? rot : 0);
      mesh.setMatrixAt(i, m4.compose(v3.set(x, top - k.thick, z), q, new THREE.Vector3(32, k.thick, 32)));
    });
    mesh.castShadow = kind !== 'water'; mesh.receiveShadow = true;
    scene.add(mesh); if (kind !== 'water') solids.push(mesh);
  }
  // Low-poly trees: pines and round broadleaf trees in a few shades of green.
  const trees = layer.items.filter((i) => i[0] === 'plant' && isNear(i[1] - 4, i[2] - 4, 8));
  if (trees.length) {
    const tg = treeGeometry(THREE); for (const x of Object.values(tg)) keep(x);
    const hash = (x, z) => { const h = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return h - Math.floor(h); };
    const kinds = trees.map(([, x, z]) => (hash(x, z) < 0.6 ? 'pine' : 'leafy'));
    const flat = (color) => keep(new THREE.MeshStandardMaterial({ color, roughness: 1, flatShading: true, clippingPlanes: [clip] }));
    const trunks = new THREE.InstancedMesh(tg.trunk, flat('#5a4030'), trees.length);
    const crowns = { pine: [], leafy: [] };
    trees.forEach((t, i) => crowns[kinds[i]].push([t, i]));
    const meshes = {};
    for (const k of ['pine', 'leafy']) if (crowns[k].length) meshes[k] = new THREE.InstancedMesh(tg[k], flat('#ffffff'), crowns[k].length);
    const shades = { pine: ['#2d6a3a', '#24593a', '#3b7a3f'], leafy: ['#4f8f3a', '#3f7d34', '#6a9a3c'] };
    const col = new THREE.Color();
    trees.forEach(([, x, z, y, , s], i) => {
      const hgt = Math.max(8, s * 3) * (0.8 + 0.4 * hash(z, x)); // size varies a little
      q.setFromAxisAngle(up, hash(x + 1, z) * Math.PI * 2);
      trunks.setMatrixAt(i, m4.compose(v3.set(x, y, z), q, new THREE.Vector3(hgt, hgt, hgt)));
    });
    for (const k of Object.keys(meshes)) {
      crowns[k].forEach(([[, x, z, y, , s]], j) => {
        const hgt = Math.max(8, s * 3) * (0.8 + 0.4 * hash(z, x));
        q.setFromAxisAngle(up, hash(x + 1, z) * Math.PI * 2);
        meshes[k].setMatrixAt(j, m4.compose(v3.set(x, y, z), q, new THREE.Vector3(hgt, hgt, hgt)));
        meshes[k].setColorAt(j, col.set(shades[k][Math.floor(hash(x, z + 3) * 3)]));
      });
    }
    for (const m of [trunks, ...Object.values(meshes)]) { m.castShadow = true; scene.add(m); }
  }

  // ---- road under the cars, with white edges, and gates across it -------------
  const road = buildRoad(runs.filter((r) => !r.isAuthor).concat(runs.filter((r) => r.isAuthor)), layer.marks);
  // A strip of road between two offsets from the centre line. `color(i, d)`
  // can colour each piece (d = distance along the strip), e.g. for curbs.
  const ribbon = (strip, from, to, lift, color) => {
    const pos = []; const cols = []; let d = 0; const c = new THREE.Color();
    for (let i = 1; i < strip.length; i++) {
      const a = strip[i - 1]; const b = strip[i];
      d += Math.hypot(b.x - a.x, b.z - a.z);
      const pt = (p, o) => [p.x + p.nx * o, p.y + lift, p.z + p.nz * o];
      const a1 = pt(a, from(a)); const a2 = pt(a, to(a)); const b1 = pt(b, from(b)); const b2 = pt(b, to(b));
      pos.push(...a1, ...a2, ...b1, ...a2, ...b2, ...b1);
      if (color) { c.set(color(i, d)); for (let k = 0; k < 6; k++) cols.push(c.r, c.g, c.b); }
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if (color) geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    geo.computeVertexNormals();
    return geo;
  };
  // The road's side: a 1 m drop below the edge, so it reads as a solid slab.
  const skirt = (strip, at) => {
    const pos = [];
    for (let i = 1; i < strip.length; i++) {
      const a = strip[i - 1]; const b = strip[i]; const oa = at(a); const ob = at(b);
      const A = [a.x + a.nx * oa, a.y, a.z + a.nz * oa]; const B = [b.x + b.nx * ob, b.y, b.z + b.nz * ob];
      pos.push(...A, A[0], A[1] - 1.2, A[2], ...B, A[0], A[1] - 1.2, A[2], B[0], B[1] - 1.2, B[2], ...B);
    }
    const geo = keep(new THREE.BufferGeometry());
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
    return geo;
  };
  // Asphalt in slightly varying shades (low-poly look), red and white curbs.
  const asphalt = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true, side: THREE.DoubleSide, clippingPlanes: [clip] }));
  const curb = keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, side: THREE.DoubleSide, clippingPlanes: [clip] }));
  const side = keep(new THREE.MeshStandardMaterial({ color: '#23272e', roughness: 1, side: THREE.DoubleSide, clippingPlanes: [clip] }));
  const tarmac = (i) => ['#727a88', '#6d7583', '#777f8d'][(i * 7) % 3];
  const stripes = (i, d) => (Math.floor(d / 4) % 2 ? '#d8283a' : '#f2f4f7');
  for (const strip of road.strips) {
    const m = new THREE.Mesh(ribbon(strip, (p) => p.lo, (p) => p.hi, 0, tarmac), asphalt); m.receiveShadow = true; scene.add(m); solids.push(m);
    // Curbs and the slab's sides, only where the road really ends (not where two roads merge).
    for (const [flag, from, to, at] of [['edgeLo', (p) => p.lo, (p) => p.lo + 1.1, (p) => p.lo], ['edgeHi', (p) => p.hi - 1.1, (p) => p.hi, (p) => p.hi]]) {
      let run = [];
      for (const p of [...strip, null]) {
        if (p?.[flag]) { run.push(p); continue; }
        if (run.length > 1) {
          scene.add(new THREE.Mesh(ribbon(run, from, to, 0.08, stripes), curb));
          scene.add(new THREE.Mesh(skirt(run, at), side));
        }
        run = [];
      }
    }
  }
  const GATE = { Spawn: '#2fe07f', Goal: '#ffffff', Checkpoint: '#27c4ff', LinkedCheckpoint: '#27c4ff' };
  for (const g of road.gates) {
    const mat = keep(new THREE.MeshStandardMaterial({ color: GATE[g.tag] ?? '#27c4ff', emissive: GATE[g.tag] ?? '#27c4ff', emissiveIntensity: 0.35, clippingPlanes: [clip] }));
    const w = g.hi - g.lo;
    const gate = new THREE.Group();
    for (const side of [g.lo, g.hi]) { const post = new THREE.Mesh(box, mat); post.scale.set(1.2, 9, 1.2); post.position.set(side - 0.6, 0, -0.6); gate.add(post); }
    const bar = new THREE.Mesh(box, mat); bar.scale.set(w + 1.2, 1.6, 1.2); bar.position.set(g.lo - 0.6, 8, -0.6); gate.add(bar);
    if (g.tag === 'Goal' || g.tag === 'Spawn') { // a banner under the bar
      const banner = new THREE.Mesh(box, keep(new THREE.MeshStandardMaterial({ color: g.tag === 'Goal' ? '#11151c' : '#14532d', clippingPlanes: [clip] })));
      banner.scale.set(w, 2.4, 0.4); banner.position.set(g.lo, 5.6, -0.2); gate.add(banner);
    }
    gate.position.set(g.x, g.y, g.z); gate.rotation.y = Math.atan2(-g.nz, g.nx); // local x runs across the road
    gate.traverse((o) => { o.castShadow = true; });
    scene.add(gate);
  }

  // ---- runs: a tube along each path, and a glowing ball for the car ----------
  const lines = []; const cars = [];
  const carParts = carGeometry(THREE); for (const x of Object.values(carParts)) keep(x);
  const carDark = keep(new THREE.MeshStandardMaterial({ color: '#1b1f27', roughness: 0.6, flatShading: true }));
  const carTyre = keep(new THREE.MeshStandardMaterial({ color: '#0d0f13', roughness: 0.9, flatShading: true }));
  const carLight = keep(new THREE.MeshStandardMaterial({ color: '#f2f4f7', roughness: 0.5, flatShading: true }));
  // The real model: 4.4 m long, wheels on y = 0, nose along +z like the low-poly car.
  let base = null; let env = null;
  if (real) {
    const pm = new THREE.PMREMGenerator(renderer); env = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose();
    base = new THREE.Group(); const body = real.model.clone(true); base.add(body);
    const bb = new THREE.Box3().setFromObject(body); const size = bb.getSize(new THREE.Vector3()); const mid = bb.getCenter(new THREE.Vector3());
    const k = 4.4 / Math.max(size.x, size.z);
    body.scale.multiplyScalar(k); body.position.set(-mid.x * k, -bb.min.y * k, -mid.z * k);
    if (size.x > size.z) base.rotation.y = -Math.PI / 2;
  }
  for (const r of runs) {
    const v = []; for (let i = 0; i < r.xyz.length; i += 6) v.push(new THREE.Vector3(r.xyz[i], r.xyz[i + 1] - 0.75, r.xyz[i + 2])); // on the road surface
    const tube = new THREE.Mesh(keep(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(v), Math.min(4000, v.length * 2), r.isAuthor ? 0.3 : 0.45, 6)),
      keep(new THREE.MeshBasicMaterial({ color: r.color, transparent: true, opacity: r.isAuthor ? 0.5 : 0.85 })));
    scene.add(tube); lines.push(tube);
    // A low-poly race car, 1.8× life size so it's easy to spot, pointing where it drives.
    const paint = keep(new THREE.MeshStandardMaterial({ color: r.color, emissive: r.color, emissiveIntensity: 0.25, roughness: 0.45, metalness: 0.2, flatShading: true }));
    const car = new THREE.Group();
    if (base) {
      const shell = base.clone(true);
      shell.traverse((o) => {
        if (!o.isMesh) return;
        const skin = o.material.name === 'Skin';
        o.material = keep(o.material.clone()); o.material.envMap = env; o.material.envMapIntensity = 0.8;
        if (skin) { o.material.color.set(r.color); o.material.emissive.set(r.color); o.material.emissiveIntensity = 0.25; car.material = o.material; }
        o.castShadow = true;
      });
      car.add(shell);
    } else {
      car.add(new THREE.Mesh(carParts.body, paint), new THREE.Mesh(carParts.dark, carDark), new THREE.Mesh(carParts.tyre, carTyre), new THREE.Mesh(carParts.light, carLight));
      car.children.forEach((m) => { m.castShadow = true; });
    }
    // An x-ray silhouette, switched on only when the map hides the car (see render), so a car under a floor still shows.
    const xray = new THREE.Mesh(carParts.body, keep(new THREE.MeshBasicMaterial({ color: r.color, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false })));
    xray.renderOrder = 10; xray.visible = false; car.add(xray); car.xray = xray;
    car.scale.setScalar(1.8);
    car.material ??= paint; // for the finished/racing glow below
    scene.add(car); cars.push(car);
  }

  // ---- light ----------------------------------------------------------------
  scene.add(new THREE.HemisphereLight('#bcd4ff', '#20301f', 1.1));
  const sun = new THREE.DirectionalLight('#fff3dd', 2.4);
  sun.position.set(cx - span * 0.4, ground + span, cz - span * 0.25); sun.target.position.set(cx, ground, cz);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -span * 0.8, right: span * 0.8, top: span * 0.8, bottom: -span * 0.8, near: 1, far: span * 3 });
  scene.add(sun, sun.target);

  // ---- camera: orbit around a target ---------------------------------------
  const camera = new THREE.PerspectiveCamera(40, 1, 1, 10000);
  const wide = (maxX - minX) >= (maxZ - minZ);
  const home = () => ({ yaw: wide ? 0 : 90 * deg, pitch: 55 * deg, zoom: 1, tx: cx, ty: ground + 20, tz: cz });
  let cam = home();
  let followYaw = null; // smoothed heading for Facing forward

  // Drag to turn and tilt; wheel or pinch to zoom.
  const pointers = new Map(); let pinch = null;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); canvas.classList.add('dragging');
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId); if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY }; pointers.set(e.pointerId, cur);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomBy(d / pinch); pinch = d;
      pan((cur.x - prev.x) / 2, (cur.y - prev.y) / 2); // each finger moves the map half
    } else if (e.shiftKey || e.buttons === 2) {
      pan(cur.x - prev.x, cur.y - prev.y);
    } else {
      cam.yaw -= (cur.x - prev.x) * 0.006;
      cam.pitch = Math.max(12 * deg, Math.min(89 * deg, cam.pitch + (cur.y - prev.y) * 0.005));
    }
  });
  const upPtr = (e) => { pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null; if (!pointers.size) canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', upPtr); canvas.addEventListener('pointercancel', upPtr);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // Slide over the ground; while following a car the camera stays on it.
  function pan(dx, dy) {
    const m = ((span * 1.1) / cam.zoom) * 0.73 / (canvas.clientHeight || 600); // metres per pixel at the target
    const s = Math.sin(cam.yaw); const c = Math.cos(cam.yaw); const f = dy / Math.max(0.35, Math.sin(cam.pitch));
    cam.tx += (c * dx + s * f) * m; cam.tz += (-s * dx + c * f) * m;
  }
  canvas.tabIndex = 0;
  // The wheel scrolls the page until the map is clicked (or Ctrl is held).
  canvas.addEventListener('wheel', (e) => { if (document.activeElement !== canvas && !e.ctrlKey && !document.fullscreenElement) return; e.preventDefault(); zoomBy(Math.exp(-e.deltaY * 0.0015)); }, { passive: false });
  function zoomBy(f) { cam.zoom = Math.max(0.5, Math.min(30, cam.zoom * f)); }

  const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
  const ray = new THREE.Raycaster(); const target3 = new THREE.Vector3(); let frameNo = 0;
  const proj = new THREE.Vector3();

  // state: { cars: [{ xyz, heading, visible, done, name, color }], target: { xyz, heading } | null, facing }
  function render({ cars: carStates, target, facing }) {
    const W = canvas.clientWidth; const H = canvas.clientHeight;
    if (!W || !H) return;
    const pr = renderer.getPixelRatio();
    if (canvas.width !== Math.round(W * pr) || canvas.height !== Math.round(H * pr)) {
      renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    }
    carStates.forEach((c, i) => {
      cars[i].visible = c.visible; lines[i].visible = c.visible;
      cars[i].position.set(c.xyz[0], c.xyz[1] - 0.9, c.xyz[2]);
      if (c.heading != null) cars[i].rotation.y = c.heading;
      cars[i].material.emissiveIntensity = c.done ? 0.05 : 0.25;
    });

    let dist = (span * 1.1) / cam.zoom;
    if (target) {
      // Glide to the followed car; cut away anything stacked above it.
      const k = Math.hypot(target.xyz[0] - cam.tx, target.xyz[2] - cam.tz) > 300 ? 1 : 0.2;
      cam.tx += (target.xyz[0] - cam.tx) * k; cam.ty += (target.xyz[1] - cam.ty) * k; cam.tz += (target.xyz[2] - cam.tz) * k;
      clip.constant = target.xyz[1] + 5;
      dist = (facing ? 110 : 220) / cam.zoom; // close in on the car
      if (facing && target.heading != null) {
        // Camera behind the car, looking where its nose points.
        if (followYaw == null) cam.pitch = 32 * deg; // a driver's-eye angle to start with
        followYaw = followYaw == null ? target.heading : followYaw + angDiff(target.heading, followYaw) * 0.12;
        cam.yaw = followYaw;
      } else followYaw = null;
    } else { clip.constant = 1e6; followYaw = null; }

    const flat = Math.cos(cam.pitch) * dist;
    camera.position.set(cam.tx - Math.sin(cam.yaw) * flat, cam.ty + Math.sin(cam.pitch) * dist, cam.tz - Math.cos(cam.yaw) * flat);
    camera.lookAt(cam.tx, cam.ty, cam.tz);
    camera.updateMatrixWorld();
    // Every few frames: is anything solid between the camera and each car?
    // (parts cut away above the followed car don't count)
    if (frameNo++ % 4 === 0) {
      cars.forEach((car) => {
        if (!car.visible) { car.xray.visible = false; return; }
        target3.set(car.position.x, car.position.y + 2, car.position.z);
        const d = camera.position.distanceTo(target3);
        ray.set(camera.position, target3.clone().sub(camera.position).normalize()); ray.far = d - 4;
        car.xray.visible = ray.intersectObjects(solids, false).some((h) => h.point.y < clip.constant);
      });
    }
    renderer.render(scene, camera);

    // Name tags on a 2D overlay.
    const dpr = window.devicePixelRatio || 1;
    if (tagsCanvas.width !== Math.round(W * dpr) || tagsCanvas.height !== Math.round(H * dpr)) { tagsCanvas.width = Math.round(W * dpr); tagsCanvas.height = Math.round(H * dpr); }
    const g = tagsCanvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.font = '600 12px system-ui, sans-serif';
    const tags = [];
    carStates.forEach((c) => {
      if (!c.visible) return;
      proj.set(c.xyz[0], c.xyz[1] + 6, c.xyz[2]).project(camera);
      if (proj.z > 1) return; // behind the camera
      tags.push({ c, x: (proj.x + 1) / 2 * W, y: (1 - proj.y) / 2 * H - 6 });
    });
    tags.sort((a, b) => a.y - b.y);
    for (let i = 1; i < tags.length; i++) if (Math.abs(tags[i].x - tags[i - 1].x) < 90 && tags[i].y - tags[i - 1].y < 15) tags[i].y = tags[i - 1].y + 15;
    for (const t of tags) {
      const w = g.measureText(t.c.name).width;
      g.fillStyle = 'rgba(11,15,23,0.75)'; g.fillRect(t.x + 8, t.y - 11, w + 6, 15);
      g.fillStyle = t.c.color; g.fillText(t.c.name, t.x + 11, t.y);
    }
  }

  function dispose() {
    env?.dispose(); renderer.dispose(); renderer.forceContextLoss(); // browsers allow only ~16 at a time
    for (const x of geos) x.dispose();
    for (const x of mats) x.dispose();
    scene.traverse((o) => { if (o.isInstancedMesh) o.dispose(); });
  }

  return { element, render, zoomBy, reset() { cam = home(); followYaw = null; }, dispose };
}
