// Map comments: runs worker/worker.js on Node's own SQLite. Needs Node 22+.
//   node test/comments.mjs
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const A = '00000000-0000-4000-8000-000000000002'; const B = '00000000-0000-4000-8000-000000000001';
let site = () => new Response(JSON.stringify({ members: [{ accountId: A }, { accountId: B }] }));
globalThis.fetch = async (url) => { assert.equal(String(url), 'https://x.test/data/latest.json'); return site(); };

const { default: worker, Board } = await import('../worker/worker.js');
const db = new DatabaseSync(':memory:');
const ctx = { storage: { sql: { exec: (q, ...v) => { const s = db.prepare(q); const rows = s.all(...v).map((r) => ({ ...r })); return { toArray: () => rows }; } } } };
const env = { ALLOWED_ORIGINS: 'https://example.github.io', SITE_DATA: 'https://x.test/data', CLUB_CODE: 'full-speed-ahead', ADMIN_CODE: 'marshal-flag' };
let board = new Board(ctx, env);
env.BOARD = { idFromName: () => 'id', get: () => ({ fetch: (r) => board.fetch(r) }) };
const O = 'https://example.github.io'; const MAP = 'TestMap0123456789abcdefghij';
let ip = '1.1.1.1';
const req = (path, init = {}, origin = O) => worker.fetch(new Request(`https://w.test${path}`, { ...init, headers: { ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': ip } }), env);
const post = async (path, body) => { const r = await req(path, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }); return { status: r.status, cors: r.headers.get('Access-Control-Allow-Origin'), ...(await r.json()) }; };
const code = env.CLUB_CODE;
const say = (o = {}) => post('/comment', { code, me: A, map: MAP, text: 'gg', id: randomUUID(), ...o });

// Who may talk to it.
assert.equal((await req('/summary', {}, null)).status, 403);
assert.equal((await req('/summary', {}, 'https://evil.test')).status, 403);
assert.equal((await req('/nope')).status, 404);
assert.equal((await req('/comment', { method: 'OPTIONS' })).status, 204);
assert.deepEqual(await (await req('/summary')).json(), { counts: {}, latest: [] });

// The club code.
let r = await say({ code: 'nope' }); assert.equal(r.status, 401); assert.equal(r.cors, O, 'errors reach the site too');
assert.equal((await say({ code: undefined })).status, 401);
assert.deepEqual((await post('/check', { code })).admin, false);
assert.deepEqual((await post('/check', { code: env.ADMIN_CODE })).admin, true);
delete env.CLUB_CODE; assert.equal((await say()).status, 503, 'no code set up: closed, not open'); env.CLUB_CODE = code;
const adminCode = env.ADMIN_CODE; delete env.ADMIN_CODE; assert.equal((await post('/check', { code: '' })).status, 401, 'no admin code: an empty one is not admin'); env.ADMIN_CODE = adminCode;

// Posting.
const id = randomUUID();
r = await say({ id, text: '  <img src=x onerror=alert(1)>\u202e\u0000 nice\n\n\n\nrun ' });
assert.equal(r.status, 200); assert.equal(r.comment.text, '<img src=x onerror=alert(1)> nice\n\nrun'); const token = r.token; assert.match(token, /^[0-9a-f]{32}$/);
assert.equal((await say({ id })).status, 409, 'a retry does not post twice');
assert.equal((await say({ me: 'stranger' })).status, 400);
assert.equal((await say({ map: '../x' })).status, 400);
assert.equal((await say({ text: ' \n ' })).status, 400);
assert.equal((await say({ text: 'x'.repeat(501) })).status, 400);
assert.equal((await say({ text: 'x'.repeat(9000) })).status, 413);
assert.equal((await post('/comment', '{nope')).status, 400);

// Reactions: adding twice counts once.
const react = (o) => post('/react', { code, me: B, target: id, emoji: '🔥', on: true, ...o });
await react(); assert.deepEqual((await react()).reactions, { '🔥': [B] });
await react({ target: MAP, me: A });
assert.equal((await react({ emoji: '🍕' })).status, 400);
assert.equal((await react({ target: randomUUID() })).status, 400);
let t = await (await req(`/thread?map=${MAP}`)).json();
assert.deepEqual(t.reactions, { '🔥': [A] }); assert.deepEqual(t.comments[0].reactions, { '🔥': [B] });
assert.ok(!JSON.stringify(t).includes('token'), 'tokens never leave the server');
assert.deepEqual((await react({ on: false })).reactions, {});

// Deleting: the poster or the admin, nobody else.
assert.equal((await post('/delete', { code, id })).status, 403);
assert.equal((await post('/delete', { code, id, token: 'f'.repeat(32) })).status, 403);
assert.equal((await post('/delete', { code, id, token })).status, 200);
const other = randomUUID(); await say({ id: other, me: B });
assert.equal((await (await req('/summary')).json()).counts[MAP], 1);
assert.equal((await post('/delete', { code: env.ADMIN_CODE, id: other })).status, 200);
assert.deepEqual((await (await req('/summary')).json()).latest, []);

// Limits hold after the object restarts, and a broken member list locks nobody out.
ip = '2.2.2.2'; site = () => new Response('oops', { status: 500 });
board = new Board(ctx, env);
for (let i = 0; i < 6; i++) assert.equal((await say()).status, 200, 'saved member list used');
board = new Board(ctx, env);
assert.equal((await say()).status, 429);
ip = '3.3.3.3';
for (let i = 0; i < 10; i++) assert.equal((await post('/check', { code: `x${i}` })).status, 401);
assert.equal((await post('/check', { code })).status, 429, 'guessing gets locked out');

console.log('Map comments: all checks passed');
