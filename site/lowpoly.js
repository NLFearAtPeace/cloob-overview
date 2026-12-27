// Low-poly models for the Detailed map: an open-wheel race car (the same
// original design as the 2D placeholder in car.js) and two kinds of tree.
// Flat-shaded, a few hundred triangles each. Units are metres, car nose +z.

import { mergeGeometries } from './vendor/three/examples/jsm/utils/BufferGeometryUtils.js';

// A box that can taper: front (z0) and back (z1) cross-sections { w: half width, y0, y1 }.
function prism(THREE, z0, z1, a, b, xo = 0) {
  const v = [[xo - a.w, a.y0, z0], [xo + a.w, a.y0, z0], [xo + a.w, a.y1, z0], [xo - a.w, a.y1, z0],
    [xo - b.w, b.y0, z1], [xo + b.w, b.y0, z1], [xo + b.w, b.y1, z1], [xo - b.w, b.y1, z1]];
  const quads = [[0, 1, 2, 3], [5, 4, 7, 6], [3, 2, 6, 7], [4, 5, 1, 0], [4, 0, 3, 7], [1, 5, 6, 2]];
  const pos = [];
  for (const [p, q, r, s] of quads) for (const i of [p, q, r, p, r, s]) pos.push(...v[i]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
const boxAt = (THREE, x, y, z, w, h, d) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g.toNonIndexed(); };
function wheelAt(THREE, x, y, z, r, w) {
  const g = new THREE.CylinderGeometry(r, r, w, 10); g.rotateZ(Math.PI / 2); g.translate(x, y, z);
  return g.toNonIndexed();
}
const merge = (list) => { const g = mergeGeometries(list.map((x) => { x.deleteAttribute('uv'); return x; })); g.computeVertexNormals(); return g; };

// Shared geometry for every car: { body, dark, tyre, light } parts.
export function carGeometry(THREE) {
  const body = merge([
    prism(THREE, 2.25, 0.9, { w: 0.22, y0: 0.30, y1: 0.46 }, { w: 0.52, y0: 0.28, y1: 0.70 }), // nose
    prism(THREE, 0.9, -0.55, { w: 0.52, y0: 0.28, y1: 0.70 }, { w: 0.62, y0: 0.28, y1: 0.78 }), // cockpit
    prism(THREE, -0.55, -1.75, { w: 0.62, y0: 0.28, y1: 0.78 }, { w: 0.30, y0: 0.30, y1: 0.52 }), // engine cover
    boxAt(THREE, -0.86, 0.48, -0.35, 0.44, 0.40, 1.25), boxAt(THREE, 0.86, 0.48, -0.35, 0.44, 0.40, 1.25), // sidepods
    boxAt(THREE, -1.10, 0.30, 2.30, 0.05, 0.22, 0.50), boxAt(THREE, 1.10, 0.30, 2.30, 0.05, 0.22, 0.50), // front wing ends
    boxAt(THREE, -1.02, 1.02, -1.95, 0.05, 0.40, 0.60), boxAt(THREE, 1.02, 1.02, -1.95, 0.05, 0.40, 0.60), // rear wing ends
  ]);
  const dark = merge([
    boxAt(THREE, 0, 0.20, -0.1, 1.40, 0.10, 3.6), // floor
    boxAt(THREE, 0, 0.22, 2.30, 2.20, 0.06, 0.46), // front wing
    boxAt(THREE, 0, 1.18, -1.95, 2.00, 0.07, 0.52), // rear wing
    boxAt(THREE, 0, 0.85, -1.75, 0.10, 0.62, 0.10), // wing post
    prism(THREE, 0.15, -0.55, { w: 0.30, y0: 0.70, y1: 0.74 }, { w: 0.20, y0: 0.70, y1: 1.22 }), // roll hoop
  ]);
  const tyre = merge([
    wheelAt(THREE, -1.08, 0.42, 1.35, 0.42, 0.34), wheelAt(THREE, 1.08, 0.42, 1.35, 0.42, 0.34),
    wheelAt(THREE, -1.12, 0.50, -1.35, 0.50, 0.52), wheelAt(THREE, 1.12, 0.50, -1.35, 0.50, 0.52),
  ]);
  const light = merge([boxAt(THREE, 0, 0.92, 0.30, 0.32, 0.30, 0.34)]); // helmet
  return { body, dark, tyre, light };
}

// Trees: a two-tier conifer and a round broadleaf, each trunk + canopy, about 1 unit tall.
export function treeGeometry(THREE) {
  const trunk = new THREE.CylinderGeometry(0.035, 0.05, 0.3, 5); trunk.translate(0, 0.15, 0);
  const pine = merge([
    (() => { const g = new THREE.ConeGeometry(0.32, 0.5, 6); g.translate(0, 0.45, 0); return g.toNonIndexed(); })(),
    (() => { const g = new THREE.ConeGeometry(0.24, 0.42, 6); g.translate(0, 0.78, 0); return g.toNonIndexed(); })(),
  ]);
  const leafy = new THREE.IcosahedronGeometry(0.33, 0); leafy.translate(0, 0.62, 0);
  return { trunk, pine, leafy };
}
