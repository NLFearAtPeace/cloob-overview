// Reads block and item placements from a Trackmania 2020 .Map.Gbx.
// Layouts from GBX.NET's .chunkl files. No dependencies.
import { lzo1xDecompress } from './ghost.mjs';

const PIKS = 0x534b4950; // "PIKS": skippable chunk marker
const FACADE = 0xfacade01;

class R {
  constructor(b) { this.b = b; this.p = 0; this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); this.ids = null; this.nodes = new Map(); this.log = []; }
  u8() { return this.b[this.p++]; }
  u32() { const x = this.v.getUint32(this.p, true); this.p += 4; return x; }
  i32() { const x = this.v.getInt32(this.p, true); this.p += 4; return x; }
  f32() { const x = this.v.getFloat32(this.p, true); this.p += 4; return x; }
  bool() { return this.u32() !== 0; }
  str() { const n = this.i32(); const s = Buffer.from(this.b.subarray(this.p, this.p + n)).toString('utf8'); this.p += n; return s; }
  id() {
    if (!this.ids) { this.u32(); this.ids = []; } // lookback version
    const x = this.u32();
    if (x === 0xffffffff) return '';
    if ((x & 0xc0000000) && (x & 0x3fffffff) === 0) { const s = this.str(); this.ids.push(s); return s; }
    if (x & 0xc0000000) return this.ids[(x & 0x3fffffff) - 1] ?? `?${x & 0x3fffffff}`;
    return `#${x}`; // numeric id (e.g. collection)
  }
  ident() { return [this.id(), this.id(), this.id()]; }
  nodeRef(readers) {
    const idx = this.i32();
    if (idx < 0) return null;
    if (this.nodes.has(idx)) return this.nodes.get(idx);
    const cls = this.u32();
    const node = { cls };
    this.nodes.set(idx, node);
    this.chunks(node, readers);
    return node;
  }
  // Reads chunks until FACADE; known ones via readers[id], skippable ones skipped.
  chunks(node, readers, stopAt) {
    for (;;) {
      const id = this.u32();
      if (id === FACADE) return;
      if (stopAt && id === stopAt) { this.p -= 4; return; }
      this.log.push(`0x${id.toString(16)}`);
      if (this.v.getUint32(this.p, true) === PIKS) {
        this.p += 4; const size = this.u32(); const start = this.p;
        if (readers[id]) readers[id](this, node, size);
        this.p = start + size;
        continue;
      }
      if (!readers[id]) throw new Error(`unknown non-skippable chunk 0x${id.toString(16)} at ${this.p}`);
      readers[id](this, node);
    }
  }
}

const packDesc = (r) => { const v = r.u8(); if (v >= 3) r.p += 32; const path = r.str(); let loc = ''; if ((path.length > 0 && v >= 1) || v >= 3) loc = r.str(); return { path, loc }; };

const readers = {
  0x0304300d: (r, n) => { n.vehicle = r.ident(); },
  0x03043011: (r, n) => { n.collectors = r.nodeRef(readers); n.params = r.nodeRef(readers); n.kind = r.i32(); },
  0x0301b000: (r, n) => { const c = r.i32(); n.stock = []; for (let i = 0; i < c; i++) n.stock.push([r.ident(), r.i32()]); },
  0x0305b001: (r) => { r.str(); r.str(); r.str(); r.str(); },
  0x0305b004: (r, n) => { n.medals = [r.i32(), r.i32(), r.i32(), r.i32(), r.u32()]; },
  0x0305b008: (r) => { r.i32(); r.i32(); },
  0x0305b00d: (r) => { r.nodeRef(readers); },
  0x03059002: (r) => { r.str(); packDesc(r); packDesc(r); },
  0x03059003: (r) => { r.i32(); packDesc(r); },
  0x2e009000: (r, n) => { const v = r.i32(); if (v === 1) { n.spawn = r.u32(); n.order = r.u32(); } else if (v === 2) { n.tag = r.str(); n.order = r.u32(); } },
  0x0304301f: (r, n) => {
    n.mapInfo = r.ident(); n.mapName = r.str(); n.deco = r.ident();
    n.size = [r.i32(), r.i32(), r.i32()]; r.bool();
    const ver = r.i32(); const count = r.i32();
    n.blocks = [];
    for (let i = 0; i < count; i++) {
      const name = r.id(); const dir = r.u8(); const x = r.u8(); const y = r.u8(); const z = r.u8();
      const flags = ver >= 1 ? r.u32() : r.u8() | (r.u8() << 8);
      if (flags === 0xffffffff) { n.blocks.push({ name, dir, coord: [x - 1, y, z - 1], flags, skip: true }); continue; }
      const b = { name, dir, coord: ver >= 6 ? [x - 1, y, z - 1] : [x, y, z], flags };
      if (flags & (1 << 15)) { b.author = r.id(); r.nodeRef(readers); }
      if (ver >= 2) {
        if (flags & (1 << 19)) r.nodeRef(readers);
        if (flags & (1 << 20)) b.waypoint = r.nodeRef(readers);
        if (flags & (1 << 18)) { const c = r.i32(); for (let k = 0; k < c; k++) { r.i32(); r.i32(); const m = r.i32(); for (let j = 0; j < m; j++) r.ident(); } }
        else if (ver <= 4) { const c = r.i32(); for (let k = 0; k < c; k++) { r.i32(); r.i32(); const m = r.i32(); for (let j = 0; j < m; j++) r.ident(); } }
        if (flags & (1 << 17)) { r.id(); r.i32(); r.i32(); }
        else if (ver >= 3 && ver <= 4) { r.id(); r.i32(); r.i32(); }
      }
      n.blocks.push(b);
    }
  },
  0x0304305f: (r, n, size) => { n.freeRaw = { at: r.p, size }; },
  0x03043048: (r, n, size) => { n.bakedRaw = { at: r.p, size }; },
  0x03043040: (r, n, size) => { n.itemsRaw = { at: r.p, size }; },
};

export function readMap(file) {
  const h = new R(file);
  if (Buffer.from(file.subarray(0, 3)).toString() !== 'GBX') throw new Error('not GBX');
  h.p = 9; h.u32(); // class
  const ud = h.u32(); h.p += ud; // user data
  h.u32(); if (h.u32() !== 0) throw new Error('external refs');
  const un = h.u32(); const co = h.u32();
  const body = Buffer.from(lzo1xDecompress(file.subarray(h.p, h.p + co), un));
  const r = new R(body);
  const map = {};
  // Walk chunks up to and including the block list (0x0304301F)...
  r.chunks(map, readers, 0x0304301f);
  r.u32(); readers[0x0304301f](r, map);
  // ...then find later skippable chunks by their id followed by "PIKS".
  const find = (id) => {
    const pat = Buffer.alloc(8); pat.writeUInt32LE(id, 0); pat.writeUInt32LE(PIKS, 4);
    const at = body.indexOf(pat, r.p);
    return at < 0 ? null : { at: at + 12, size: body.readUInt32LE(at + 8) };
  };
  map.freeRaw = find(0x0304305f); map.itemsRaw = find(0x03043040); map.bakedRaw = find(0x03043048);
  // Free block positions: vec3 position + vec3 yaw/pitch/roll per free block, in block order.
  if (map.freeRaw) {
    const f = new R(body); f.p = map.freeRaw.at; f.u32(); // version
    for (const b of map.blocks ?? []) {
      if (!(b.flags & (1 << 29)) || b.skip) continue;
      if (f.p + 24 > map.freeRaw.at + map.freeRaw.size) break;
      b.pos = [f.f32(), f.f32(), f.f32()]; b.ypr = [f.f32(), f.f32(), f.f32()];
    }
  }
  return { map, log: r.log, body };
}

// Items (0x03043040): version, then an encapsulated block (size + its own
// id/node state) holding a deprecated-style node list of CGameCtnAnchoredObject.
export function readItems(body, raw) {
  if (!raw) return [];
  const r = new R(body.subarray(raw.at, raw.at + raw.size));
  const version = r.i32();
  r.u32(); // encapsulation header
  const size = r.u32();
  const e = new R(r.b.subarray(r.p, r.p + size));
  e.u32(); // list version (deprec)
  const count = e.i32();
  const items = [];
  const objReaders = {
    0x03101002: (q, n) => {
      const v = q.i32();
      n.model = q.ident();
      if (v < 2) { q.u8(); if (v === 1) q.u8(); } else n.ypr = [q.f32(), q.f32(), q.f32()];
      n.unit = [q.u8(), q.u8(), q.u8()];
      q.id();
      n.pos = [q.f32(), q.f32(), q.f32()];
      { const c = q.u32(); if (c !== 0xffffffff) { const w = { cls: c }; q.chunks(w, readers); n.waypoint = w; } } // waypoint property (deprecated node form)
      if (v >= 3 && v <= 4) q.i32();
      if (v >= 4) {
        const flags = q.u8() | (q.u8() << 8);
        if (v >= 5) n.pivot = [q.f32(), q.f32(), q.f32()];
        if (v >= 6) n.scale = q.f32();
        if (v >= 7 && (flags & 4)) packDesc(q);
        if (v >= 8) n.box = [q.f32(), q.f32(), q.f32(), q.f32(), q.f32(), q.f32()];
      }
    },
  };
  for (let i = 0; i < count; i++) {
    const cls = e.u32(); // deprecated list: class id, then the node's chunks
    if (cls === 0xffffffff) continue;
    const node = { cls };
    e.chunks(node, objReaders);
    items.push(node);
  }
  return { version, items };
}
