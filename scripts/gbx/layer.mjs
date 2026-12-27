// Builds a compact top-down "map layer" from a .Map.Gbx: classified blocks,
// items and waypoints near the area people drove.
import { readMap, readItems } from './map.mjs';

const blockKind = (name) => {
  if (/GrassRemover|Pillar|^Structure|Support|Clip/i.test(name)) return null;
  if (/Gate.*(Finish|Checkpoint|Start)|Start|Finish|Checkpoint/i.test(name)) return 'gate';
  if (/Road|Platform|Track(?!Wall)|Ramp|Loop|Turbo|Boost|Booster|Open|Plastic|Wood|Ice|Dirt(?!.*Deco)/i.test(name)) return 'drive';
  if (/Lake|Water/i.test(name)) return 'water';
  if (/TrackWall|Wall/i.test(name)) return 'wall';
  return 'deco';
};
const itemKind = (name) => {
  if (/Ecotone|Grove|Forest|Spring|Summer|Fall|Winter|Bush|Tree|Cactus|Palm|Flower|Grass(?!.*Platform)|Rock/i.test(name)) return 'plant';
  if (/Light|Lamp|Sparkler|Screen|Sign|Letter|Flag|Show|Spectator|Camera|Speaker/i.test(name)) return null;
  if (/Barrier|Border|Fence|Wall|Bumper/i.test(name)) return 'edge';
  if (/Platform|Road|Track|Mat|Ramp|Loop|Curve|Straight|Corner|Slope|Tube|Tunnel|Block|Plastic|Ice|Dirt|Wood|Out0/i.test(name)) return 'drive';
  return null;
};
const sizeOf = (name, kind) => {
  const m = /(\d+)m(?![a-z])/i.exec(name);
  if (m) return Math.min(64, Number(m[1]));
  return kind === 'drive' ? 8 : kind === 'edge' ? 4 : 3;
};

export function mapLayer(file, bbox, margin = 96) {
  const { map, body } = readMap(file);
  const { items } = readItems(body, map.itemsRaw);
  const inside = (x, z) => x >= bbox[0] - margin && x <= bbox[2] + margin && z >= bbox[1] - margin && z <= bbox[3] + margin;
  const r1 = (v) => Math.round(v * 10) / 10;
  const out = { cells: [], items: [], marks: [] };
  for (const b of map.blocks) {
    if (b.skip) continue;
    const k = blockKind(b.name); if (!k) continue;
    const x = b.pos ? b.pos[0] : b.coord[0] * 32; const z = b.pos ? b.pos[2] : b.coord[2] * 32; const y = b.pos ? b.pos[1] : b.coord[1] * 8 - 64;
    if (!inside(x + 16, z + 16)) continue;
    out.cells.push(b.pos ? [k, r1(x), r1(z), r1(y), Math.round(b.ypr[0] * 100) / 100, 1] : [k, r1(x), r1(z), r1(y), b.dir]);
    if (b.waypoint?.tag) out.marks.push([b.waypoint.tag, r1(x + 16), r1(z + 16)]);
  }
  for (const it of items) {
    const name = it.model[0];
    const [x, y, z] = it.pos;
    if (it.waypoint?.tag) out.marks.push([it.waypoint.tag, r1(x), r1(z)]);
    const k = itemKind(name); if (!k || !inside(x, z)) continue;
    out.items.push([k, r1(x), r1(z), r1(y), Math.round((it.ypr?.[0] ?? 0) * 100) / 100, sizeOf(name, k)]);
  }
  return out;
}
