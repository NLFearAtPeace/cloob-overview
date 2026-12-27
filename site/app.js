import { h, svg } from './dom.js';
import { mountCar } from './car.js';
import { mountRealCar } from './car3d.js';
import { computeHallOfFame, firstLogOf, someHidden } from './achievements.js';
import { activity, battles, bestOn, fmtTime, medalOf, phaseOf, placesOn, plain, rivalry, targets, totals } from './logic.js';
import { faceOff, rivalryPages } from './rivalry.js';
import { ago, commentSection, connect, me } from './social.js';
import { computeWrapped, defaultSeason, inTheAir } from './wrapped-data.js';
import { wrappedStory, wrappedTickets } from './wrapped.js';

// Club portal front end. Reads the JSON in ./data/ (written by scripts/merge.mjs).
// Everything is built with DOM methods and textContent (dom.js), so names,
// map names and comments can never inject HTML.

const DATA = './data';
const view = document.getElementById('view');

const state = { latest: null, seasons: [], weeks: [], cache: new Map(), comments: null };

// ---------- data -------------------------------------------------------------

class Missing extends Error {}
function getJson(path) {
  if (!state.cache.has(path)) {
    const job = fetch(`${DATA}/${path}`, { cache: 'no-cache' }).then(async (res) => {
      if (res.status === 404) throw new Missing(path);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return keepSecret(path, await res.json());
    });
    job.catch(() => state.cache.delete(path));
    state.cache.set(path, job);
  }
  return state.cache.get(path);
}

// Secret times, like in the game: the running Weekly Shorts week shows times
// for 48 hours after the maps come out, then "Unknown" until the week ends.
// The update job already hides them (scripts/secret-times.mjs, same rule);
// this covers the time until the next update after the 48-hour mark.
const SECRET_AFTER_SECONDS = 48 * 3600;
function isSecret(c, now = Date.now() / 1000) {
  if (!c || c.start == null || c.closed) return false;
  if (c.end != null && now >= c.end) return false;
  return now >= c.start + SECRET_AFTER_SECONDS;
}
function keepSecret(path, data) {
  if (path === 'weeks/index.json' && Array.isArray(data)) {
    return data.map((w) => (isSecret(w) ? { ...w, secret: true } : w));
  }
  if (!/^weeks\/\d+\.json$/.test(path) || !isSecret(data)) return data;
  return {
    ...data,
    secret: true,
    maps: (data.maps ?? []).map(({ firstLog, improvements, ...m }) => ({
      ...m,
      ...(improvements ? { improvements: Object.fromEntries(Object.entries(improvements).map(([id, i]) => [id, { n: i.n }])) } : {}),
      records: m.records == null ? m.records : m.records
        .map((r) => ({ accountId: r.accountId, time: null, worldRank: null, ...(r.clubPos ? { clubPos: r.clubPos } : {}) }))
        .sort((a, b) => a.accountId.localeCompare(b.accountId)),
    })),
  };
}

// Every stored week and season with club times (cached by getJson).
async function allCampaigns() {
  const load = (list, dir) => Promise.all(list.filter((c) => c.hasTimes !== false)
    .map((c) => getJson(`${dir}/${c.campaignId}.json`).catch(() => null)));
  const [weeks, seasons] = await Promise.all([load(state.weeks, 'weeks'), load(state.seasons, 'seasons')]);
  return { weeks: weeks.filter(Boolean), seasons: seasons.filter(Boolean) };
}


const inSeconds = () => Date.now() / 1000;
// Which maps have a replay. Weekly Shorts replays only once the week has
// ended (times are hidden till then).
async function replays() {
  const idx = await getJson('replays/index.json').catch(() => ({ weeks: [] }));
  return { weeks: (idx.weeks ?? []).filter((w) => w.kind === 'seasonal' || (w.end && w.end <= inSeconds())) };
}
const replayWeekOf = (index, uid) => index.weeks.find((w) => w.maps.some((m) => m.mapUid === uid));
const replayCards = () => getJson('replays/cards.json').catch(() => ({}));

// ---------- small pieces ------------------------------------------------------

const fmtRank = (n) => (n == null ? null : `#${Number(n).toLocaleString()}`);
const fmtDate = (sec) => (sec ? new Date(sec * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gapText = (ms) => `+${(ms / 1000).toFixed(3)}`;

function nameOf(accountId) {
  const m = state.latest.members.find((x) => x.accountId === accountId);
  return m?.name ?? state.latest.knownNames?.[accountId] ?? accountId.slice(0, 8);
}

// Each member keeps one colour everywhere: tables, replays and comments.
const COLORS = ['#27c4ff', '#ffb020', '#ff5c7a', '#2fe07f', '#c58bff', '#ff8a4c', '#f4e04d', '#ff7ad9', '#7fa8ff', '#5fe0d0'];
function colorOf(accountId) {
  const ids = Object.keys(state.latest.knownNames ?? {});
  const i = ids.indexOf(accountId);
  return COLORS[(i < 0 ? ids.length : i) % COLORS.length];
}
const avatar = (accountId) => h('span', { class: 'avatar', style: `--c: ${colorOf(accountId)}`, 'aria-hidden': 'true' }, [...nameOf(accountId)][0]?.toUpperCase() ?? '?');

// A player's name, linking to their page.
const playerLink = (accountId, withAvatar = false) =>
  h('a', { class: `player-link${accountId === me.get() ? ' me' : ''}`, href: `#player/${accountId}` }, withAvatar ? avatar(accountId) : null, h('span', {}, nameOf(accountId)));

// Lighten very dark map-name colours so they stay readable on the dark page.
function readable(hex) {
  let [r, g, b] = [...hex].map((c) => parseInt(c, 16) / 15);
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  if (lum < 0.5) {
    const k = (0.5 - lum) / (1 - lum);
    [r, g, b] = [r, g, b].map((c) => c + (1 - c) * k);
  }
  return `rgb(${[r, g, b].map((c) => Math.round(c * 255)).join(',')})`;
}

// Trackmania text formatting ($f00 colours, $o bold, $i italic, $z reset...).
function tmText(input) {
  const frag = document.createDocumentFragment();
  const str = String(input ?? '');
  let style = { color: null, bold: false, italic: false };
  let buf = '';
  const flush = () => {
    if (!buf) return;
    const span = document.createElement('span');
    span.textContent = buf;
    if (style.color) span.style.color = style.color;
    if (style.bold) span.style.fontWeight = '700';
    if (style.italic) span.style.fontStyle = 'italic';
    frag.append(span);
    buf = '';
  };
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch !== '$') { buf += ch; continue; }
    const next = str[i + 1];
    if (next === undefined) break;
    if (next === '$') { buf += '$'; i++; continue; }
    flush();
    const hex = str.slice(i + 1, i + 4);
    if (/^[0-9a-f]{3}$/i.test(hex)) {
      style = { ...style, color: readable(hex) };
      i += 3;
      continue;
    }
    const code = next.toLowerCase();
    i++;
    if (code === 'o' || code === 'b') style = { ...style, bold: true };
    else if (code === 'i') style = { ...style, italic: true };
    else if (code === 'g') style = { ...style, color: null };
    else if (code === 'z') style = { color: null, bold: false, italic: false };
    else if ('lhp'.includes(code) && str[i + 1] === '[') {
      const close = str.indexOf(']', i + 1);
      if (close !== -1) i = close;
    }
    // other codes ($s shadow, $w wide, $n narrow, $t caps...) are ignored
  }
  flush();
  return frag;
}

const MEDAL_NAMES = { author: 'Author medal', gold: 'Gold medal', silver: 'Silver medal', bronze: 'Bronze medal' };
const medalIcon = (kind) => (MEDAL_NAMES[kind]
  ? h('img', { src: `img/medals/${kind}.svg`, alt: MEDAL_NAMES[kind], title: MEDAL_NAMES[kind], class: 'medal', width: 18, height: 18 })
  : h('span', { class: 'medal none-ring', role: 'img', 'aria-label': 'No medal', title: 'No medal' }));

const none = () => h('span', { class: 'none' }, '–', h('span', { class: 'sr' }, 'no time'));
const rankBadge = (p) => h('span', { class: `rank r${p <= 3 ? p : 'x'}` }, String(p));

// A course's outline, as a small picture.
function outline(card, cls = 'outline') {
  return card?.line ? svg('svg', { viewBox: '0 0 100 60', class: cls, 'aria-hidden': 'true' }, svg('path', { d: card.line })) : null;
}

// Every table goes through here: a caption and header cells for screen
// readers, and a frame that scrolls sideways (by keyboard too) when it has to.
// Tables that fit keep their header row in view while the page scrolls.
function dataTable(caption, head, body, { cls = '' } = {}) {
  const table = h('table', { class: cls }, h('caption', { class: 'sr' }, caption),
    h('thead', {}, h('tr', {}, head.map((c) => (c instanceof Node ? c : h('th', { scope: 'col', class: c.cls, title: c.title }, c.label))))),
    h('tbody', {}, body));
  const box = h('div', { class: 'scroll', role: 'region', 'aria-label': caption }, table);
  fitted.observe(box);
  return box;
}
const fitted = new ResizeObserver((list) => {
  for (const { target } of list) {
    if (!target.isConnected) { fitted.unobserve(target); continue; }
    const fits = target.firstElementChild.scrollWidth <= target.clientWidth + 1;
    target.classList.toggle('fits', fits);
    if (fits) target.removeAttribute('tabindex'); else target.tabIndex = 0;
  }
});

const pageHead = (title, sub, ...side) => h('div', { class: 'page-head' },
  h('div', {}, h('h2', {}, title), sub ? h('p', { class: 'sub' }, sub) : null), side.filter(Boolean).length ? h('div', { class: 'row' }, side) : null);
const crumb = (href, label) => h('p', { class: 'crumb' }, h('a', { href }, `← ${label}`));

function toast(text) {
  const el = document.getElementById('toast');
  el.textContent = text; el.classList.add('on');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('on'), 2600);
}
// Share sheet on phones, copied link elsewhere.
async function share(hash, text) {
  const url = `${location.origin}${location.pathname}#${hash}`;
  if (matchMedia('(pointer: coarse)').matches && navigator.share) {
    try { await navigator.share({ text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Link copied. Paste it in Discord.'); } catch { toast(url); }
}
const shareButton = (hash, text) => h('button', { type: 'button', class: 'btn-quiet', onclick: () => share(hash, text) }, 'Share');

function picker(items, selectedId, label, onPick) {
  return h('label', { class: 'row' }, h('span', { class: 'muted' }, label),
    h('select', { onchange: (e) => onPick(e.target.value) },
      items.map((it) => h('option', { value: it.campaignId, selected: String(it.campaignId) === String(selectedId) }, it.name))));
}

// ---------- standings ----------------------------------------------------------

// Ranked list with bars. rows: { accountId, pos, value, text, cells: [..] }
function standingsTable(caption, rows, { valueLabel = 'Points', columns = [] } = {}) {
  const top = Math.max(1, ...rows.map((r) => r.value ?? 0));
  return dataTable(caption,
    [{ label: '#', cls: 'rank-col' }, { label: 'Player' }, { label: valueLabel, cls: 'bar-col' }, ...columns.map((c) => ({ ...c, cls: `num ${c.cls ?? ''}` }))],
    rows.map((r, i) => h('tr', { class: r.accountId === me.get() ? 'is-me' : null },
      h('td', { class: 'rank-col' }, rankBadge(r.pos)),
      h('th', { scope: 'row' }, playerLink(r.accountId, true)),
      h('td', { class: 'bar-col' }, h('div', { class: 'bar' },
        h('div', { class: 'bar-track' }, h('div', { class: 'bar-fill', style: `width: ${Math.max(2, ((r.value ?? 0) / top) * 100).toFixed(1)}%; --c: ${colorOf(r.accountId)}` })),
        h('b', {}, r.text), h('small', {}, i && rows[i - 1].value > r.value ? `−${(rows[i - 1].value - r.value).toLocaleString()}` : ''))),
      r.cells.map((c, k) => h('td', { class: `num ${columns[k].cls ?? ''}` }, c ?? none())))), { cls: 'standings' });
}

function campaignStandings(c, worldRank = null) {
  const sum = totals(c);
  const open = c.maps.some((m) => someHidden(m));
  const ranks = worldRank && c.standings.some((s) => worldRank.get(s.accountId) ?? s.worldRank);
  return standingsTable(`Club standings, ${c.name}`, c.standings.map((s) => {
    const t = sum.get(s.accountId) ?? { led: 0, authors: 0, improved: 0, driven: 0 };
    return {
      accountId: s.accountId, pos: s.clubPos, value: s.points, text: s.points.toLocaleString(),
      cells: [...(ranks ? [fmtRank(worldRank.get(s.accountId) ?? s.worldRank)] : []), String(t.led), ...(open ? [] : [String(t.authors)]), `${t.driven}/${c.maps.length}`, String(t.improved)],
    };
  }), {
    columns: [...(ranks ? [{ label: 'World rank' }] : []), { label: 'Maps led', title: 'Maps where they’re 1st in the club' },
      ...(open ? [] : [{ label: 'Author medals' }]), { label: 'Maps driven' },
      { label: 'Improved', title: 'Times they beat their own best, counted at each data update' }],
  });
}

// ---------- the map table --------------------------------------------------------

function memberOrder(campaign) {
  const ids = [];
  for (const s of campaign?.standings ?? []) if (!ids.includes(s.accountId)) ids.push(s.accountId);
  const rest = state.latest.members
    .map((m) => m.accountId)
    .filter((id) => !ids.includes(id))
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  return [...ids, ...rest];
}

// One player's result on a map, for any table: time and medal, then the gap to the club best.
function resultCell(map, id, { places = placesOn(map), extra = null } = {}) {
  const r = (map.records ?? []).find((x) => x.accountId === id);
  const mine = id === me.get() ? ' is-me' : '';
  if (!r) return h('td', { class: `num${mine}` }, none());
  const p = places.get(id); const best = bestOn(map);
  const cls = `num${p === 1 ? ' p1' : ''}${mine}`;
  if (r.time == null) {
    return h('td', { class: cls }, h('span', { class: 'time' }, p ? `${placeName(p)}` : 'Secret'), h('span', { class: 'wr' }, p ? 'in club' : 'time hidden', extra));
  }
  return h('td', { class: cls },
    h('span', { class: 'time' }, medalIcon(medalOf(r.time, map)), fmtTime(r.time)),
    h('span', { class: 'wr' }, p === 1 ? h('span', { class: 'lead' }, '1st') : best != null ? [p <= 3 ? `${placeName(p)} ` : '', gapText(r.time - best)] : '', extra));
}
const placeName = (p) => { const t = p % 100; return `${p}${t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][p % 10] ?? 'th'}`; };

function mapGrid(campaign, { idx, cards, counts = {} }) {
  const hasTimes = campaign.maps.some((m) => m.records);
  const mapCell = (m, tag = 'th') => h(tag, { class: 'map', scope: tag === 'th' ? 'row' : null },
    h('div', { class: 'map-cell' }, outline(cards[m.uid]),
      h('div', {}, h('a', { class: 'map-name', href: `#map/${m.uid}`, title: plain(m.name) }, tmText(m.name)),
        h('div', { class: 'map-links' },
          replayWeekOf(idx, m.uid) ? h('a', { href: `#replay/${m.uid}` }, '▶ Replay') : null,
          counts[m.uid] ? h('a', { href: `#map/${m.uid}` }, `💬 ${counts[m.uid]}`) : null))));
  if (!hasTimes) {
    return h('div', {},
      h('div', { class: 'note warn' }, 'There are no club times for this one yet. The map list is below.'),
      dataTable(`Maps, ${campaign.name}`, [{ label: 'Map', cls: 'map' }, { label: 'Author', cls: 'num' }, { label: 'Gold', cls: 'num' }],
        campaign.maps.map((m) => h('tr', {}, mapCell(m), h('td', { class: 'num' }, fmtTime(m.authorTime) ?? '–'), h('td', { class: 'num' }, fmtTime(m.goldTime) ?? '–')))));
  }
  const order = memberOrder(campaign);
  const hidden = campaign.maps.some((m) => someHidden(m));
  const ended = phaseOf(campaign) === 'ended';
  const table = dataTable(`Times on each map, ${campaign.name}`,
    [{ label: 'Map', cls: 'map' }, ...order.map((id) => h('th', { scope: 'col', class: `player num${id === me.get() ? ' is-me' : ''}` }, playerLink(id)))],
    campaign.maps.map((m) => { const places = placesOn(m); return h('tr', {}, mapCell(m), order.map((id) => resultCell(m, id, { places }))); }), { cls: 'map-table' });
  // Phones: one card per map with the players in order, instead of a wide table.
  const list = h('div', { class: 'map-cards' }, campaign.maps.map((m) => {
    const places = placesOn(m); const best = bestOn(m);
    const recs = [...(m.records ?? [])].sort((a, b) => (places.get(a.accountId) ?? 99) - (places.get(b.accountId) ?? 99));
    return h('article', { class: 'map-card' }, mapCell(m, 'div'),
      recs.length ? h('ol', {}, recs.map((r) => {
        const p = places.get(r.accountId);
        return h('li', { class: r.accountId === me.get() ? 'is-me' : null }, p ? rankBadge(p) : h('span', { class: 'rank rx' }, '?'), playerLink(r.accountId),
          h('span', { class: 'time' }, r.time == null ? 'Secret' : [medalIcon(medalOf(r.time, m)), fmtTime(r.time)]),
          h('span', { class: 'gap' }, r.time != null && best != null && r.time > best ? gapText(r.time - best) : ''));
      })) : h('p', { class: 'muted small' }, 'Nobody has a time yet.'));
  }));
  return h('div', {},
    hidden ? h('div', { class: 'note' }, ended ? 'This week has just ended. The times appear with the next data update.'
      : campaign.kind === 'weeklyshorts' ? 'Nadeo hides times while the week is running. They appear after it ends (Sunday 17:00 UTC). Until then you can still see who’s 1st, 2nd and 3rd in the club on each map.'
        : 'Some times are hidden by the map’s secret time limit.') : null,
    table, list,
    h('div', { class: 'legend' }, Object.keys(MEDAL_NAMES).map((k) => h('span', {}, medalIcon(k), MEDAL_NAMES[k].replace(' medal', ''))),
      h('span', {}, h('span', { class: 'swatch' }), 'Club best'), h('span', {}, '+0.123 is the gap to it')));
}

// ---------- home ----------------------------------------------------------------

const GOLD = '#f5c542';

function statCard(label, value, detail, color) {
  return h('div', { class: 'stat', style: `--c: ${color}` },
    h('p', { class: 'stat-label' }, label),
    h('p', { class: 'stat-value' }, value),
    h('p', { class: 'stat-detail' }, detail));
}

// Latest finished week that has club standings, and how many weeks the
// winner has won in total.
async function lastWinner() {
  let found = null; let wins = 0;
  for (const w of state.weeks.filter((x) => x.closed)) {
    let standings = w.standings;
    if (!standings && w.hasTimes) standings = (await getJson(`weeks/${w.campaignId}.json`).catch(() => null))?.standings;
    if (!standings?.length) continue;
    const top = standings.find((s) => s.clubPos === 1) ?? standings[0];
    if (!found) found = { week: w, top };
    else if (top.accountId === found.top.accountId) wins++;
  }
  return found && { ...found, wins: wins + 1 };
}


// One line of the club feed.
function feedItem(e) {
  const map = e.map ? h('a', { href: `#${e.link}` }, tmText(e.map.name)) : null;
  const text = {
    win: () => [playerLink(e.who), ' won ', h('a', { href: `#${e.link}` }, e.campaign)],
    snipe: () => [playerLink(e.who), ' took 1st on ', map, ' from ', playerLink(e.from)],
    best: () => [playerLink(e.who), ' drove ', h('b', {}, fmtTime(e.time)), ' on ', map, `, ${placeName(e.place)} in club`, e.medal !== 'no' ? [' ', medalIcon(e.medal)] : null],
    bests: () => [playerLink(e.who), ` set ${e.n} bests in `, h('a', { href: `#${e.link}` }, e.campaign)],
  }[e.type]();
  return h('li', {}, avatar(e.who), h('p', {}, text), h('time', { datetime: new Date(e.at).toISOString(), title: new Date(e.at).toLocaleString() }, ago(e.at)));
}

async function homeView() {
  const { club } = state.latest;
  const seasonId = state.latest.currentSeasonId ?? state.seasons[0]?.campaignId;
  const weekId = state.latest.currentWeekId ?? state.weeks[0]?.campaignId;
  const lastWeek = state.weeks.find((w) => w.closed && w.campaignId !== weekId);
  const [season, week, previous, winner, talk] = await Promise.all([
    seasonId ? getJson(`seasons/${seasonId}.json`).catch(() => null) : null,
    weekId ? getJson(`weeks/${weekId}.json`).catch(() => null) : null,
    lastWeek ? getJson(`weeks/${lastWeek.campaignId}.json`).catch(() => null) : null,
    lastWinner(),
    state.comments?.summary(),
  ]);

  const canvas = h('canvas', { class: 'car', role: 'img', 'aria-label': 'A race car turning on a glowing pad. Drag to spin it.' });
  const carBox = h('div', { class: 'home-car' }, canvas);
  const hero = h('section', { class: 'home-hero' },
    h('div', { class: 'home-copy' },
      h('p', { class: 'kicker' }, `CLUB ${club.id}${season ? ` · ${plain(season.name).toUpperCase()} SEASON` : ''}`),
      h('h2', { class: 'home-title' }, plain(club.name), /\bclub\b/i.test(club.name) ? null : [h('br'), h('span', {}, 'Club')]),
      h('p', { class: 'home-lede' }, `Season times, Weekly Shorts, replays and who’s on top in ${plain(club.name)}.`),
      h('div', { class: 'home-actions' },
        h('a', { class: 'btn primary', href: '#season' }, 'Season standings'),
        h('a', { class: 'btn', href: '#replays' }, 'Watch replays'))),
    carBox);

  // Stat cards
  const standings = season?.standings ?? [];
  const leader = standings[0];
  const maps = season?.maps ?? [];
  const authors = [...totals({ maps }).values()].reduce((n, t) => n + t.authors, 0);
  const drivers = state.latest.members.length;
  const phase = week && phaseOf(week);
  const stats = h('section', { class: 'stats', 'aria-label': 'Club at a glance' },
    statCard('Season leader', leader ? nameOf(leader.accountId) : '–',
      leader ? `${leader.points.toLocaleString()} pts${standings[1] ? `, ${(leader.points - standings[1].points).toLocaleString()} ahead` : ''}` : 'No standings yet', 'var(--accent)'),
    week ? statCard(`Weekly Shorts${phase === 'live' ? ' · live' : ''}`, plain(week.name),
      phase === 'live' ? `Closes ${new Date(week.end * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}` : phase === 'ended' ? 'Ended, results on the way' : `Ended ${fmtDate(week.end)}`, '#ff5c7a') : null,
    winner ? statCard(`${plain(winner.week.name)} winner`, nameOf(winner.top.accountId), plural(winner.wins, 'club win'), GOLD) : null,
    maps.length ? statCard('Author medals', h('span', {}, String(authors), h('span', { class: 'of' }, ` / ${maps.length * drivers}`)),
      `this season, all ${drivers} drivers`, 'var(--author)') : null);

  const panel = (title, link, ...body) => h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h3', {}, title), link), body);
  const table = panel('Season standings', h('a', { href: '#season' }, 'All maps'),
    standings.length ? standingsTable('Season standings', standings.map((s) => ({ accountId: s.accountId, pos: s.clubPos, value: s.points, text: s.points.toLocaleString(), cells: [] })))
      : h('p', { class: 'muted' }, 'No standings yet.'));

  const weekPanel = week && panel(plain(week.name),
    phase === 'live' ? h('span', { class: 'live' }, h('span', { class: 'dot', 'aria-hidden': 'true' }), 'LIVE') : h('span', { class: 'muted' }, phase === 'ended' ? 'Just ended' : 'Finished'),
    (week.maps ?? []).map((m) => {
      const first = [...placesOn(m)].find(([, p]) => p === 1)?.[0];
      return h('a', { class: 'map-row', href: `#map/${m.uid}` }, h('span', { class: 'map-row-name' }, tmText(m.name)),
        first ? h('span', { class: 'holder' }, avatar(first), nameOf(first)) : null);
    }),
    h('p', { class: 'small week-top' }, week.standings?.length ? [phase === 'final' ? 'Final: ' : 'Right now: ', week.standings.slice(0, 3).map((s, i) => [i ? ', ' : '', `${s.clubPos}. `, playerLink(s.accountId)]).flat(), '. ', h('a', { href: `#weekly/${week.campaignId}` }, 'Full week')] : 'Standings appear once the week ends.'));

  const feed = activity([season, week, previous].filter(Boolean), 9);
  const feedPanel = panel('Latest in the club', null, feed.length ? h('ul', { class: 'feed' }, feed.map(feedItem)) : h('p', { class: 'muted' }, 'Nothing yet. Go set a time.'));

  // Your next targets if you've picked your name, else the club's closest fights.
  const mine = me.get() && state.latest.members.some((m) => m.accountId === me.get()) ? me.get() : null;
  const near = mine ? targets(season, mine) : [];
  const fights = battles(season);
  const fightPanel = near.length
    ? panel('Your next targets', h('a', { href: `#player/${mine}` }, 'Your page'), h('ul', { class: 'fights' }, near.map((t) => h('li', {},
      h('a', { href: `#map/${t.map.uid}` }, tmText(t.map.name)), h('span', { class: 'muted' }, 'catch ', playerLink(t.rival), ` for ${placeName(t.place)}`), h('b', {}, `−${(t.gap / 1000).toFixed(3)}`)))))
    : panel('Closest fights', h('a', { href: '#rivalry' }, 'Rivalries'), fights.length ? h('ul', { class: 'fights' }, fights.map((f) => h('li', {},
      h('a', { href: `#map/${f.map.uid}` }, tmText(f.map.name)), h('span', { class: 'muted' }, playerLink(f.first), ' leads ', playerLink(f.second)), h('b', {}, gapText(f.gap))))) : h('p', { class: 'muted' }, 'No fights yet.'));

  const names = new Map([season, week, previous].filter(Boolean).flatMap((c) => c.maps.map((m) => [m.uid, m.name])));
  const talkPanel = talk?.latest.length ? panel('Latest comments', null, h('ul', { class: 'feed' }, talk.latest.map((c) => h('li', {}, avatar(c.who),
    h('p', {}, playerLink(c.who), ' on ', h('a', { href: `#map/${c.map}` }, names.has(c.map) ? tmText(names.get(c.map)) : 'a map'), h('span', { class: 'quote' }, c.text)), h('time', {}, ago(c.at)))))) : null;

  setTimeout(() => {
    const pad = mountCar(canvas, { glow: '#27c4ff', body: '#1f8bff', showCar: false });
    mountRealCar(carBox)
      .then((real) => { if (real) pad.padOnly(); })
      .catch((e) => { console.warn('3D model not shown, drawing the simple car:', e.message); pad.showCar(); });
  });
  return [hero, wrappedBanner(), stats, h('div', { class: 'home-panels' }, table, weekPanel, feedPanel, fightPanel, talkPanel)];
}

// ---------- replays --------------------------------------------------------------

async function replaysView() {
  const [idx, cards, talk] = await Promise.all([replays(), replayCards(), state.comments?.summary()]);
  const head = pageHead('Replays', 'Everyone’s best run on each map, raced side by side with the world record.');
  if (!idx.weeks.length) return [head, h('p', { class: 'muted' }, 'No replays yet.')];
  return [head, ...idx.weeks.map((w, i) => h('details', { class: 'replay-group', open: i < 3 }, h('summary', {}, h('h3', {}, w.week), h('span', { class: 'muted' }, plural(w.maps.length, 'map'))),
    h('div', { class: 'replay-grid' }, w.maps.map((m) => {
      const c = cards[m.mapUid];
      return h('a', { class: 'replay-card', href: `#replay/${m.mapUid}`, style: c ? `--c: ${colorOf(c.best.accountId)}` : null },
        outline(c, 'outline big'), h('strong', {}, tmText(m.name)),
        c ? h('span', { class: 'holder' }, avatar(c.best.accountId), `${nameOf(c.best.accountId)} ${fmtTime(c.best.time)}`) : null,
        c?.wr ? h('span', { class: 'muted small' }, c.best.time > c.wr.time ? `${gapText(c.best.time - c.wr.time)} to the world record` : 'World record holder!') : null,
        talk?.counts[m.mapUid] ? h('span', { class: 'muted small' }, `💬 ${talk.counts[m.mapUid]}`) : null);
    }))))];
}

async function replayView(uid, at) {
  const index = await replays();
  const week = replayWeekOf(index, uid);
  if (!week) return [crumb('#replays', 'All replays'), h('div', { class: 'note' }, 'There’s no replay for this map yet. Weekly Shorts replays appear after the week ends.')];
  const [data, { ghostViewer }] = await Promise.all([getJson(`replays/${uid}.json`), import('./ghosts.js')]);
  const i = week.maps.findIndex((m) => m.mapUid === uid);
  const step = (m, label) => (m ? h('a', { class: 'btn-quiet', href: `#replay/${m.mapUid}`, title: plain(m.name) }, label) : null);
  const text = `${plain(data.mapName)} replay`;
  const v = ghostViewer(data, { nameOf, colorOf, start: Number(at) || 0, onShare: (ms) => share(`replay/${uid}/${ms}`, `${text} at ${(ms / 1000).toFixed(1)} s:`) });
  // Another moment of the same replay (a link in a comment): jump, don't rebuild.
  state.seek = (ms) => { v.seek(ms); v.element.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  return [
    crumb('#replays', 'All replays'),
    pageHead(tmText(data.mapName), `${week.week}, map ${i + 1} of ${week.maps.length}`,
      step(week.maps[i - 1], '← Previous'), step(week.maps[i + 1], 'Next →'), h('a', { class: 'btn-quiet', href: `#map/${uid}` }, 'Leaderboard'), shareButton(`replay/${uid}`, text)),
    v.element,
    comments(uid, { hasReplay: true, moment: v.time }),
  ];
}

const comments = (uid, opts) => (state.comments
  ? commentSection(state.comments, uid, { nameOf, avatar, members: [...state.latest.members].sort((a, b) => a.name.localeCompare(b.name)), ...opts }) : null);

// ---------- one map -------------------------------------------------------------

async function mapView(uid) {
  const [{ weeks, seasons }, idx, cards] = await Promise.all([allCampaigns(), replays(), replayCards()]);
  const c = [...weeks, ...seasons].find((x) => x.maps.some((m) => m.uid === uid));
  if (!c) throw new Missing(uid);
  const i = c.maps.findIndex((m) => m.uid === uid); const map = c.maps[i];
  const places = placesOn(map); const best = bestOn(map); const wr = cards[uid]?.wr; const hasReplay = Boolean(replayWeekOf(idx, uid));
  const recs = [...(map.records ?? [])].sort((a, b) => (places.get(a.accountId) ?? 99) - (places.get(b.accountId) ?? 99) || nameOf(a.accountId).localeCompare(nameOf(b.accountId)));
  const missing = state.latest.members.filter((m) => !recs.some((r) => r.accountId === m.accountId));
  const slowest = best != null ? Math.max(...recs.map((r) => r.time)) : null;
  const back = c.kind === 'seasonal' ? `#season/${c.campaignId}` : `#weekly/${c.campaignId}`;
  const step = (m, label) => (m ? h('a', { class: 'btn-quiet', href: `#map/${m.uid}`, title: plain(m.name) }, label) : null);
  const leader = recs[0] && places.get(recs[0].accountId) === 1 ? recs[0] : null;

  const table = recs.length ? dataTable(`Club leaderboard on ${plain(map.name)}`,
    [{ label: '#', cls: 'rank-col' }, { label: 'Player' }, { label: 'Time', cls: 'num' }, { label: 'Gap to 1st', cls: 'bar-col' }, { label: 'Set on', cls: 'num' }, { label: 'Improved', cls: 'num', title: 'Times they beat their own best, counted at each data update' }],
    [recs.map((r) => {
      const p = places.get(r.accountId);
      return h('tr', { class: r.accountId === me.get() ? 'is-me' : null }, h('td', { class: 'rank-col' }, p ? rankBadge(p) : '?'), h('th', { scope: 'row' }, playerLink(r.accountId, true)),
        h('td', { class: 'num time' }, r.time == null ? 'Secret' : [medalIcon(medalOf(r.time, map)), fmtTime(r.time)]),
        h('td', { class: 'bar-col' }, best != null ? h('div', { class: 'bar' }, h('div', { class: 'bar-track' }, r.time > best ? h('div', { class: 'bar-fill', style: `width: ${Math.max(1, ((r.time - best) / (slowest - best || 1)) * 100).toFixed(1)}%; --c: ${colorOf(r.accountId)}` }) : null), h('b', {}, r.time > best ? gapText(r.time - best) : '1st')) : ''),
        h('td', { class: 'num muted' }, r.at ? fmtDate(Date.parse(r.at) / 1000) : '–'),
        h('td', { class: 'num' }, String(map.improvements?.[r.accountId]?.n ?? 0)));
    }), wr && best != null ? h('tr', { class: 'extra' }, h('td', { class: 'rank-col' }, '🌍'), h('th', { scope: 'row' }, `World record: ${wr.name}`), h('td', { class: 'num time' }, fmtTime(wr.time)),
      h('td', { class: 'bar-col muted' }, best > wr.time ? `Club best is ${gapText(best - wr.time)}` : 'Held by the club!'), h('td', {}), h('td', {})) : null].flat(), { cls: 'standings' }) : h('p', { class: 'muted' }, 'Nobody in the club has driven this one yet.');

  const log = c.secret ? [] : firstLogOf(map);
  const medals = [['author', map.authorTime], ['gold', map.goldTime], ['silver', map.silverTime], ['bronze', map.bronzeTime]].filter(([, t]) => t);
  return [
    crumb(back, c.name),
    h('div', { class: `map-head${cards[uid] ? '' : ' plain'}` }, outline(cards[uid], 'outline big'),
      pageHead(tmText(map.name), `${c.name}, map ${i + 1} of ${c.maps.length}`,
        hasReplay ? h('a', { class: 'ghost-btn', href: `#replay/${uid}` }, '▶ Replay') : null, step(c.maps[i - 1], '← Previous'), step(c.maps[i + 1], 'Next →'),
        shareButton(`map/${uid}`, leader?.time ? `${nameOf(leader.accountId)} leads ${plain(map.name)} with ${fmtTime(leader.time)}. Beat it:` : `${plain(map.name)}:`))),
    h('div', { class: 'legend' }, medals.map(([k, t]) => h('span', {}, medalIcon(k), fmtTime(t)))),
    table,
    missing.length && recs.length ? h('p', { class: 'muted small' }, 'Still to drive it: ', missing.map((m, k) => [k ? ', ' : '', playerLink(m.accountId)]).flat(), '.') : null,
    log.length > 1 ? h('section', {}, h('h3', {}, 'Who’s held 1st'), h('ol', { class: 'reign' }, log.map((e, k) => h('li', {}, avatar(e.accountId), playerLink(e.accountId), h('time', { class: 'muted' }, k === log.length - 1 ? `since ${fmtDate(Date.parse(e.at) / 1000)}` : fmtDate(Date.parse(e.at) / 1000)))))) : null,
    comments(uid, { hasReplay }),
  ];
}

// ---------- season and weeks ------------------------------------------------------

const extras = async () => {
  const [idx, cards, talk] = await Promise.all([replays(), replayCards(), state.comments?.summary()]);
  return { idx, cards, counts: talk?.counts ?? {} };
};

async function seasonView(id) {
  const list = state.seasons;
  if (!list.length) return [h('p', { class: 'muted' }, 'No season data yet.')];
  const selected = id ?? state.latest.currentSeasonId ?? list[0].campaignId;
  const [c, more] = await Promise.all([getJson(`seasons/${selected}.json`), extras()]);
  return [
    pageHead(c.name, `${fmtDate(c.start)}${c.end ? ` – ${fmtDate(c.end)}` : ''}`,
      h('a', { class: 'btn-quiet', href: `#wrapped/all/${c.campaignId}` }, 'Season Wrapped'),
      list.length > 1 ? picker(list, selected, 'Season', (v) => { location.hash = `#season/${v}`; }) : null),
    c.standings?.length ? [h('h3', {}, 'Club standings'), campaignStandings(c)] : [],
    h('h3', {}, 'Times on each map'), mapGrid(c, more),
  ].flat();
}

async function weeklyView(id) {
  const list = state.weeks;
  if (!list.length) return [h('p', { class: 'muted' }, 'No Weekly Shorts data yet.')];
  const selected = id ?? state.latest.currentWeekId ?? list[0].campaignId;
  const [w, more] = await Promise.all([getJson(`weeks/${selected}.json`), extras()]);
  const phase = phaseOf(w);

  // Overall world rank for the week, from trophies (available after the week
  // ends); the live one from Nadeo until then.
  const worldRank = new Map();
  for (const [acc, ranks] of Object.entries(state.latest.weeklyRanks ?? {})) {
    const r = ranks.find((x) => x.seasonUid === w.seasonUid);
    if (r?.rank) worldRank.set(acc, r.rank);
  }
  const byRank = [...worldRank.entries()].sort((a, b) => a[1] - b[1]);
  return [
    pageHead(['Weekly Shorts ', h('span', { class: 'accent' }, w.name)], `${fmtDate(w.start)}${w.end ? ` – ${fmtDate(w.end)}` : ''}${phase === 'live' ? ' · in progress' : phase === 'ended' ? ' · just ended' : ''}`,
      picker(list, selected, 'Week', (v) => { location.hash = `#weekly/${v}`; })),
    w.standings?.length ? [h('h3', {}, phase === 'final' ? 'Club standings' : 'Club standings so far'), campaignStandings(w, worldRank)]
      : byRank.length ? [h('h3', {}, 'Club standings by world rank'), dataTable('Club standings by world rank', [{ label: '#', cls: 'rank-col' }, { label: 'Player' }, { label: 'World rank', cls: 'num' }],
        byRank.map(([acc, rank], i) => h('tr', {}, h('td', { class: 'rank-col' }, rankBadge(i + 1)), h('th', { scope: 'row' }, playerLink(acc, true)), h('td', { class: 'num' }, fmtRank(rank)))))]
        : phase !== 'final' ? [h('div', { class: 'note' }, 'Standings for this week appear once it ends (Sunday 17:00 UTC).')] : [],
    h('h3', {}, 'Times on each map'), mapGrid(w, more),
  ].flat();
}

// ---------- players ---------------------------------------------------------------

const RANGES = [
  { id: 'month', label: 'Last month', since: () => Date.now() - 31 * 86400e3 },
  { id: 'quarter', label: 'Last 3 months', since: () => Date.now() - 92 * 86400e3 },
  { id: 'year', label: 'This year', since: () => Date.UTC(new Date().getUTCFullYear(), 0, 1) },
  { id: 'all', label: 'Lifetime', since: () => 0 },
];

// The last few club places as small squares, newest on the right.
const form = (places) => h('span', { class: 'form', role: 'img', 'aria-label': `Last places: ${places.join(', ')}` }, places.map((p) => h('i', { class: `r${p <= 3 ? p : 'x'}` }, String(p))));

async function playersView(rangeId) {
  const range = RANGES.find((r) => r.id === rangeId) ?? RANGES[0];
  const ranks = state.latest.weeklyRanks ?? {};
  const members = state.latest.members.map((m) => m.accountId);

  // One row per finished week. Club places come from Nadeo's weekly club
  // standings (available as soon as the week ends); overall world ranks come
  // from trackmania.io trophies, which can show up a day or more later.
  const rows = new Map();
  const row = (seasonUid, at, name) => {
    if (!rows.has(seasonUid)) rows.set(seasonUid, { seasonUid, at, name, ranks: new Map(), places: new Map() });
    return rows.get(seasonUid);
  };
  for (const w of state.weeks.filter((x) => x.closed)) {
    let standings = w.standings;
    if (!standings && w.hasTimes) standings = (await getJson(`weeks/${w.campaignId}.json`).catch(() => null))?.standings;
    if (!standings?.length) continue;
    const r = row(w.seasonUid, new Date((w.end ?? w.start) * 1000).toISOString(), w.name);
    for (const s of standings) r.places.set(s.accountId, s.clubPos);
  }
  for (const acc of members) {
    for (const t of ranks[acc] ?? []) {
      if (!t.rank) continue;
      row(t.seasonUid, t.at, null).ranks.set(acc, t.rank);
    }
  }
  // Weeks known only from trophies: club place = order of world ranks.
  for (const r of rows.values()) {
    if (r.places.size) continue;
    [...r.ranks.entries()].sort((a, b) => a[1] - b[1]).forEach(([acc], i) => r.places.set(acc, i + 1));
  }
  const since = range.since();
  const weeks = [...rows.values()]
    .filter((w) => new Date(w.at).getTime() >= since)
    .sort((a, b) => String(b.at).localeCompare(String(a.at)));

  const tabs = h('nav', { class: 'seg', 'aria-label': 'Time range' }, RANGES.map((r) =>
    h('a', { href: `#players/${r.id}`, class: r === range ? 'on' : null, 'aria-current': r === range ? 'page' : null }, r.label)));
  const parts = [pageHead('Players', 'Weekly Shorts results, week by week, and who beats whom.', h('a', { class: 'btn-quiet', href: '#rivalry' }, 'Rivalries'), tabs)];
  if (!weeks.length) return [...parts, h('p', { class: 'muted' }, `No finished weeks in this range (${range.label.toLowerCase()}).`)];

  // Leaderboard for the range.
  const board = members.map((acc) => {
    const played = weeks.filter((w) => w.places.has(acc));
    const places = played.map((w) => w.places.get(acc));
    const worldRanks = played.map((w) => w.ranks.get(acc)).filter(Boolean);
    return {
      acc,
      weeks: played.length,
      wins: places.filter((p) => p === 1).length,
      podiums: places.filter((p) => p <= 3).length,
      avg: places.length ? places.reduce((x, y) => x + y, 0) / places.length : null,
      best: worldRanks.length ? Math.min(...worldRanks) : null,
    };
  }).filter((s) => s.weeks)
    .sort((a, b) => b.wins - a.wins || b.podiums - a.podiums || a.avg - b.avg || (a.best ?? Infinity) - (b.best ?? Infinity));

  parts.push(h('h3', {}, 'Weekly Shorts leaderboard'), dataTable(`Weekly Shorts leaderboard, ${range.label.toLowerCase()}`,
    [{ label: '#', cls: 'rank-col' }, { label: 'Player' }, { label: 'Wins', cls: 'num' }, { label: 'Podiums', cls: 'num' }, { label: 'Weeks', cls: 'num' }, { label: 'Average place', cls: 'num' }, { label: 'Form', cls: 'num', title: 'Last 5 weeks, newest on the right' }, { label: 'Best world rank', cls: 'num' }],
    board.map((s, i) => h('tr', { class: s.acc === me.get() ? 'is-me' : null },
      h('td', { class: 'rank-col' }, rankBadge(i + 1)),
      h('th', { scope: 'row' }, playerLink(s.acc, true)),
      h('td', { class: 'num time' }, String(s.wins)),
      h('td', { class: 'num' }, String(s.podiums)),
      h('td', { class: 'num' }, String(s.weeks)),
      h('td', { class: 'num' }, s.avg.toFixed(1)),
      h('td', { class: 'num' }, form(weeks.filter((w) => w.places.has(s.acc)).slice(0, 5).reverse().map((w) => w.places.get(s.acc)))),
      h('td', { class: 'num' }, s.best ? fmtRank(s.best) : h('span', { class: 'muted' }, 'pending'))))),
  h('p', { class: 'muted small' }, `${plural(weeks.length, 'finished week')}, ranked by wins, then podiums, then average place.`));

  const weekInfo = new Map(state.weeks.map((w) => [w.seasonUid, w]));
  const order = board.map((s) => s.acc);

  // Who beats whom, over every shared map since the start of the range.
  const { weeks: allWeeks, seasons } = await allCampaigns();
  const pool = [...allWeeks.filter((w) => w.closed && w.end * 1000 >= since), ...seasons.filter((c) => (c.end ?? Infinity) * 1000 >= since)];
  const vs = rivalry(pool, order);
  parts.push(h('h3', {}, 'Who beats whom'), dataTable('Share of shared maps where the player in the row was faster than the player in the column',
    [{ label: 'Faster than →', cls: 'map' }, ...order.map((b) => h('th', { scope: 'col', class: 'player num' }, playerLink(b)))],
    order.map((a) => h('tr', { class: a === me.get() ? 'is-me' : null }, h('th', { scope: 'row', class: 'map' }, playerLink(a, true)), order.map((b) => {
      const x = vs.get(a).get(b);
      if (a === b) return h('td', { class: 'num same' }, '');
      if (!x.of) return h('td', { class: 'num' }, none());
      const pct = Math.round((x.won / x.of) * 100);
      return h('td', { class: 'num heat', style: `--h: ${Math.abs(pct - 50) * 0.8}%; --c: ${pct >= 50 ? '#2fe07f' : '#ff5c7a'}` },
        h('a', { href: `#rivalry/${a}/${b}`, title: `${nameOf(a)} was faster than ${nameOf(b)} on ${x.won} of ${x.of} maps` }, h('span', { class: 'time' }, `${pct}%`), h('span', { class: 'wr' }, `${x.won} of ${x.of}`)));
    }))), { cls: 'matrix' }),
  h('p', { class: 'muted small' }, 'Read across: how often the player on the left was faster, on maps both have driven. Pick a square for the full rivalry.'));

  parts.push(h('h3', {}, 'Week by week'), dataTable('Club place and world rank in each week',
    [{ label: 'Week', cls: 'map' }, ...order.map((acc) => h('th', { scope: 'col', class: 'player num' }, playerLink(acc)))],
    weeks.map((wk) => {
      const info = weekInfo.get(wk.seasonUid);
      const label = wk.name ?? info?.name ?? `Week ending ${new Date(wk.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
      return h('tr', {},
        h('th', { scope: 'row', class: 'map' }, info ? h('a', { class: 'map-name', href: `#weekly/${info.campaignId}` }, label) : label),
        order.map((acc) => {
          const place = wk.places.get(acc);
          if (!place) return h('td', { class: 'num' }, none());
          const rank = wk.ranks.get(acc);
          return h('td', { class: `num${place === 1 ? ' p1' : ''}` },
            h('span', { class: 'time' }, placeName(place)),
            h('span', { class: 'wr' }, rank ? `world ${fmtRank(rank)}` : 'rank pending'));
        }));
    })));
  return parts;
}

const replayLink = (idx) => (uid) => (replayWeekOf(idx, uid) ? h('a', { class: 'play-link', href: `#replay/${uid}`, 'aria-label': 'Watch the replay', title: 'Watch the replay' }, '▶') : null);
const recordOf = (map, acc) => (map.records ?? []).find((r) => r.accountId === acc);

async function playerView(acc) {
  const member = state.latest.members.find((m) => m.accountId === acc);
  if (!member) return [crumb('#players', 'All players'), h('div', { class: 'note warn' }, 'There’s no club member with that ID.')];
  const [all, idx, cards] = await Promise.all([allCampaigns(), replays(), replayCards()]);
  const newest = (a, b) => (b.end ?? b.start ?? 0) - (a.end ?? a.start ?? 0);
  const weeks = [...all.weeks].sort(newest); const seasons = [...all.seasons].sort(newest);
  const maps = [...weeks, ...seasons].flatMap((c) => c.maps.map((m) => ({ ...m, campaign: c })));
  const play = replayLink(idx);

  // Stats.
  const placed = weeks.filter((w) => w.closed && w.standings?.some((s) => s.accountId === acc));
  const places = placed.map((w) => w.standings.find((s) => s.accountId === acc).clubPos);
  const finished = maps.filter((m) => recordOf(m, acc));
  const sum = totals({ maps }).get(acc) ?? { led: 0, authors: 0, improved: 0 };
  const ranks = (state.latest.weeklyRanks?.[acc] ?? []).map((r) => r.rank).filter(Boolean);
  const others = state.latest.members.filter((m) => m.accountId !== acc).sort((a, b) => a.name.localeCompare(b.name));
  // Closest rival: the most even record over at least 10 shared maps.
  const score = rivalry([{ maps }], [acc, ...others.map((m) => m.accountId)]).get(acc);
  const closest = others.map((m) => ({ id: m.accountId, ...score.get(m.accountId) })).filter((x) => x.of >= 10)
    .sort((a, b) => Math.abs(a.won / a.of - 0.5) - Math.abs(b.won / b.of - 0.5) || b.of - a.of)[0];
  const near = targets(seasons[0], acc, 5);

  const parts = [
    crumb('#players', 'All players'),
    pageHead([avatar(acc), nameOf(acc)], [places.length ? ['Last weeks ', form(places.slice(0, 5).reverse())] : null].flat(), shareButton(`player/${acc}`, `${nameOf(acc)} on the club portal:`)),
    h('div', { class: 'stats' },
      statCard('Weekly wins', String(places.filter((p) => p === 1).length), `${plural(places.filter((p) => p <= 3).length, 'podium')} in ${plural(placed.length, 'finished week')}`, GOLD),
      statCard('Author medals', String(sum.authors), `on ${plural(finished.length, 'map')} driven`, '#27c4ff'),
      statCard('Maps led', String(sum.led), 'where they hold the club’s best', '#2fe07f'),
      statCard('Improvements', String(sum.improved), 'times they beat their own best', '#ff5c7a'),
      statCard('Best world rank', ranks.length ? fmtRank(Math.min(...ranks)) : '–', 'overall, in one Weekly Shorts week', '#c58bff'),
      closest ? statCard('Closest rival', h('a', { class: 'player-link', href: `#rivalry/${acc}/${closest.id}` }, nameOf(closest.id)), `${closest.won}–${closest.of - closest.won} on shared maps`, colorOf(closest.id)) : null),
  ];
  if (near.length) {
    parts.push(h('h3', {}, `Next targets in ${seasons[0].name}`), h('ul', { class: 'fights panel' }, near.map((t) => h('li', {},
      h('a', { href: `#map/${t.map.uid}` }, tmText(t.map.name)), h('span', { class: 'muted' }, 'catch ', playerLink(t.rival), ` for ${placeName(t.place)}`), h('b', {}, `−${(t.gap / 1000).toFixed(3)}`)))));
  }

  const rivals = others.map((m) => ({ id: m.accountId, ...faceOff([...weeks, ...seasons], acc, m.accountId) })).filter((x) => x.maps.length)
    .sort((x, y) => y.maps.length - x.maps.length);
  if (rivals.length) {
    parts.push(h('h3', {}, 'Rivals'), h('div', { class: 'riv-grid' }, rivals.map((x) => rivalryUi.card({ a: acc, b: x.id, ...x }))));
  }

  // Week by week.
  if (weeks.length) {
    const most = Math.max(...weeks.map((w) => w.maps.length));
    parts.push(h('h3', {}, 'Weekly Shorts'), dataTable(`${nameOf(acc)}’s Weekly Shorts results`,
      [{ label: 'Week', cls: 'map' }, { label: 'Club place', cls: 'num' }, ...Array.from({ length: most }, (_, i) => ({ label: `Map ${i + 1}`, cls: 'num' }))],
      weeks.map((w) => {
        const s = w.standings?.find((x) => x.accountId === acc);
        return h('tr', {},
          h('th', { scope: 'row', class: 'map' }, h('a', { class: 'map-name', href: `#weekly/${w.campaignId}` }, w.name), phaseOf(w) === 'live' ? h('span', { class: 'muted small' }, ' live') : null),
          h('td', { class: 'num' }, s ? [rankBadge(s.clubPos), h('span', { class: 'wr' }, `${s.points.toLocaleString()} pts`)] : none()),
          w.maps.map((m) => resultCell(m, acc, { extra: play(m.uid) })));
      })));
  }

  // Season maps.
  for (const c of seasons) {
    const s = c.standings?.find((x) => x.accountId === acc);
    parts.push(h('h3', {}, h('a', { href: `#season/${c.campaignId}` }, c.name), s ? `, ${placeName(s.clubPos)} in club with ${s.points.toLocaleString()} pts` : ''),
      h('div', { class: 'tiles' }, c.maps.map((m) => {
        const r = recordOf(m, acc); const p = placesOn(m).get(acc); const best = bestOn(m);
        return h('a', { class: `tile${p === 1 ? ' p1' : ''}${r ? '' : ' empty'}`, href: `#map/${m.uid}` }, outline(cards[m.uid]),
          h('span', { class: 'tile-name' }, tmText(m.name.startsWith(`${c.name} - `) ? `Map ${m.name.slice(c.name.length + 3)}` : m.name)),
          h('span', { class: 'time' }, r?.time ? [medalIcon(medalOf(r.time, m)), fmtTime(r.time)] : 'No time'),
          h('span', { class: 'wr' }, !r ? '' : p === 1 ? '1st' : [p ? `${placeName(p)} ` : '', best != null ? gapText(r.time - best) : '']));
      })));
  }
  return parts;
}

// ---------- rivalries -------------------------------------------------------------

const rivalryUi = rivalryPages({ nameOf, colorOf, avatar, playerLink, tmText, medalIcon, dataTable, pageHead, crumb, shareButton, plural });

async function rivalryView(a, b) {
  const [{ weeks, seasons }, idx] = await Promise.all([allCampaigns(), replays()]);
  const members = [...state.latest.members].sort((x, y) => x.name.localeCompare(y.name));
  const known = (id) => members.some((m) => m.accountId === id);
  const campaigns = [...weeks, ...seasons];
  if (known(a) && known(b) && a !== b) return rivalryUi.versus(members, campaigns, a, b, replayLink(idx));
  const mine = known(a) ? a : known(me.get()) ? me.get() : null;
  return rivalryUi.hub(members, campaigns, mine, a && b ? 'That link needs two different club members. Pick them here.' : null);
}

// ---------- hall of fame ----------------------------------------------------------

const GROUP_ICON = { Legends: '👑', 'World rank': '🌍', 'Weekly Shorts': '🏆', Snipes: '🎯', 'Season maps': '🏁' };

function fameCards(list) {
  const isoDate = (at) => (at ? fmtDate(Date.parse(at) / 1000) : '');
  const parts = [];
  for (const group of [...new Set(list.map((a) => a.group))]) {
    const items = list.filter((a) => a.group === group);
    const earned = items.filter((a) => a.earned.length); const locked = items.filter((a) => !a.earned.length);
    parts.push(h('h3', { class: 'fame-group' }, `${GROUP_ICON[group] ?? ''} ${group}`.trim()));
    if (earned.length) parts.push(h('div', { class: `fame-grid${group === 'Legends' ? ' legends' : ''}` }, earned.map((a) => h('article', { class: 'fame-card' },
      h('h4', {}, a.title), h('p', { class: 'fame-text' }, a.text),
      h('ul', { class: 'fame-who' }, a.earned.map((e) => h('li', { class: e.accountId === me.get() ? 'is-me' : null }, avatar(e.accountId),
        h('div', {}, playerLink(e.accountId), h('span', { class: 'wr' }, [isoDate(e.at), e.detail].filter(Boolean).join(' · '))))))))));
    if (locked.length) parts.push(h('details', { class: 'locked-list', open: !earned.length }, h('summary', {}, `🔒 ${locked.length} still locked`),
      h('ul', {}, locked.map((a) => h('li', {}, h('b', {}, a.title), ` ${a.text}`)))));
  }
  return parts;
}

function fameTally(list) {
  const tally = new Map();
  for (const a of list) for (const e of a.earned) tally.set(e.accountId, (tally.get(e.accountId) ?? 0) + 1);
  const top = [...tally.entries()].sort((a, b) => b[1] - a[1] || nameOf(a[0]).localeCompare(nameOf(b[0])));
  if (!top.length) return null;
  return standingsTable('Achievements earned', top.map(([accountId, n]) => ({ accountId, pos: top.findIndex(([, x]) => x === n) + 1, value: n, text: `${n} of ${list.length}`, cells: [] })), { valueLabel: 'Achievements' });
}

async function fameView(seasonKey) {
  const { weeks, seasons } = await allCampaigns();
  const hof = computeHallOfFame({ weeks, seasons, weekIndex: state.weeks, weeklyRanks: state.latest.weeklyRanks ?? {} });
  // Seasons with something to show: a seasonal campaign, or anything earned.
  const list = hof.seasons.filter((p) => p.hasCampaign || p.achievements.some((a) => a.earned.length));
  const season = list.find((p) => p.key === seasonKey) ?? list.find((p) => p.current) ?? list[0];
  const legends = [h('div', { class: 'fame-season' }, pageHead('Legends', 'The hardest ones. Earned once, kept forever.')), ...fameCards(hof.legends)];
  if (!season) return [h('h2', {}, 'Hall of Fame'), ...legends];
  const tabs = h('nav', { class: 'seg', 'aria-label': 'Season' }, list.map((p) =>
    h('a', { href: `#fame/${p.key}`, class: p === season ? 'on' : null, 'aria-current': p === season ? 'page' : null }, p.name)));
  const unlocked = season.achievements.filter((a) => a.earned.length).length;
  return [
    pageHead('Hall of Fame', `${season.name}: ${unlocked} of ${season.achievements.length} unlocked. These start again each season.`, list.length > 1 ? tabs : null),
    fameTally(season.achievements), ...fameCards(season.achievements), ...legends,
    h('p', { class: 'muted small' }, 'World ranks are each player’s overall Weekly Shorts rank for a week. Older snipes are worked out from when each best was set, so a few early ones may be missing.'),
  ];
}

// ---------- season wrapped ----------------------------------------------------------

// The way in from Home, while a season is ending or has just ended.
function wrappedBanner() {
  const s = defaultSeason(state.seasons);
  if (!inTheAir(s)) return null;
  const mine = state.latest.members.some((m) => m.accountId === me.get());
  const over = phaseOf(s) !== 'live';
  return h('a', { class: 'wr-banner', href: mine ? `#wrapped/${me.get()}/${s.campaignId}` : '#wrapped' }, h('div', { class: 'wr-chev', 'aria-hidden': 'true' }, h('i')),
    h('div', {}, h('strong', {}, `${plain(s.name)} Wrapped`), h('span', {}, over ? 'The season’s over. See how it went.' : 'The season’s nearly over. See it so far.')),
    h('b', {}, mine ? '▶ Play yours' : '▶ Play'));
}

async function wrappedView(who, seasonId) {
  const s = seasonId ? state.seasons.find((x) => String(x.campaignId) === seasonId) : defaultSeason(state.seasons);
  if (!s) { if (seasonId) throw new Missing(seasonId); return [pageHead('Season Wrapped'), h('p', { class: 'muted' }, 'No season data yet.')]; }
  const [season, { weeks }, cards] = await Promise.all([getJson(`seasons/${s.campaignId}.json`), allCampaigns(), replayCards()]);
  const data = computeWrapped({ season, weeks, weeklyRanks: state.latest.weeklyRanks ?? {}, ids: state.latest.members.map((m) => m.accountId) });
  const name = plain(season.name);
  const ctx = { nameOf, colorOf, avatar, cards, toast, me: me.get(), mine: who === me.get(), club: plain(state.latest.club.name),
    shareLink: () => share(`wrapped/${who}/${s.campaignId}`, `${nameOf(who)}’s ${name} Wrapped:`) };
  if (who && who !== 'all') {
    const m = data.members.get(who);
    if (m) return [wrappedStory(m, data, ctx)];
    if (!state.latest.members.some((x) => x.accountId === who)) throw new Missing(who);
    return [crumb(`#wrapped/all/${s.campaignId}`, 'Everyone’s Wrapped'), pageHead(`${name} Wrapped`), h('div', { class: 'note' }, `${nameOf(who)} has no times this season yet.`)];
  }
  const { club } = data;
  return [
    pageHead(`${name} Wrapped`, data.over ? 'The season in review. Pick a driver.' : `The season so far. It ends ${fmtDate(season.end)}, and these keep changing until then.`,
      state.seasons.length > 1 ? picker(state.seasons, s.campaignId, 'Season', (v) => { location.hash = `#wrapped/all/${v}`; }) : null),
    data.members.size ? wrappedTickets(data, ctx) : h('p', { class: 'muted' }, 'Nobody has a time this season yet.'),
    h('h3', {}, 'The club’s season'),
    h('div', { class: 'stats' },
      statCard('Maps driven', String(club.maps), `campaign and ${plural(data.weeks.length, 'Weekly Shorts week')}`, 'var(--accent)'),
      statCard('Author medals', String(club.authors), 'by everyone together', 'var(--author)'),
      statCard('Snipes', String(club.snipes), 'times a club 1st changed hands', '#ff5c7a'),
      club.hottest ? statCard('Most fought over', h('a', { class: 'player-link', href: `#map/${club.hottest.map.uid}` }, plain(club.hottest.map.name)), `1st changed hands ${plural(club.hottest.changes, 'time')}`, GOLD) : null),
    h('p', { class: 'muted small' }, 'Counts the season’s campaign and the finished Weekly Shorts weeks that ended in it. Snipes are worked out from when bests were set, so weeks saved without dates and some early ones are missing.'),
  ];
}

// ---------- fresh data -------------------------------------------------------------
// Updates run a few times a day, whenever GitHub gets to them, so the page says
// how old the data is rather than guessing when the next one lands.

function showAge() {
  const at = Date.parse(state.latest.generatedAt);
  const el = document.getElementById('updated');
  el.textContent = `Updated ${ago(at)}`;
  const problems = state.latest.errors?.length ?? 0;
  el.title = `${new Date(at).toLocaleString()}${problems ? `\n${plural(problems, 'problem')} in the last update:\n${state.latest.errors.join('\n')}` : ''}`;
}

let lastCheck = Date.now();
async function checkForNews() {
  showAge();
  if (document.hidden || Date.now() - lastCheck < 5 * 60e3 || Date.now() - Date.parse(state.latest.generatedAt) < 100 * 60e3) return;
  lastCheck = Date.now();
  const res = await fetch(`${DATA}/latest.json`, { cache: 'no-cache' }).catch(() => null);
  const fresh = res?.ok ? await res.json().catch(() => null) : null;
  // Offered, never forced: a reload would drop a running replay or a half-written comment.
  if (fresh && fresh.generatedAt !== state.latest.generatedAt) document.getElementById('news').hidden = false;
}
async function showNews() {
  document.getElementById('news').hidden = true;
  state.cache.clear(); state.comments?.changed();
  await loadData().catch(() => {});
  render({ keepScroll: true });
}

// ---------- routing -------------------------------------------------------------

const VIEWS = {
  home: [homeView, 'Home'], season: [seasonView, 'Season'], weekly: [weeklyView, 'Weekly Shorts'], replays: [replaysView, 'Replays'],
  replay: [replayView, 'Replay', 'replays'], map: [mapView, 'Map'], players: [playersView, 'Players'], player: [playerView, 'Player', 'players'], rivalry: [rivalryView, 'Rivalries', 'players'], fame: [fameView, 'Hall of Fame'], wrapped: [wrappedView, 'Season Wrapped', 'season'],
};
const scrolls = new Map(); // where each page was left, for the Back button
let renders = 0; let here = null; let clicked = false;

function route() {
  const [raw, id, extra] = location.hash.replace(/^#/, '').split('/');
  // Head to heads used to be part of the player page: old links still work.
  if (raw === 'player' && extra) return { tab: 'rivalry', id, extra, hash: location.hash };
  return { tab: Object.hasOwn(VIEWS, raw) ? raw : 'home', id, extra, hash: location.hash };
}

async function render({ keepScroll = false } = {}) {
  const run = ++renders;
  const from = here; const to = route(); here = to;
  const viaLink = clicked; clicked = false;
  if (from) scrolls.set(from.hash, window.scrollY);
  // Another moment of the replay that's already open.
  if (from && !keepScroll && to.tab === 'replay' && from.tab === 'replay' && to.id === from.id && state.seek && view.querySelector('.ghost-viewer')) { state.seek(Number(to.extra) || 0); return; }
  const [make, title, navTab = to.tab] = VIEWS[to.tab];
  for (const a of document.querySelectorAll('.tabs a')) {
    const on = a.dataset.tab === navTab;
    a.classList.toggle('active', on);
    if (on) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } else a.removeAttribute('aria-current');
  }
  // Same page with another choice (week, range, rival): stay where you are.
  const samePage = keepScroll || (from?.tab === to.tab && (['season', 'weekly', 'players', 'fame', 'replay'].includes(to.tab) || from.id === to.id));
  view.setAttribute('aria-busy', 'true');
  const slow = setTimeout(() => { if (run === renders && !samePage) view.replaceChildren(h('div', { class: 'loading', role: 'status' }, h('span', { class: 'sr' }, 'Loading…'))); }, 200);
  let parts;
  try {
    parts = await make(to.id, to.extra);
  } catch (e) {
    parts = e instanceof Missing
      ? [h('h2', {}, 'Not found'), h('p', {}, 'That page isn’t in the club’s history. It may be an old link.'), h('p', {}, h('a', { href: '#home' }, 'Go to Home'))]
      : [h('div', { class: 'note warn' }, 'Couldn’t load this page. Check your connection, then try again.'), h('button', { class: 'ghost-btn', type: 'button', onclick: () => render() }, 'Try again')];
    if (!(e instanceof Missing)) console.error(e);
  }
  clearTimeout(slow);
  if (run !== renders) return; // another page was opened meanwhile
  const label = view.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
  if (to.tab !== 'replay') state.seek = null;
  view.replaceChildren(...parts.flat().filter((p) => p != null && p !== false));
  view.removeAttribute('aria-busy');
  const heading = view.querySelector('h2');
  const name = heading && to.tab !== 'home' ? [...heading.childNodes].filter((n) => !n.classList?.contains('avatar')).map((n) => n.textContent).join('') : title;
  document.title = `${name} · ${state.latest.club.name}`;
  if (samePage) {
    if (label) view.querySelector(`a[href="${CSS.escape(label)}"]`)?.focus({ preventScroll: true });
    return;
  }
  window.scrollTo(0, viaLink ? 0 : scrolls.get(to.hash) ?? 0);
  if (from && heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
}

async function loadData() {
  const [latest, seasons, weeks, config] = await Promise.all([
    getJson('latest.json'), getJson('seasons/index.json').catch(() => []), getJson('weeks/index.json').catch(() => []), getJson('site-config.json').catch(() => ({}))]);
  Object.assign(state, { latest, seasons, weeks });
  state.comments ??= connect(config.commentsApi);
  document.getElementById('club-name').textContent = latest.club.name;
  document.getElementById('club-tag').replaceChildren(tmText(latest.club.tag ? `[${latest.club.tag}]` : ''));
  const who = document.getElementById('me');
  who.replaceChildren(h('option', { value: '' }, 'Who are you?'), ...[...latest.members].sort((a, b) => a.name.localeCompare(b.name)).map((m) => h('option', { value: m.accountId, selected: m.accountId === me.get() }, m.name)));
  who.hidden = false;
  showAge();
}

async function start() {
  // On Home the car starts downloading right away, alongside the data.
  if (route().tab === 'home') import('./carmodel.js').then((m) => m.loadCarModel()).catch(() => {});
  try {
    await loadData();
  } catch (e) {
    view.replaceChildren(...(e instanceof Missing ? [h('p', { class: 'muted' }, 'No data yet. It appears after the first update (see docs/SETUP.md).')]
      : [h('div', { class: 'note warn' }, 'Couldn’t reach the club’s data.'), h('button', { class: 'ghost-btn', type: 'button', onclick: () => location.reload() }, 'Try again')]));
    return;
  }
  history.scrollRestoration = 'manual';
  document.addEventListener('click', (e) => { if (e.target.closest?.('a[href^="#"]')) clicked = true; });
  document.getElementById('me').addEventListener('change', (e) => { me.set(e.target.value); render({ keepScroll: true }); });
  document.getElementById('news').addEventListener('click', showNews);
  window.addEventListener('hashchange', () => render());
  render();
  setInterval(checkForNews, 60e3);
}

start();
