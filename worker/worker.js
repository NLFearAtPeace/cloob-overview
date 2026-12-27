// Map comments and reactions: a Cloudflare Worker with one Durable Object
// (SQLite), deployed by .github/workflows/worker.yml.
//
//   GET  /thread?map=<uid>   comments and reactions on one map
//   GET  /summary            comments per map, and the latest few
//   POST /comment            { code, me, map, text, id }        -> { comment, token }
//   POST /delete             { code, id, token }
//   POST /react              { code, me, target, emoji, on }    target: map uid or comment id
//   POST /check              { code }                           is the club code right?
//
// Reading is open to the portal's site. Writing needs the club code, which
// the club shares privately; it is never in the repo or on the site. There
// are no logins, so anyone with the code can post under any member's name.
// A comment can be deleted by whoever posted it (a random token only their
// browser has; just its hash is kept here) or with the admin code.
// Nothing about visitors is stored except a hashed IP for the rate limits,
// for up to a day.

export const EMOJI = ['🔥', '👏', '😂', '💀', '🐐', '🎯'];
const MAX_BODY = 4096;
const MAX_TEXT = 500;
const PER_THREAD = 300;           // comments kept on one map
const TOTAL = 20000;              // comments kept in all
const LIMITS = {                  // [how many, seconds]
  wrong: [10, 900], post: [6, 60], postDay: [100, 86400], react: [60, 60], allDay: [2000, 86400],
};
const MAP = /^[A-Za-z0-9_]{20,40}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const allowed = (origin, env) => Boolean(origin) && String(env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).includes(origin);
const cors = (origin) => ({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' });
const json = (data, status, origin) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(origin ? cors(origin) : {}) } });
class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }

const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))];
const hex = (bytes) => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
// Compares hashes, always over their full length, so timing says nothing.
async function same(a, b) {
  const [x, y] = await Promise.all([sha(String(a)), sha(String(b))]);
  return x.reduce((d, v, i) => d | (v ^ y[i]), 0) === 0;
}

// Plain text only: no control or text-direction characters, few blank lines.
export function cleanText(s) {
  if (typeof s !== 'string') return '';
  return s.normalize('NFC').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');
    if (!allowed(origin, env)) return json({ error: 'not allowed' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    try {
      return await env.BOARD.get(env.BOARD.idFromName('club')).fetch(request);
    } catch {
      return json({ error: 'comments are having trouble, try again later' }, 500, origin);
    }
  },
};

export class Board {
  constructor(ctx, env) {
    this.ctx = ctx; this.env = env;
    this.members = { ids: null, at: 0 };
    this.sql = (q, ...v) => ctx.storage.sql.exec(q, ...v).toArray();
    this.sql('CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, map TEXT NOT NULL, who TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, token TEXT NOT NULL)');
    this.sql('CREATE INDEX IF NOT EXISTS by_map ON comments (map, at)');
    this.sql('CREATE TABLE IF NOT EXISTS reactions (target TEXT NOT NULL, who TEXT NOT NULL, emoji TEXT NOT NULL, PRIMARY KEY (target, who, emoji))');
    this.sql('CREATE TABLE IF NOT EXISTS hits (k TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)');
    this.sql('CREATE TABLE IF NOT EXISTS kept (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  }

  async fetch(request) {
    const origin = request.headers.get('Origin');
    const url = new URL(request.url);
    try {
      if (request.method === 'GET') {
        if (url.pathname === '/summary') return json(this.summary(), 200, origin);
        if (url.pathname === '/thread') return json(this.thread(url.searchParams.get('map')), 200, origin);
        throw new Refused(404, 'not found');
      }
      const act = { '/comment': 'comment', '/delete': 'remove', '/react': 'react', '/check': 'check' }[url.pathname];
      if (request.method !== 'POST' || !act) throw new Refused(404, 'not found');
      const ip = hex(await sha(`ip:${request.headers.get('CF-Connecting-IP') ?? '?'}`)).slice(0, 24);
      const body = await this.body(request);
      const role = await this.role(body.code, ip);
      return json(await this[act](body, role, ip), 200, origin);
    } catch (e) {
      if (e instanceof Refused) return json({ error: e.message }, e.status, origin);
      console.error(e.message);
      return json({ error: 'comments are having trouble, try again later' }, 500, origin);
    }
  }

  async body(request) {
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY) throw new Refused(413, 'too long');
    const reader = request.body?.getReader(); const parts = []; let size = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { reader.cancel(); throw new Refused(413, 'too long'); }
      parts.push(value);
    }
    const all = new Uint8Array(size); let o = 0;
    for (const p of parts) { all.set(p, o); o += p.byteLength; }
    try {
      const data = JSON.parse(new TextDecoder().decode(all));
      if (data && typeof data === 'object' && !Array.isArray(data)) return data;
    } catch { /* below */ }
    throw new Refused(400, 'not JSON');
  }

  // Counts one use of `k` and refuses past the limit. Kept in the database,
  // so it survives the object going to sleep.
  hit(k, [max, seconds], message = 'slow down a little, then try again') {
    const now = Math.floor(Date.now() / 1000);
    this.sql('DELETE FROM hits WHERE until <= ?', now);
    this.sql('INSERT INTO hits (k, n, until) VALUES (?, 1, ?) ON CONFLICT (k) DO UPDATE SET n = n + 1', k, now + seconds);
    if (this.sql('SELECT n FROM hits WHERE k = ?', k)[0].n > max) throw new Refused(429, message);
  }

  async role(code, ip) {
    if (!this.env.CLUB_CODE) throw new Refused(503, 'comments aren’t set up yet');
    const tries = this.sql('SELECT n FROM hits WHERE k = ? AND until > ?', `wrong:${ip}`, Math.floor(Date.now() / 1000))[0]?.n ?? 0;
    if (tries >= LIMITS.wrong[0]) throw new Refused(429, 'too many wrong codes, try again in 15 minutes');
    const given = typeof code === 'string' ? code.trim() : '';
    const [member, admin] = await Promise.all([same(given, this.env.CLUB_CODE), same(given, this.env.ADMIN_CODE ?? '')]);
    if (admin && this.env.ADMIN_CODE) return 'admin';
    if (member) return 'member';
    this.hit(`wrong:${ip}`, LIMITS.wrong);
    throw new Refused(401, 'that club code isn’t right');
  }

  // The club's account IDs, from the portal's own data. The last good list is
  // kept, so a failed or empty fetch doesn't lock everyone out.
  async isMember(id) {
    if (!this.members.ids || Date.now() - this.members.at > 30 * 60e3) {
      try {
        const res = await fetch(`${this.env.SITE_DATA}/latest.json`, { cf: { cacheTtl: 600 } });
        const ids = res.ok ? ((await res.json()).members ?? []).map((m) => m.accountId) : [];
        if (ids.length) {
          this.members = { ids, at: Date.now() };
          this.sql('INSERT INTO kept (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v', 'members', JSON.stringify(ids));
        }
      } catch { /* use the saved list */ }
      this.members.ids ??= JSON.parse(this.sql('SELECT v FROM kept WHERE k = ?', 'members')[0]?.v ?? '[]');
    }
    return typeof id === 'string' && this.members.ids.includes(id);
  }

  reactionsOf(targets) {
    const out = {};
    for (const t of targets) {
      for (const r of this.sql('SELECT who, emoji FROM reactions WHERE target = ?', t)) ((out[t] ??= {})[r.emoji] ??= []).push(r.who);
    }
    return out;
  }

  thread(map) {
    if (!MAP.test(map ?? '')) throw new Refused(400, 'unknown map');
    const comments = this.sql('SELECT id, who, text, at FROM comments WHERE map = ? ORDER BY at, id', map);
    const re = this.reactionsOf([map, ...comments.map((c) => c.id)]);
    return { reactions: re[map] ?? {}, comments: comments.map((c) => ({ ...c, reactions: re[c.id] ?? {} })) };
  }

  summary() {
    return {
      counts: Object.fromEntries(this.sql('SELECT map, COUNT(*) AS n FROM comments GROUP BY map').map((r) => [r.map, r.n])),
      latest: this.sql('SELECT id, map, who, text, at FROM comments ORDER BY at DESC, id LIMIT 6'),
    };
  }

  check(body, role) { return { ok: true, admin: role === 'admin' }; }

  async comment(body, role, ip) {
    const text = cleanText(body.text);
    if (!text) throw new Refused(400, 'write something first');
    if ([...text].length > MAX_TEXT) throw new Refused(400, `keep it under ${MAX_TEXT} characters`);
    if (!MAP.test(body.map ?? '') || !ID.test(body.id ?? '')) throw new Refused(400, 'unknown map');
    if (!(await this.isMember(body.me))) throw new Refused(400, 'pick your name from the club list');
    if (this.sql('SELECT 1 FROM comments WHERE id = ?', body.id).length) throw new Refused(409, 'already posted');
    this.hit(`post:${ip}`, LIMITS.post); this.hit(`day:${ip}`, LIMITS.postDay); this.hit('all', LIMITS.allDay);
    if (this.sql('SELECT COUNT(*) AS n FROM comments WHERE map = ?', body.map)[0].n >= PER_THREAD
      || this.sql('SELECT COUNT(*) AS n FROM comments')[0].n >= TOTAL) throw new Refused(409, 'this thread is full');
    const token = hex([...crypto.getRandomValues(new Uint8Array(16))]);
    const at = Date.now();
    this.sql('INSERT INTO comments (id, map, who, text, at, token) VALUES (?, ?, ?, ?, ?, ?)', body.id, body.map, body.me, text, at, hex(await sha(token)));
    return { comment: { id: body.id, who: body.me, text, at, reactions: {} }, token };
  }

  async remove(body, role) {
    const row = this.sql('SELECT token FROM comments WHERE id = ?', String(body.id ?? ''))[0];
    if (!row) return { ok: true };
    if (role !== 'admin' && !(await same(hex(await sha(String(body.token ?? ''))), row.token))) throw new Refused(403, 'only the person who posted it can delete it');
    this.sql('DELETE FROM reactions WHERE target = ?', body.id);
    this.sql('DELETE FROM comments WHERE id = ?', body.id);
    return { ok: true };
  }

  async react(body, role, ip) {
    const target = String(body.target ?? '');
    if (!EMOJI.includes(body.emoji)) throw new Refused(400, 'unknown reaction');
    if (!(await this.isMember(body.me))) throw new Refused(400, 'pick your name from the club list');
    if (!MAP.test(target) && !(ID.test(target) && this.sql('SELECT 1 FROM comments WHERE id = ?', target).length)) throw new Refused(400, 'nothing to react to');
    this.hit(`react:${ip}`, LIMITS.react); this.hit('all', LIMITS.allDay);
    if (body.on) this.sql('INSERT OR IGNORE INTO reactions (target, who, emoji) VALUES (?, ?, ?)', target, body.me, body.emoji);
    else this.sql('DELETE FROM reactions WHERE target = ? AND who = ? AND emoji = ?', target, body.me, body.emoji);
    return { reactions: this.reactionsOf([target])[target] ?? {} };
  }
}
