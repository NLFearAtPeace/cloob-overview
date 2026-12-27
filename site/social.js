// Map comments and reactions, in the browser. The storage is the club's own
// Cloudflare Worker (worker/worker.js). Until config.json has its address,
// `connect()` gives null and the pages leave comments out.
//
// Comments are shown as plain text nodes: never HTML, never auto-made links,
// except [12.345] on a map, which jumps to that moment of its replay.
import { h } from './dom.js';

export const EMOJI = ['🔥', '👏', '😂', '💀', '🐐', '🎯'];
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const tokens = () => { try { return JSON.parse(store.get('commentTokens') ?? '{}'); } catch { return {}; } };

// Which club member is looking (picked in the header, kept in this browser).
export const me = { get: () => store.get('me'), set: (id) => store.set('me', id || null) };

export function connect(url) {
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) return null;
  const base = url.replace(/\/$/, '');
  async function call(path, body) {
    let res;
    try {
      res = await fetch(base + path, {
        signal: AbortSignal.timeout(10000),
        ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      });
    } catch { throw new Error('Couldn’t reach the comments. Check your connection and try again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error ? `${data.error[0].toUpperCase()}${data.error.slice(1)}.` : 'Something went wrong, try again.'); e.status = res.status; throw e; }
    return data;
  }
  let sum = null;
  return {
    summary: () => (sum ??= call('/summary').catch(() => { sum = null; return { counts: {}, latest: [] }; })),
    changed: () => { sum = null; },
    thread: (map) => call(`/thread?map=${encodeURIComponent(map)}`),
    post: (path, body) => call(path, { ...body, code: store.get('clubCode') ?? '' }),
    check: (code) => call('/check', { code }),
  };
}

const ago = (ms, now = Date.now()) => {
  const s = Math.max(0, (now - ms) / 1000);
  for (const [n, u] of [[86400, 'd'], [3600, 'h'], [60, 'min']]) if (s >= n) return s >= 30 * 86400 ? new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : `${Math.floor(s / n)} ${u} ago`;
  return 'just now';
};
export { ago };

// The comment section under a map. `moment()` (on replays) gives the time on
// the clock in ms, for the "Add this moment" button.
export function commentSection(api, map, { nameOf, avatar, members, hasReplay = false, moment = null }) {
  const list = h('ol', { class: 'comments' }, h('li', { class: 'muted' }, 'Loading comments…'));
  const bar = h('div', { class: 'reactions' });
  const count = h('span', { class: 'count' });
  const status = h('p', { class: 'form-status', role: 'status' });
  let data = { reactions: {}, comments: [] };
  const draftKey = `draft:${map}`;

  function text(s) {
    const out = []; let last = 0;
    if (hasReplay) for (const m of s.matchAll(/\[(\d{1,3}\.\d{1,3})\]/g)) {
      out.push(s.slice(last, m.index), h('a', { href: `#replay/${map}/${Math.round(Number(m[1]) * 1000)}`, title: 'Watch this moment' }, `▶ ${m[1]}`));
      last = m.index + m[0].length;
    }
    return [...out, s.slice(last)];
  }
  function reactionRow(target, reactions, always) {
    return EMOJI.filter((e) => always || reactions[e]?.length).map((e) => {
      const who = reactions[e] ?? []; const mine = who.includes(me.get());
      return h('button', {
        type: 'button', class: `react${mine ? ' on' : ''}`, 'aria-pressed': String(mine),
        title: who.length ? who.map(nameOf).join(', ') : 'Be the first', 'aria-label': `${e} ${who.length}`,
        onclick: async () => {
          if (!ready()) return;
          try {
            const r = await api.post('/react', { me: me.get(), target, emoji: e, on: !mine });
            if (target === map) data.reactions = r.reactions; else data.comments.find((c) => c.id === target).reactions = r.reactions;
            status.textContent = ''; draw();
          } catch (err) { fail(err); }
        },
      }, e, who.length ? h('span', {}, who.length) : null);
    });
  }
  function draw() {
    count.textContent = data.comments.length ? String(data.comments.length) : '';
    bar.replaceChildren(...reactionRow(map, data.reactions, true));
    if (!data.comments.length) { list.replaceChildren(h('li', { class: 'muted' }, 'No comments yet. Start the trash talk.')); return; }
    const mine = tokens();
    list.replaceChildren(...data.comments.map((c) => {
      const more = h('details', { class: 'react-more' }, h('summary', { 'aria-label': 'Add a reaction' }, '☺+'), h('div', {}, reactionRow(c.id, c.reactions, true)));
      return h('li', { class: c.who === me.get() ? 'mine' : null },
        avatar(c.who),
        h('div', { class: 'comment-body' },
          h('p', { class: 'comment-head' }, h('a', { class: 'player-link', href: `#player/${c.who}` }, nameOf(c.who)), h('time', { datetime: new Date(c.at).toISOString(), title: new Date(c.at).toLocaleString() }, ago(c.at)),
            mine[c.id] || store.get('clubAdmin') ? h('button', { type: 'button', class: 'link', onclick: () => remove(c) }, 'Delete') : null),
          h('p', { class: 'comment-text' }, text(c.text)),
          h('div', { class: 'reactions' }, reactionRow(c.id, c.reactions, false), more)));
    }));
  }
  const fail = (e) => {
    status.textContent = e.message; status.classList.add('bad');
    if (e.status === 401) { store.set('clubCode', null); store.set('clubAdmin', null); setUp(); }
  };
  async function remove(c) {
    try {
      await api.post('/delete', { id: c.id, token: tokens()[c.id] });
      data.comments = data.comments.filter((x) => x !== c); api.changed(); draw();
      status.classList.remove('bad'); status.textContent = 'Comment deleted.';
    } catch (e) { fail(e); }
  }

  const box = h('textarea', { rows: 3, maxlength: 500, 'aria-label': 'Your comment', placeholder: 'Say something about this map…' });
  box.value = store.get(draftKey) ?? '';
  box.addEventListener('input', () => store.set(draftKey, box.value || null));
  const send = h('button', { class: 'ghost-btn', type: 'submit' }, 'Post');
  let id = crypto.randomUUID();
  const form = h('form', {
    class: 'comment-form',
    onsubmit: async (e) => {
      e.preventDefault();
      if (!box.value.trim() || !ready()) return;
      send.disabled = true; status.classList.remove('bad'); status.textContent = 'Posting…';
      try {
        const r = await api.post('/comment', { me: me.get(), map, text: box.value, id });
        store.set('commentTokens', JSON.stringify({ ...tokens(), [r.comment.id]: r.token }));
        data.comments.push(r.comment); api.changed();
        id = crypto.randomUUID(); box.value = ''; store.set(draftKey, null); status.textContent = ''; draw();
      } catch (err) { if (err.status === 409) id = crypto.randomUUID(); fail(err); }
      send.disabled = false;
    },
  }, box, h('div', { class: 'row' }, send,
    moment ? h('button', { type: 'button', class: 'btn-quiet', onclick: () => { box.value += `${box.value && !/\s$/.test(box.value) ? ' ' : ''}[${(moment() / 1000).toFixed(2)}] `; box.focus(); } }, 'Add this moment') : null));

  // First time: who you are, and the club code.
  const who = h('select', { 'aria-label': 'Your name' });
  const code = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Club code', placeholder: 'Club code' });
  const join = h('form', {
    class: 'comment-form join',
    onsubmit: async (e) => {
      e.preventDefault();
      if (!who.value) { status.classList.add('bad'); status.textContent = 'Pick your name first.'; return; }
      try {
        const r = await api.check(code.value.trim());
        me.set(who.value); store.set('clubCode', code.value.trim()); store.set('clubAdmin', r.admin ? '1' : null);
        status.classList.remove('bad'); status.textContent = ''; setUp(); draw(); box.focus();
      } catch (err) { status.classList.add('bad'); status.textContent = err.message; }
    },
  }, h('p', { class: 'muted small' }, 'Pick your name and enter the club code once to join in. Ask in the club’s Discord if you don’t have it.'),
  h('div', { class: 'row' }, who, code, h('button', { class: 'ghost-btn', type: 'submit' }, 'Join in')));
  const ready = () => {
    if (me.get() && store.get('clubCode')) return true;
    status.classList.add('bad'); status.textContent = 'Pick your name and enter the club code first.'; setUp();
    return false;
  };
  function setUp() {
    const ok = Boolean(me.get() && store.get('clubCode'));
    form.hidden = !ok; join.hidden = ok;
    who.replaceChildren(h('option', { value: '' }, 'I’m…'), ...members.map((m) => h('option', { value: m.accountId, selected: m.accountId === me.get() }, m.name)));
  }
  setUp();
  api.thread(map).then((d) => { data = d; draw(); }).catch((e) => list.replaceChildren(h('li', { class: 'muted' }, e.message)));
  return h('section', { class: 'panel comment-panel', id: 'comments' },
    h('div', { class: 'panel-head' }, h('h3', {}, 'Comments ', h('small', { class: 'muted' }, '(beta) '), count), bar), list, form, join, status);
}
