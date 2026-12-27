// Reads car positions from a Trackmania 2020 .Ghost.Gbx file (or the author
// ghost embedded in a .Map.Gbx).
// Format notes from GBX.NET (BigBang1112/gbx-net): CPlugEntRecordData and
// CSceneVehicleVis.EntRecordDelta. No dependencies (zlib is built into Node).
import { inflateSync } from 'node:zlib';

// LZO1X decompressor (the GBX body compression), following lzo1x_d.ch.
// Files come from the internet, so every read and write is bounds-checked:
// a damaged or hostile file throws instead of looping or reading garbage.
export function lzo1xDecompress(src, outLen) {
  if (!(outLen > 0 && outLen <= 256 * 1024 * 1024)) throw new Error('LZO: bad output size');
  const out = new Uint8Array(outLen);
  const bad = () => { throw new Error('LZO: corrupt data'); };
  let ip = 0; let op = 0; let t; let mPos;
  const copy = (from, len) => { if (from < 0 || op + len > outLen) bad(); for (let i = 0; i < len; i++) out[op++] = out[from + i]; };
  const lits = (len) => { if (ip + len > src.length || op + len > outLen) bad(); for (let i = 0; i < len; i++) out[op++] = src[ip++]; };
  const extend = (base) => { let n = base; while (src[ip] === 0) { n += 255; ip++; } if (ip >= src.length) bad(); return n + src[ip++]; };
  const le16 = () => { const v = src[ip] | (src[ip + 1] << 8); ip += 2; return v; };

  let step = 'loop';
  if (src[0] > 17) {
    t = src[ip++] - 17;
    if (t < 4) { step = 'match_next'; } else { lits(t); step = 'first_literal_run'; }
  }
  for (;;) {
    if (ip >= src.length) bad();
    if (step === 'loop') {
      t = src[ip++];
      if (t >= 16) { step = 'match'; continue; }
      if (t === 0) t = extend(15);
      lits(t + 3);
      step = 'first_literal_run';
    }
    if (step === 'first_literal_run') {
      t = src[ip++];
      if (t >= 16) { step = 'match'; continue; }
      mPos = op - (1 + 0x0800) - (t >> 2) - (src[ip++] << 2);
      copy(mPos, 3);
      step = 'match_done';
    }
    if (step === 'match') {
      if (t >= 64) {
        mPos = op - 1 - ((t >> 2) & 7) - (src[ip++] << 3);
        copy(mPos, (t >> 5) - 1 + 2);
      } else if (t >= 32) {
        t &= 31; if (t === 0) t = extend(31);
        mPos = op - 1 - (le16() >> 2);
        copy(mPos, t + 2);
      } else if (t >= 16) {
        mPos = op - ((t & 8) << 11);
        t &= 7; if (t === 0) t = extend(7);
        mPos -= le16() >> 2;
        if (mPos === op) return out.subarray(0, op); // end of stream
        copy(mPos - 0x4000, t + 2);
      } else {
        mPos = op - 1 - (t >> 2) - (src[ip++] << 2);
        copy(mPos, 2);
      }
      step = 'match_done';
    }
    if (step === 'match_done') {
      t = src[ip - 2] & 3;
      if (t === 0) { step = 'loop'; continue; }
      step = 'match_next';
    }
    if (step === 'match_next') {
      lits(t);
      t = src[ip++];
      step = 'match';
    }
  }
}

class Reader {
  constructor(buf, pos = 0) { this.b = buf; this.p = pos; this.v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength); }
  u8() { return this.b[this.p++]; }
  i32() { const x = this.v.getInt32(this.p, true); this.p += 4; return x; }
  u32() { const x = this.v.getUint32(this.p, true); this.p += 4; return x; }
  bytes(n) { const x = this.b.subarray(this.p, this.p + n); this.p += n; return x; }
  data() { return this.bytes(this.i32()); }
}

export function readGhostPath(file) {
  const r = new Reader(file);
  if (String.fromCharCode(...r.bytes(3)) !== 'GBX') throw new Error('not a GBX file');
  r.p += 2; // version
  const flags = String.fromCharCode(...r.bytes(4));
  r.u32(); // class id
  const userData = r.u32(); r.p += userData; // user data
  r.u32(); // nodes
  if (r.u32() !== 0) throw new Error('external references not supported');
  let body;
  if (flags[2] === 'C') {
    const un = r.u32(); const co = r.u32();
    body = lzo1xDecompress(r.bytes(co), un);
    if (body.length !== un) throw new Error(`LZO: got ${body.length} of ${un} bytes`);
  } else body = file.subarray(r.p);

  // Find the CPlugEntRecordData chunk (0x0911F000) and inflate its record data.
  const id = Buffer.from([0x00, 0xf0, 0x11, 0x09]);
  // The node's class id comes first, then the chunk id (the same number).
  const twice = Buffer.concat([id, id]);
  let at = Buffer.from(body).indexOf(twice);
  if (at < 0) throw new Error('no record data chunk');
  at += 4;
  const c = new Reader(body, at + 4);
  const version = c.i32();
  if (version < 5) throw new Error(`record data version ${version} not supported`);
  const un = c.u32(); const co = c.u32();
  const rec = new Reader(inflateSync(c.bytes(co), { maxOutputLength: 64 * 1024 * 1024 }));
  if (rec.b.length !== un) throw new Error('zlib size mismatch');

  const start = rec.i32(); const end = rec.i32();
  const descs = [];
  for (let n = rec.i32(), i = 0; i < n; i++) {
    descs.push({ classId: rec.u32(), stateSize: rec.i32(), sceneUIdOffset: rec.i32(), archVer: rec.i32(), init: rec.data(), u05: rec.i32() });
  }
  for (let n = rec.i32(), i = 0; i < n; i++) { rec.i32(); rec.i32(); if (version >= 4) rec.u32(); }

  const tracks = [];
  let more = rec.u8();
  while (more) {
    const type = rec.i32(); rec.i32(); const begin = rec.i32(); const endT = rec.i32(); if (version >= 6) rec.i32();
    const desc = descs[type];
    const samples = [];
    if (version >= 11) {
      const num = rec.i32();
      if (num) {
        const size = rec.i32();
        if (num < 0 || num > 200000 || size < 0 || size > 4096 || num * size > rec.b.length) throw new Error('bad sample table');
        const times = []; for (let i = 0; i < num; i++) times.push(rec.i32());
        const rows = Array.from({ length: num }, () => new Uint8Array(size));
        for (let i = 0; i < size; i++) {
          const slice = rec.bytes(num); let acc = 0;
          for (let b = 0; b < num; b++) { acc = (acc + slice[b]) & 255; rows[b][i] = acc; }
        }
        let time = 0;
        for (let i = 0; i < num; i++) { time += times[i]; samples.push({ time, data: rows[i] }); }
      }
    } else {
      while (rec.u8()) { const time = rec.i32(); samples.push({ time, data: rec.data() }); }
    }
    more = rec.u8();
    if (version >= 2) while (rec.u8()) { rec.i32(); rec.i32(); rec.data(); }
    if (desc.classId === 0x0a018000) {
      const track = samples.filter((s) => s.data.length >= 59).map((s) => {
        const dv = new DataView(s.data.buffer, s.data.byteOffset + 47, 12);
        return { t: s.time, x: dv.getFloat32(0, true), y: dv.getFloat32(4, true), z: dv.getFloat32(8, true) };
      });
      track.begin = begin; track.end = endT;
      tracks.push(track);
    }
  }
  return { version, start, end, descs: descs.map((d) => `0x${d.classId.toString(16)}/${d.stateSize}`), tracks };
}
