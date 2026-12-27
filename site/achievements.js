// Hall of Fame: achievements and who has earned each, worked out from the
// saved history (the same JSON the rest of the site reads). Pure data, no DOM,
// so scripts/merge.mjs and the tests can use it too.
//
// Two kinds:
//   - Legends: a few very hard ones, counted over all time.
//   - Season ones: earned again each season, from that season's Weekly
//     Shorts weeks and its seasonal campaign maps.
//
//   computeHallOfFame({ weeks, seasons, weekIndex, weeklyRanks, now }) →
//     { legends: [achievement], seasons: [{ key, name, start, end, current, achievements: [achievement] }] }
//   achievement: { id, group, title, text, earned: [{ accountId, at, detail }] }
//
// weeks / seasons: the saved campaign files (weeks/<id>.json, seasons/<id>.json).
// weekIndex: weeks/index.json (names and dates of every week, also those
// without saved times). weeklyRanks: latest.json's weeklyRanks (each member's
// overall Weekly Shorts world rank per week, from trackmania.io). `at` is an
// ISO date (or null when it can't be told); `detail` says where it was earned.

const DAY = 86400;

// ---- club 1st on a map, over time ---------------------------------------------

// True when at least one member's time on the map is hidden. Nadeo sometimes
// shows one member's time while the others' are still secret, so the lowest
// visible time then says nothing about who's fastest.
export const someHidden = (map) => (map.records ?? []).some((r) => r.time == null);

// The club's fastest on a map right now: lowest time, or while any time is
// hidden, whoever has club place 1. Null if that can't be told.
export function currentLeader(map) {
  const timed = someHidden(map) ? [] : (map.records ?? []).filter((r) => r.time != null)
    .sort((a, b) => a.time - b.time || String(a.at ?? '').localeCompare(String(b.at ?? '')));
  if (timed.length) return { accountId: timed[0].accountId, at: timed[0].at ?? null };
  const first = (map.records ?? []).find((r) => r.clubPos === 1);
  return first ? { accountId: first.accountId, at: first.at ?? null } : null;
}

// Who held club 1st, in order, guessed from each member's personal best and
// when it was set: a best that was faster than every best set before it took
// 1st at that moment. Earlier bests that were beaten later aren't saved, so
// this can miss some changes; scripts/merge.mjs keeps an exact log
// (map.firstLog) from then on.
export function inferFirstLog(map) {
  if (someHidden(map)) return [];
  const recs = (map.records ?? []).filter((r) => r.time != null && r.at)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.time - b.time);
  const log = [];
  let best = Infinity;
  for (const r of recs) {
    if (r.time >= best) continue;
    best = r.time;
    if (log.at(-1)?.accountId !== r.accountId) log.push({ accountId: r.accountId, at: r.at });
  }
  return log;
}

// The log of club 1sts on a map: the saved one if there is one, else a guess.
// A saved log can start late (e.g. nobody's place was known until the end of
// a secret week, so it only holds the final leader). When the dates of
// everyone's bests end on the same leader but know of more changes, the guess
// is the better record.
export function firstLogOf(map) {
  const guess = inferFirstLog(map);
  const saved = Array.isArray(map.firstLog) ? map.firstLog : [];
  if (!saved.length) return guess;
  return guess.length > saved.length && guess.at(-1).accountId === saved.at(-1).accountId ? guess : saved;
}

// Adds the current leader to a saved log when it changed (used by merge.mjs).
export function updateFirstLog(oldMap, map, nowIso) {
  const log = Array.isArray(oldMap?.firstLog) && oldMap.firstLog.length
    ? oldMap.firstLog.slice()
    : inferFirstLog(oldMap ?? map);
  // Repairs logs saved when a lone visible time counted as 1st: if the saved
  // copy has such a time and its own club places name someone else, the last
  // entry was wrong.
  if (oldMap && someHidden(oldMap) && oldMap.records.some((r) => r.time != null)) {
    const saved = currentLeader(oldMap);
    if (saved && log.length > 1 && log.at(-1).accountId !== saved.accountId) log.pop();
  }
  const lead = currentLeader(map);
  if (lead && log.at(-1)?.accountId !== lead.accountId) {
    // When the new best was set, if Nadeo says (and it's not older than the log).
    const last = log.at(-1)?.at;
    const at = lead.at && (!last || Date.parse(lead.at) >= Date.parse(last)) ? lead.at : nowIso;
    log.push({ accountId: lead.accountId, at });
  }
  return log;
}

// ---- helpers ----------------------------------------------------------------

const iso = (sec) => (sec ? new Date(sec * 1000).toISOString() : null);
const plain = (s) => String(s ?? '').replace(/\$([0-9a-f]{3}|[wnoitsgzhlpb<>]|\$)/gi, (m, c) => (c === '$' ? '$' : '')).trim();
const isClosed = (c, now) => Boolean(c.closed || (c.end != null && now >= c.end));
const timed = (map) => (map.records ?? []).filter((r) => r.time != null).sort((a, b) => a.time - b.time);

// Collects who earned what. Keeps each player's earliest date.
function collector() {
  const got = new Map();
  return {
    add(accountId, at, detail) {
      const old = got.get(accountId);
      if (!old) got.set(accountId, { accountId, at: at ?? null, detail });
      else if (at && (!old.at || Date.parse(at) < Date.parse(old.at))) got.set(accountId, { accountId, at, detail });
    },
    list: () => [...got.values()].sort((a, b) => (a.at ? Date.parse(a.at) : Infinity) - (b.at ? Date.parse(b.at) : Infinity)),
  };
}

// Earned when a running count reaches `need`: events are [{ accountId, at, detail }].
function countTo(events, need) {
  const c = collector();
  const n = new Map();
  for (const e of events.slice().sort((a, b) => (a.at ? Date.parse(a.at) : 0) - (b.at ? Date.parse(b.at) : 0))) {
    const k = (n.get(e.accountId) ?? 0) + 1;
    n.set(e.accountId, k);
    if (k === need) c.add(e.accountId, e.at, e.detail);
  }
  return c.list();
}

// ---- the achievements -----------------------------------------------------------

const SEASON_RANK_TIERS = [5000, 2000, 1000, 500, 250];
const fmtN = (n) => n.toLocaleString('en');

// Earned again each season.
export const SEASON_ACHIEVEMENTS = [
  ...SEASON_RANK_TIERS.map((n) => ({
    id: `world-${n}`, group: 'World rank', title: `Top ${fmtN(n)}`,
    text: `Finish a Weekly Shorts week in the world's top ${fmtN(n)} (overall, all five maps).`,
  })),
  { id: 'week-win', group: 'Weekly Shorts', title: 'Club Champion', text: 'Win a Weekly Shorts week in the club.' },
  { id: 'week-wins-3', group: 'Weekly Shorts', title: 'Hat Trick', text: 'Win 3 Weekly Shorts weeks in the club.' },
  { id: 'week-streak-3', group: 'Weekly Shorts', title: 'Dynasty', text: 'Win 3 Weekly Shorts weeks in a row.' },
  { id: 'podiums-5', group: 'Weekly Shorts', title: 'Podium Regular', text: 'Finish in the club’s top 3 in 5 weeks.' },
  { id: 'comeback', group: 'Weekly Shorts', title: 'Comeback Kid', text: 'Win a week straight after finishing last in the club.' },
  { id: 'sweep', group: 'Weekly Shorts', title: 'Clean Sweep', text: 'Finish a week with the club’s fastest time on all five maps.' },
  { id: 'author-week', group: 'Weekly Shorts', title: 'Full House', text: 'Author medals on all five maps of a week.' },
  { id: 'author', group: 'Weekly Shorts', title: 'Author Hunter', text: 'Beat the author time on a Weekly Shorts map.' },
  { id: 'photo-finish', group: 'Weekly Shorts', title: 'Photo Finish', text: 'End a week 1st on a map by less than 0.010 s.' },
  { id: 'daylight', group: 'Weekly Shorts', title: 'Daylight', text: 'End a week 1st on a map by more than a second.' },
  { id: 'last-hour', group: 'Weekly Shorts', title: 'Last-Minute Hero', text: 'Set a best in the final hour of a Weekly Shorts week.' },
  { id: 'snipe', group: 'Snipes', title: 'Sniper', text: 'Take club 1st on a map (weekly or season) from someone else.' },
  { id: 'snipes-10', group: 'Snipes', title: 'Serial Sniper', text: 'Take club 1st from someone else 10 times.' },
  { id: 'snipe-back', group: 'Snipes', title: 'Not So Fast', text: 'Snipe 1st back from the player who sniped you.' },
  { id: 'season-authors-10', group: 'Season maps', title: 'Season Ace', text: 'Author medals on 10 of the season’s maps.' },
  { id: 'season-complete', group: 'Season maps', title: 'Completionist', text: 'Finish every map of the season.' },
  { id: 'map-master', group: 'Season maps', title: 'Map Master', text: 'Be the club’s fastest on 5 of the season’s maps (at the end, or right now while it runs).' },
  { id: 'season-champ', group: 'Season maps', title: 'Season Champion', text: 'Finish the season 1st in the club standings.' },
];

// Ultra hard, kept across all seasons.
export const LEGENDS = [
  { id: 'world-100', group: 'Legends', title: 'Top 100', text: 'Finish a Weekly Shorts week in the world’s top 100.' },
  { id: 'world-50', group: 'Legends', title: 'Top 50', text: 'Finish a Weekly Shorts week in the world’s top 50.' },
  { id: 'week-wins-10', group: 'Legends', title: 'Club Legend', text: 'Win 10 Weekly Shorts weeks in the club.' },
  { id: 'week-streak-5', group: 'Legends', title: 'Unstoppable', text: 'Win 5 Weekly Shorts weeks in a row.' },
  { id: 'snipe-backs-10', group: 'Legends', title: 'Grudge Match', text: 'Snipe 1st back from the player who sniped you, 10 times.' },
  { id: 'authors-100', group: 'Legends', title: 'Centurion', text: 'Hold 100 author medals (Weekly Shorts and season maps).' },
  { id: 'season-authors-all', group: 'Legends', title: 'Perfect Season', text: 'Author medals on every map of a seasonal campaign.' },
];

export const ACHIEVEMENTS = [...SEASON_ACHIEVEMENTS, ...LEGENDS];

// Every rule, over the given weeks, seasonal campaigns and weekly world ranks.
// Returns Map id → earned list.
function evaluate({ weeks = [], seasons = [], ranks = [], now }) {
  const ids = ACHIEVEMENTS.map((a) => a.id);
  const out = new Map(ids.map((id) => [id, collector()]));
  const add = (id, acc, at, detail) => out.get(id).add(acc, at, detail);
  const counted = new Map();

  weeks = weeks.filter(Boolean).slice().sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  seasons = seasons.filter(Boolean).slice().sort((a, b) => (a.start ?? 0) - (b.start ?? 0));

  // World rank tiers (overall Weekly Shorts rank per week).
  for (const r of ranks) {
    if (!r?.rank) continue;
    const detail = `${r.weekName ?? 'A week'}: world #${fmtN(Number(r.rank))}`;
    for (const n of [...SEASON_RANK_TIERS, 100, 50]) if (r.rank <= n) add(`world-${n}`, r.accountId, r.at ?? null, detail);
  }

  // Club weeks (final standings of finished weeks).
  const finished = weeks.filter((w) => isClosed(w, now) && w.standings?.length);
  const wins = [];
  const podiums = [];
  let prev = null;
  let streak = { acc: null, n: 0 };
  for (const w of finished) {
    const at = iso(w.end);
    const name = plain(w.name);
    const consecutive = prev && w.start - prev.start <= 8 * DAY;
    for (const s of w.standings) {
      if (s.clubPos <= 3) podiums.push({ accountId: s.accountId, at, detail: name });
      if (s.clubPos !== 1) continue;
      wins.push({ accountId: s.accountId, at, detail: name });
      const before = prev?.standings?.find((x) => x.accountId === s.accountId);
      const prevLast = prev ? Math.max(...prev.standings.map((x) => x.clubPos)) : 0;
      if (consecutive && before && prev.standings.length > 1 && before.clubPos === prevLast) {
        add('comeback', s.accountId, at, `${plain(prev.name)} last, ${name} 1st`);
      }
    }
    const winner = w.standings.find((s) => s.clubPos === 1)?.accountId ?? null;
    streak = winner && consecutive && streak.acc === winner ? { acc: winner, n: streak.n + 1 } : { acc: winner, n: winner ? 1 : 0 };
    if (streak.n >= 3) add('week-streak-3', winner, at, `${streak.n} in a row, up to ${name}`);
    if (streak.n >= 5) add('week-streak-5', winner, at, `${streak.n} in a row, up to ${name}`);
    prev = w;
  }
  counted.set('week-win', countTo(wins, 1));
  counted.set('week-wins-3', countTo(wins, 3));
  counted.set('week-wins-10', countTo(wins, 10));
  counted.set('podiums-5', countTo(podiums, 5));

  // Season standings, once the season is over.
  for (const c of seasons) {
    const champ = isClosed(c, now) ? c.standings?.find((s) => s.clubPos === 1) : null;
    if (champ) add('season-champ', champ.accountId, iso(c.end), plain(c.name));
  }

  // Club 1sts, snipes, medals: every map of every campaign.
  const snipes = [];
  const snipeBacks = [];
  const authors = [];
  const campaigns = [...weeks.map((c) => ({ c, kind: 'week' })), ...seasons.map((c) => ({ c, kind: 'season' }))];
  for (const { c, kind } of campaigns) {
    const cname = plain(c.name);
    const closed = isClosed(c, now);
    const weekAuthors = new Map();
    const weekFirsts = new Map();
    const seasonAuthors = new Map();
    const seasonDone = new Map();
    const holding = new Map(); // accountId → season maps they're club 1st on now
    for (const map of c.maps ?? []) {
      const mname = plain(map.name);
      const where = `${mname} (${cname})`;

      const log = firstLogOf(map);
      const tookFrom = new Set(); // `${a}>${b}`: a took 1st from b
      log.forEach((e, i) => {
        if (i === 0) return;
        const from = log[i - 1].accountId;
        snipes.push({ accountId: e.accountId, at: e.at, detail: where });
        if (tookFrom.has(`${from}>${e.accountId}`)) snipeBacks.push({ accountId: e.accountId, at: e.at, detail: where });
        tookFrom.add(`${e.accountId}>${from}`);
      });

      const ts = timed(map);
      if (kind === 'season' && ts.length) holding.set(ts[0].accountId, (holding.get(ts[0].accountId) ?? 0) + 1);
      if (kind === 'week' && closed && ts.length) {
        weekFirsts.set(ts[0].accountId, (weekFirsts.get(ts[0].accountId) ?? 0) + 1);
        if (ts.length > 1 && ts[1].time > ts[0].time) {
          const gap = ts[1].time - ts[0].time;
          if (gap < 10) add('photo-finish', ts[0].accountId, iso(c.end), `${where}, by ${(gap / 1000).toFixed(3)} s`);
          if (gap > 1000) add('daylight', ts[0].accountId, iso(c.end), `${where}, by ${(gap / 1000).toFixed(3)} s`);
        }
      }

      for (const r of ts) {
        // Older weeks were saved without dates: the week's end is close enough.
        const at = r.at ?? (kind === 'week' && closed ? iso(c.end) : null);
        if (map.authorTime && r.time <= map.authorTime) {
          if (kind === 'week') {
            add('author', r.accountId, at, where);
            weekAuthors.set(r.accountId, (weekAuthors.get(r.accountId) ?? 0) + 1);
          } else {
            seasonAuthors.set(r.accountId, (seasonAuthors.get(r.accountId) ?? 0) + 1);
            if (seasonAuthors.get(r.accountId) === 10) add('season-authors-10', r.accountId, null, cname);
          }
          authors.push({ accountId: r.accountId, at, detail: where });
        }
        if (kind === 'week' && r.at && c.end != null) {
          const t = Date.parse(r.at) / 1000;
          if (t >= c.end - 3600 && t < c.end) add('last-hour', r.accountId, r.at, where);
        }
        if (kind === 'season') seasonDone.set(r.accountId, (seasonDone.get(r.accountId) ?? 0) + 1);
      }
    }
    const nMaps = (c.maps ?? []).length;
    if (kind === 'week' && nMaps >= 5) {
      for (const [acc, n] of weekAuthors) if (n === nMaps) add('author-week', acc, iso(Math.min(c.end ?? Infinity, now)), cname);
      if (closed) for (const [acc, n] of weekFirsts) if (n === nMaps) add('sweep', acc, iso(c.end), cname);
    }
    if (kind === 'season' && nMaps) {
      for (const [acc, n] of seasonDone) if (n === nMaps) add('season-complete', acc, null, cname);
      for (const [acc, n] of seasonAuthors) if (n === nMaps) add('season-authors-all', acc, null, cname);
      for (const [acc, n] of holding) if (n >= 5) add('map-master', acc, closed ? iso(c.end) : null, `${n} maps`);
    }
  }
  counted.set('snipe', countTo(snipes, 1));
  counted.set('snipes-10', countTo(snipes, 10));
  counted.set('snipe-back', countTo(snipeBacks, 1));
  counted.set('snipe-backs-10', countTo(snipeBacks, 10));
  counted.set('authors-100', countTo(authors, 100));

  return new Map(ids.map((id) => [id, counted.get(id) ?? out.get(id).list()]));
}

// ---- seasons ----------------------------------------------------------------------

// Trackmania's seasons run by quarter: Winter (Jan), Spring (Apr), Summer (Jul), Fall (Oct).
const QUARTER = ['Winter', 'Spring', 'Summer', 'Fall'];
function quarterOf(sec) {
  const d = new Date(sec * 1000);
  const q = Math.floor(d.getUTCMonth() / 3);
  return {
    key: `q${d.getUTCFullYear()}-${q}`, name: `${QUARTER[q]} ${d.getUTCFullYear()}`,
    start: Date.UTC(d.getUTCFullYear(), q * 3, 1) / 1000, end: Date.UTC(d.getUTCFullYear(), q * 3 + 3, 1) / 1000,
  };
}

export function computeHallOfFame({ weeks = [], seasons = [], weekIndex = [], weeklyRanks = {}, now = Math.floor(Date.now() / 1000) } = {}) {
  weeks = weeks.filter(Boolean);
  seasons = seasons.filter(Boolean);

  // Season periods: the saved seasonal campaigns, then calendar quarters for
  // anything outside them (weeks from before the portal saved a season).
  const periods = seasons.map((c) => ({ key: `s${c.campaignId}`, name: plain(c.name), start: c.start, end: c.end, campaign: c }));
  const periodAt = (sec) => {
    if (sec == null) return null;
    let p = periods.find((x) => sec > x.start && sec <= x.end);
    if (!p) {
      const q = quarterOf(sec - 1);
      p = periods.find((x) => x.key === q.key);
      if (!p) { p = { ...q, campaign: null }; periods.push(p); }
    }
    return p;
  };
  // A week belongs to the season it ends in.
  const weekPeriod = new Map();
  const weekInfo = new Map();
  for (const w of [...weekIndex, ...weeks]) {
    if (!w?.seasonUid) continue;
    weekInfo.set(w.seasonUid, w);
  }
  for (const w of weekInfo.values()) weekPeriod.set(w.seasonUid, periodAt(w.end ?? (w.start ?? 0) + 7 * DAY));

  const ranks = [];
  for (const [accountId, list] of Object.entries(weeklyRanks ?? {})) {
    for (const r of list ?? []) {
      const w = weekInfo.get(r.seasonUid);
      const period = weekPeriod.get(r.seasonUid) ?? periodAt(r.at ? Date.parse(r.at) / 1000 : null);
      ranks.push({ ...r, accountId, weekName: w ? plain(w.name) : null, period });
    }
  }
  for (const w of weeks) periodAt(w.end ?? (w.start ?? 0) + 7 * DAY);

  const all = evaluate({ weeks, seasons, ranks, now });
  const legends = LEGENDS.map((a) => ({ ...a, earned: all.get(a.id) }));

  const list = periods.slice().sort((a, b) => b.start - a.start).map((p) => {
    const res = evaluate({
      weeks: weeks.filter((w) => weekPeriod.get(w.seasonUid) === p),
      seasons: p.campaign ? [p.campaign] : [],
      ranks: ranks.filter((r) => r.period === p),
      now,
    });
    return {
      key: p.key, name: p.name, start: p.start, end: p.end,
      current: now > p.start && now <= p.end,
      hasCampaign: Boolean(p.campaign),
      achievements: SEASON_ACHIEVEMENTS.map((a) => ({ ...a, earned: res.get(a.id) })),
    };
  });
  return { legends, seasons: list };
}
