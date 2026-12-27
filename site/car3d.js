// The real Stadium car on the Home page, drawn with three.js (hosted in
// ./vendor/three) on top of the glowing pad from car.js. Nothing is shown
// until the car has been drawn once; then it fades in. If WebGL or the
// download fails, this throws and car.js draws its own car instead.
//
// One canvas is kept for the whole visit: coming back to Home puts the same
// one on the page again, with no second download.
//
// Model: "trackmania 2020 carsport" by amogusstrikesback2 (Sketchfab),
// CC BY 4.0. See models/README.md.
import { loadCarModel } from './carmodel.js';

let rig = null;

const getRig = () => (rig ??= build().catch((e) => { rig = null; throw e; }));

export async function mountRealCar(container, { body = '#0b5bff' } = {}) {
  const { canvas, start, paint } = await getRig();
  if (!container.isConnected) return null; // page changed while loading
  paint(body);
  container.append(canvas);
  start();
  return canvas;
}

// A still of the car on a transparent background (for the Season Wrapped card).
export async function carPicture({ body, width, height, angle }) {
  return (await getRig()).picture({ body, width, height, angle });
}

async function build({ spin = 0.35 } = {}) {
  const [{ THREE, model }, { RoomEnvironment }] = await Promise.all([
    loadCarModel(), import('./vendor/three/examples/jsm/environments/RoomEnvironment.js')]);

  const canvas = document.createElement('canvas');
  canvas.className = 'car car3d';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The Trackmania Stadium car turning on a glowing pad. Drag to spin it.');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  const key = new THREE.DirectionalLight(0xffffff, 1.6);
  key.position.set(-3, 6, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x27c4ff, 2.2);
  rim.position.set(4, 2, -5);
  scene.add(rim);

  // Centre the model, stand it on y = 0 and scale it to about 4.4 units long.
  // The body ("Skin") texture is white: the game tints it with the player's
  // colour, so do the same here.
  let coat = null;
  const paint = (body) => {
    coat = body;
    model.traverse((o) => { for (const m of [].concat(o.material ?? [])) if (m.name === 'Skin') m.color.set(body); });
  };
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const k = 4.4 / Math.max(size.x, size.z);
  model.scale.setScalar(k);
  const c = box.getCenter(new THREE.Vector3());
  model.position.set(-c.x * k, -box.min.y * k, -c.z * k);
  const turntable = new THREE.Group();
  turntable.add(model);
  scene.add(turntable);

  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  camera.position.set(0, 3.1, 8.6);
  camera.lookAt(0, 0.95, 0);

  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let angle = 0.6; let drag = null; let last = performance.now();
  canvas.addEventListener('pointerdown', (e) => {
    drag = { x: e.clientX, a: angle };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => { if (drag) angle = drag.a + (e.clientX - drag.x) * 0.012; });
  const end = () => { drag = null; canvas.classList.remove('dragging'); };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  let running = false;
  function resize(W, H) {
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    // Keep the whole car in view on narrow screens.
    camera.fov = W / H < 1.2 ? 30 * (1.2 / (W / H)) ** 0.8 : 30;
    camera.updateProjectionMatrix();
  }
  function draw() {
    turntable.rotation.y = angle;
    const W = canvas.clientWidth; const H = canvas.clientHeight;
    if (!W || !H) return;
    const pr = renderer.getPixelRatio();
    if (canvas.width !== Math.floor(W * pr) || canvas.height !== Math.floor(H * pr)) resize(W, H);
    renderer.render(scene, camera);
  }
  // Drawn and copied in one go: a WebGL canvas is only readable right after
  // drawing. The next draw() puts its size back.
  function picture({ body, width, height, angle: a }) {
    const pr = renderer.getPixelRatio(); const before = coat;
    paint(body); turntable.rotation.y = a;
    renderer.setPixelRatio(1); resize(width, height);
    renderer.render(scene, camera);
    const out = document.createElement('canvas'); out.width = width; out.height = height;
    out.getContext('2d').drawImage(canvas, 0, 0);
    renderer.setPixelRatio(pr);
    if (before) paint(before);
    if (canvas.isConnected) draw(); // the car on the page never blinks
    return out;
  }
  function frame(now) {
    if (!canvas.isConnected) { running = false; return; } // page changed: pause until Home is back
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!drag && !still) angle += dt * spin;
    draw();
    canvas.classList.add('ready');
    requestAnimationFrame(frame);
  }
  // Shaders are compiled before the first frame, so the car appears whole.
  await renderer.compileAsync(scene, camera);
  return {
    canvas, paint, picture,
    start() {
      if (running) return;
      running = true;
      requestAnimationFrame((t) => { last = t; frame(t); });
    },
  };
}
