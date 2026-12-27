// Rivalry pages: any two members head to head. The first half is pure rules
// (tested by test/portal.mjs), the second half builds the pages.
import { firstLogOf } from './achievements.js';
import { h } from './dom.js';
import { fmtTime, medalOf, phaseOf, placesOn } from './logic.js';

// ---------- rules -------------------------------------------------------------

const median = (list) => {
  const s = [...list].sort((x, y) => x - y); const n = s.length;
  return n ? (s[(n - 1) >> 1] + s[n >> 1]) / 2 : null;
};
const tally = (list, value) => {
  const out = { a: 0, b: 0, tied: 0 };
  for (const x of list) { const v = value(x); if (v < 0) out.a++; else if (v > 0) out.b++; else out.tied++; }
  return out;
};
const endOf = (c) => c.end ?? c.start ?? 0;

const MIN_MAPS = 2; // shared maps before a week says anything about pace
const SPAN = 4; // weeks compared for the trend, against as many before
const MOVED = 0.5; // percentage points before it counts as a trend
const STALE = 35 * 86400; // no trend if they last met longer ago than this

// Who's gaining: the typical gap in their latest shared weeks against the
// weeks just before. Gaps count, not wins, so someone who still loses every
// map but by less and less shows up. Null when they haven't met enough.
function trendOf(weeks, latestEnd) {
  const n = Math.min(SPAN, Math.floor(weeks.length / 2));
  if (n < 2 || latestEnd - endOf(weeks.at(-1).week) > STALE) return null;
  const now = median(weeks.slice(-n).map((w) => w.pct));
  const before = median(weeks.slice(-2 * n, -n).map((w) => w.pct));
  const who = now - before >= MOVED ? 'a' : before - now >= MOVED ? 'b' : null;
  const lead = who === 'b' ? -now : now; const led = who === 'b' ? -before : before;
  return { n, now, before, who, kind: !who ? 'steady' : lead <= 0 ? 'closing' : led <= 0 ? 'passed' : 'away' };
}

// Everything between two members. `gap` is a's time minus b's (ms, so below
// zero means a was faster); `pct` is how much faster a was, in % of the time.
export function faceOff(campaigns, a, b) {
  const on = (m, id) => (m.records ?? []).find((r) => r.accountId === id);
  const sorted = [...campaigns].sort((x, y) => endOf(y) - endOf(x));
  const maps = []; const weeks = []; const took = { a: 0, b: 0 }; let live = null;
  for (const c of sorted) {
    const shared = [];
    for (const map of c.maps ?? []) {
      const ta = on(map, a)?.time; const tb = on(map, b)?.time;
      if (ta != null && tb != null) shared.push({ map, campaign: c, ta, tb, gap: ta - tb, pct: ((tb - ta) / Math.min(ta, tb)) * 100 });
      firstLogOf(map).forEach((e, i, log) => {
        if (!i) return;
        if (e.accountId === a && log[i - 1].accountId === b) took.a++;
        if (e.accountId === b && log[i - 1].accountId === a) took.b++;
      });
    }
    maps.push(...shared);
    if (c.kind === 'seasonal') continue;
    if (c.closed) {
      const place = (id) => c.standings?.find((s) => s.accountId === id)?.clubPos ?? null;
      const pa = place(a); const pb = place(b);
      if (shared.length || (pa && pb)) {
        weeks.unshift({ week: c, pa, pb, n: shared.length, score: tally(shared, (x) => x.gap), pct: median(shared.map((x) => x.pct)) });
      }
    } else if (!live && phaseOf(c) === 'live') {
      // Places are known even while the times are secret.
      const both = c.maps.map((m) => placesOn(m)).filter((p) => p.has(a) && p.has(b));
      if (both.length) live = { week: c, n: both.length, score: tally(both, (p) => p.get(a) - p.get(b)) };
    }
  }
  const placed = weeks.filter((w) => w.pa && w.pb);
  // Who's placed higher in every one of the latest weeks, and for how many.
  let run = null;
  for (const w of [...placed].reverse()) {
    const who = w.pa < w.pb ? 'a' : w.pb < w.pa ? 'b' : null;
    if (!who || (run && run.who !== who)) break;
    run = { who, n: (run?.n ?? 0) + 1 };
  }
  const paced = weeks.filter((w) => w.n >= MIN_MAPS);
  const latestEnd = Math.max(0, ...campaigns.filter((c) => c.kind !== 'seasonal' && c.closed).map(endOf));
  const score = tally(maps, (x) => x.gap);
  const decided = score.a + score.b;
  return {
    maps, score, share: decided ? score.a / decided : 0.5,
    weeks, paced, weekScore: tally(placed, (w) => w.pa - w.pb), run, took, live,
    authors: { a: maps.filter((x) => medalOf(x.ta, x.map) === 'author').length, b: maps.filter((x) => medalOf(x.tb, x.map) === 'author').length },
    trend: trendOf(paced, latestEnd),
  };
}

// Every pair of members, most even first; pairs with few shared maps last.
export function allRivalries(campaigns, ids, enough = 10) {
  const out = [];
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => out.push({ a, b, ...faceOff(campaigns, a, b) })));
  return out.sort((x, y) => (y.maps.length >= enough) - (x.maps.length >= enough)
    || Math.abs(x.share - 0.5) - Math.abs(y.share - 0.5) || y.maps.length - x.maps.length);
}

// ---------- words -------------------------------------------------------------

const pctText = (p) => `${Math.abs(p).toFixed(1)}%`;

function headline(f, A, B) {
  if (!f.maps.length) return 'They haven’t both driven the same map yet.';
  if (f.maps.length < 5) return 'Only just getting started.';
  const ahead = f.share >= 0.5 ? A : B; const s = Math.max(f.share, 1 - f.share);
  if (s < 0.55) return 'Too close to call.';
  if (s < 0.7) return `${ahead} has the edge.`;
  if (s < 0.9) return `${ahead} is well on top.`;
  return `${ahead} owns this one.`;
}

function trendTitle(t, A, B) {
  if (!t) return null;
  const who = t.who === 'a' ? A : B;
  return { steady: 'Holding steady', closing: `${who} is closing in`, passed: `${who} has taken over`, away: `${who} is pulling away` }[t.kind];
}

function trendText(t, A, B) {
  if (!t) return 'They need at least 4 recent weeks together before a trend shows.';
  const pace = (p) => (Math.abs(p) < 0.05 ? 'dead level' : `${p > 0 ? A : B} ${pctText(p)} faster`);
  return `Typical gap over their last ${t.n} weeks: ${pace(t.now)}. In the ${t.n} before: ${pace(t.before)}.`;
}

// ---------- pages ---------------------------------------------------------------

// `ui` holds the site's shared pieces (names, colours, tables), from app.js.
export function rivalryPages(ui) {
  const { nameOf, colorOf, avatar, playerLink, tmText, medalIcon, dataTable, pageHead, crumb, shareButton, plural } = ui;
  const pair = (a, b) => `--a: ${colorOf(a)}; --b: ${colorOf(b)}`;

  function pickers(members, a, b) {
    const sel = (label, value, other) => h('select', { 'aria-label': label },
      h('option', { value: '' }, 'Pick a player…'), members.map((m) => h('option', { value: m.accountId, selected: m.accountId === value, disabled: m.accountId === other }, m.name)));
    const one = sel('First player', a, b); const two = sel('Second player', b, a);
    const go = () => {
      for (const [s, o] of [[one, two], [two, one]]) for (const opt of s.options) opt.disabled = Boolean(opt.value) && opt.value === o.value;
      if (one.value && two.value) location.hash = `#rivalry/${one.value}/${two.value}`;
    };
    one.addEventListener('change', go); two.addEventListener('change', go);
    return h('div', { class: 'row riv-pick' }, one, h('span', { class: 'riv-vs' }, 'vs'), two,
      a && b ? h('a', { class: 'btn-quiet', href: `#rivalry/${b}/${a}`, title: 'Swap sides' }, 'Swap') : null);
  }

  const splitBar = (f) => h('div', { class: 'riv-split', 'aria-hidden': 'true' },
    f.score.a + f.score.b ? [h('i', { style: `flex-grow: ${f.score.a}; background: var(--a)` }), h('i', { style: `flex-grow: ${f.score.b}; background: var(--b)` })] : null);

  function card(x) {
    const [A, B] = [nameOf(x.a), nameOf(x.b)];
    return h('a', { class: 'riv-card', href: `#rivalry/${x.a}/${x.b}`, style: pair(x.a, x.b) },
      h('span', { class: 'riv-names' }, h('span', {}, avatar(x.a), h('span', {}, A)), h('span', { class: 'sr' }, ' against '), h('span', {}, h('span', {}, B), avatar(x.b))),
      h('span', { class: 'riv-nums' }, h('b', {}, String(x.score.a)), h('span', { class: 'muted small' }, plural(x.maps.length, 'shared map')), h('b', {}, String(x.score.b))),
      splitBar(x),
      h('span', { class: 'small riv-note' }, trendTitle(x.trend, A, B) ?? headline(x, A, B).replace(/\.$/, '')));
  }

  function hub(members, campaigns, mine, note) {
    const all = allRivalries(campaigns, members.map((m) => m.accountId));
    // Your own cards always have you on the left.
    const yours = !mine ? [] : all.filter((x) => x.a === mine || x.b === mine)
      .map((x) => (x.a === mine ? x : { a: mine, b: x.a, ...faceOff(campaigns, mine, x.a) }));
    const rest = all.filter((x) => !mine || (x.a !== mine && x.b !== mine));
    const cards = (list) => h('div', { class: 'riv-grid' }, list.map(card));
    return [crumb('#players', 'All players'),
      pageHead('Rivalries', 'Pick any two players to see who’s faster, who’s gaining and their closest maps.', pickers(members, mine, null)),
      note ? h('div', { class: 'note warn' }, note) : null,
      yours.length ? [h('h3', {}, 'Your rivalries'), cards(yours)] : null,
      rest.length ? [h('h3', {}, yours.length ? 'Everyone else' : 'Closest first'), cards(rest)] : null,
      h('p', { class: 'muted small' }, 'The numbers are maps where each player was faster, counting maps both have driven.')].flat();
  }

  // Both players' numbers on either side of a label.
  function tape(rows) {
    return h('dl', { class: 'riv-tape' }, rows.filter(Boolean).map(({ label, a, b, note }) => h('div', {},
      h('dt', {}, label, note ? h('span', { class: 'muted small' }, note) : null),
      h('dd', { class: a > b ? 'up' : null }, a.toLocaleString()), h('dd', { class: b > a ? 'up' : null }, b.toLocaleString()),
      h('div', { class: 'riv-split', 'aria-hidden': 'true' }, a + b ? [h('i', { style: `flex-grow: ${a}; background: var(--a)` }), h('i', { style: `flex-grow: ${b}; background: var(--b)` })] : null))));
  }

  // One bar per week, up when A was typically faster and down when B was.
  function trendChart(f, A, B) {
    const weeks = f.paced.slice(-16);
    // One freak week shouldn't flatten the rest: longer bars are cut and labelled.
    const sizes = weeks.map((w) => Math.abs(w.pct));
    const top = Math.max(1, Math.min(Math.max(...sizes), 2.5 * median(sizes)));
    const recent = f.trend ? weeks.length - f.trend.n : 0;
    const read = h('p', { class: 'riv-read', 'aria-live': 'polite' });
    const say = (w) => (Math.abs(w.pct) < 0.05 ? 'dead level' : `${w.pct > 0 ? A : B} typically ${pctText(w.pct)} faster`);
    const cols = weeks.map((w, i) => {
      const size = Math.abs(w.pct); const cut = size > top * 1.001;
      return h('button', {
        type: 'button', class: `riv-col ${w.pct >= 0 ? 'pos' : 'neg'}${i < recent ? ' old' : ''}`, style: `--v: ${(Math.min(1, size / top) * 100).toFixed(1)}%`,
        'aria-label': `${w.week.name}: ${say(w)}`, onpointerenter: () => pick(i), onfocus: () => pick(i), onclick: () => pick(i),
      }, h('span', { class: 'riv-plot' }, h('i', { class: cut ? 'cut' : null }), cut ? h('small', {}, `${Math.round(size)}%`) : null), h('span', { class: 'riv-wk' }, String(w.week.name).replace(/^week\s*/i, '')));
    });
    function pick(i) {
      const w = weeks[i];
      cols.forEach((c, k) => c.classList.toggle('on', k === i));
      read.replaceChildren(h('a', { href: `#weekly/${w.week.campaignId}` }, w.week.name), ` ${say(w)}. Maps: ${A} ${w.score.a}, ${B} ${w.score.b}.`);
    }
    pick(weeks.length - 1);
    return [read, h('div', { class: 'riv-chart' },
      h('span', { class: 'riv-side' }, h('i', { class: 'dot', style: 'background: var(--a)' }), `${A} faster ↑`),
      h('div', { class: 'riv-cols', role: 'group', 'aria-label': 'Typical gap in each Weekly Shorts week' }, cols),
      h('span', { class: 'riv-side' }, h('i', { class: 'dot', style: 'background: var(--b)' }), `${B} faster ↓`)),
    h('p', { class: 'muted small' }, `Each bar is a Weekly Shorts week: the middle gap over the maps both drove. 1% is 0.2 s on a 20-second map.${recent > 0 ? ` Bright bars are the last ${f.trend.n} weeks.` : ''}`),
    h('details', {}, h('summary', { class: 'muted small' }, 'Show as a table'), dataTable(`${A} against ${B}, week by week`,
      [{ label: 'Week' }, { label: `${A} place`, cls: 'num' }, { label: `${B} place`, cls: 'num' }, { label: 'Maps', cls: 'num' }, { label: 'Typical gap', cls: 'num' }],
      [...f.weeks].reverse().map((w) => h('tr', {}, h('th', { scope: 'row' }, h('a', { class: 'map-name', href: `#weekly/${w.week.campaignId}` }, w.week.name)),
        h('td', { class: 'num' }, w.pa ?? '–'), h('td', { class: 'num' }, w.pb ?? '–'), h('td', { class: 'num' }, `${w.score.a}–${w.score.b}`),
        h('td', { class: 'num' }, w.pct == null ? '–' : say(w).replace(' typically', ''))))))];
  }

  function versus(members, campaigns, a, b, play) {
    const f = faceOff(campaigns, a, b); const [A, B] = [nameOf(a), nameOf(b)];
    const hash = `rivalry/${a}/${b}`;
    const side = (id, n, cls) => h('div', { class: `riv-side-box ${cls}` }, h('a', { href: `#player/${id}`, class: 'riv-name' }, nameOf(id)), h('b', { class: 'riv-score' }, String(n)));
    const hero = h('section', { class: 'riv-hero', style: `${pair(a, b)}; --share: ${f.share.toFixed(3)}` },
      h('h2', { class: 'sr' }, `${A} vs ${B}`),
      side(a, f.score.a, 'left'), side(b, f.score.b, 'right'),
      h('p', { class: 'riv-line' }, h('strong', {}, headline(f, A, B)), f.maps.length ? h('span', {}, `Maps where each was faster, of ${f.maps.length} shared${f.score.tied ? ` (${f.score.tied} tied)` : ''}`) : null),
      splitBar(f));
    const top = [crumb('#rivalry', 'All rivalries'), h('div', { class: 'page-head' }, pickers(members, a, b), shareButton(hash, `${A} vs ${B}:`)), hero];
    if (!f.maps.length && !f.live && !f.weeks.length) return top;

    const season = campaigns.filter((c) => c.kind === 'seasonal').sort((x, y) => endOf(y) - endOf(x))[0];
    const points = (id) => season?.standings?.find((s) => s.accountId === id)?.points;
    const panel = (title, ...body) => h('section', { class: 'panel' }, h('div', { class: 'panel-head' }, h('h3', {}, title)), body);
    const stats = panel('Head to head', tape([
      f.live && { label: `${f.live.week.name} so far`, note: `Maps ahead, ${f.live.n} of ${f.live.week.maps.length} known`, ...f.live.score },
      { label: 'Weeks placed higher', note: f.run?.n > 1 ? `${f.run.who === 'a' ? A : B}, ${f.run.n} in a row` : null, ...f.weekScore },
      { label: 'Snipes', note: 'Club 1sts taken from each other', ...f.took },
      { label: 'Author medals', note: 'On shared maps', ...f.authors },
      season && { label: `${season.name} maps`, note: 'Where each was faster', ...tally(f.maps.filter((x) => x.campaign === season), (x) => x.gap) },
      points(a) != null && points(b) != null && { label: `${season.name} points`, a: points(a), b: points(b) },
    ]));
    const trend = panel(trendTitle(f.trend, A, B) ?? 'Week by week', h('p', { class: 'riv-lead' }, trendText(f.trend, A, B)), f.paced.length ? trendChart(f, A, B) : null);

    const fight = (x) => {
      const won = x.gap < 0 ? a : b;
      return h('li', {}, h('a', { href: `#map/${x.map.uid}` }, tmText(x.map.name)),
        h('span', { class: 'muted' }, x.gap ? [playerLink(won), ' was faster, '] : 'Exactly the same time, ', x.campaign.name, ' ', play(x.map.uid)),
        h('b', {}, x.gap ? fmtTime(Math.abs(x.gap)) : 'tied'));
    };
    const closest = [...f.maps].sort((x, y) => Math.abs(x.gap) - Math.abs(y.gap)).slice(0, 5);
    const biggest = (sign) => f.maps.filter((x) => x.gap * sign > 0).sort((x, y) => Math.abs(y.pct) - Math.abs(x.pct)).slice(0, 2);
    const wins = [...biggest(-1), ...biggest(1)];

    return [...top,
      h('div', { class: 'riv-panels', style: pair(a, b) }, stats, trend,
        closest.length ? panel('Closest maps', h('ul', { class: 'fights' }, closest.map(fight))) : null,
        wins.length ? panel('Biggest wins', h('ul', { class: 'fights' }, wins.map(fight))) : null),
      f.maps.length ? [h('h3', {}, 'Every shared map'), dataTable(`${A} against ${B}, map by map`,
        [{ label: 'Map', cls: 'map' }, { label: 'Campaign' }, { label: A, cls: 'num' }, { label: B, cls: 'num' }, { label: 'Gap', cls: 'num', title: `Below zero means ${A} was faster` }],
        f.maps.map(({ map, campaign, ta, tb, gap }) => {
          const cell = (t, won) => h('td', { class: `num${won ? ' p1' : ''}` }, h('span', { class: 'time' }, medalIcon(medalOf(t, map)), fmtTime(t)));
          return h('tr', {},
            h('th', { scope: 'row', class: 'map' }, h('a', { class: 'map-name', href: `#map/${map.uid}` }, tmText(map.name)), ' ', play(map.uid)),
            h('td', { class: 'muted' }, campaign.name), cell(ta, gap < 0), cell(tb, gap > 0),
            h('td', { class: `num ${gap < 0 ? 'win' : gap > 0 ? 'loss' : 'muted'}` }, gap ? `${gap < 0 ? '−' : '+'}${fmtTime(Math.abs(gap))}` : 'tied'));
        }))] : null].flat();
  }

  return { card, hub, versus };
}
