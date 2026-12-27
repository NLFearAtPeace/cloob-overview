// Pure rules shared by the pages (no DOM), tested by test/portal.mjs.
import { firstLogOf, someHidden } from './achievements.js';

export const plain = (s) => String(s ?? '').replace(/\$([0-9a-f]{3}|[wnoitsgzhl<>]|\$)/gi, (m, c) => (c === '$' ? '$' : ''));

export function fmtTime(ms) {
  if (ms == null) return null;
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const r = String(Math.round(ms % 1000)).padStart(3, '0');
  return m ? `${m}:${String(s).padStart(2, '0')}.${r}` : `${s}.${r}`;
}

export function medalOf(time, map) {
  if (time == null) return null;
  if (map.authorTime != null && time <= map.authorTime) return 'author';
  if (map.goldTime != null && time <= map.goldTime) return 'gold';
  if (map.silverTime != null && time <= map.silverTime) return 'silver';
  if (map.bronzeTime != null && time <= map.bronzeTime) return 'bronze';
  return 'no';
}

// Each member's club place on a map: accountId -> place. Equal times share a
// place. While any time is hidden the visible ones prove nothing, so only
// Nadeo's own club places count.
export function placesOn(map) {
  const recs = map.records ?? [];
  if (someHidden(map)) return new Map(recs.filter((r) => r.clubPos).map((r) => [r.accountId, r.clubPos]));
  const times = recs.map((r) => r.time).sort((a, b) => a - b);
  return new Map(recs.map((r) => [r.accountId, times.indexOf(r.time) + 1]));
}

// The club's best time on a map, or null while any time is hidden.
export const bestOn = (map) => (someHidden(map) || !map.records?.length ? null : Math.min(...map.records.map((r) => r.time)));

// Running, over but not updated yet, or final.
export function phaseOf(c, now = Date.now() / 1000) {
  if (c.closed) return 'final';
  return c.end != null && now >= c.end ? 'ended' : 'live';
}

// Per member over a campaign's maps: maps led, author medals, improvements, maps driven.
export function totals(campaign) {
  const out = new Map();
  const of = (id) => { if (!out.has(id)) out.set(id, { led: 0, authors: 0, improved: 0, driven: 0 }); return out.get(id); };
  for (const m of campaign.maps ?? []) {
    for (const [id, p] of placesOn(m)) if (p === 1) of(id).led++;
    for (const r of m.records ?? []) { of(r.accountId).driven++; if (medalOf(r.time, m) === 'author') of(r.accountId).authors++; }
    for (const [id, i] of Object.entries(m.improvements ?? {})) of(id).improved += i.n;
  }
  return out;
}

// Closest fights for 1st, smallest gap first.
export function battles(campaign, limit = 5) {
  return (campaign?.maps ?? []).flatMap((map) => {
    if (someHidden(map) || (map.records?.length ?? 0) < 2) return [];
    const [a, b] = [...map.records].sort((x, y) => x.time - y.time);
    return [{ map, first: a.accountId, second: b.accountId, gap: b.time - a.time }];
  }).sort((a, b) => a.gap - b.gap).slice(0, limit);
}

// For one member: the maps where the next place up is nearest.
export function targets(campaign, id, limit = 5) {
  return (campaign?.maps ?? []).flatMap((map) => {
    if (someHidden(map)) return [];
    const mine = map.records?.find((r) => r.accountId === id);
    const ahead = mine && map.records.filter((r) => r.time < mine.time).sort((a, b) => b.time - a.time)[0];
    return ahead ? [{ map, rival: ahead.accountId, gap: mine.time - ahead.time, place: placesOn(map).get(ahead.accountId) }] : [];
  }).sort((a, b) => a.gap - b.gap).slice(0, limit);
}

// Every pair of members: on how many shared maps was `a` faster than `b`?
export function rivalry(campaigns, ids) {
  const out = new Map(ids.map((a) => [a, new Map(ids.map((b) => [b, { won: 0, of: 0 }]))]));
  for (const c of campaigns) for (const m of c.maps ?? []) {
    const recs = (m.records ?? []).filter((r) => r.time != null && out.has(r.accountId));
    for (const a of recs) for (const b of recs) {
      if (a === b) continue;
      const cell = out.get(a.accountId).get(b.accountId);
      cell.of++; if (a.time < b.time) cell.won++;
    }
  }
  return out;
}

// What's been happening, newest first: who took 1st from whom, new bests and
// week wins. Bests a player set on several maps of one campaign in the same
// session (within 6 hours) become one line.
export function activity(campaigns, limit = 12, now = Date.now()) {
  const events = [];
  for (const c of campaigns) {
    if (c.secret) continue;
    const link = `${c.kind === 'seasonal' ? 'season' : 'weekly'}/${c.campaignId}`;
    if (c.kind !== 'seasonal' && c.closed && c.end) {
      const top = c.standings?.find((s) => s.clubPos === 1);
      if (top) events.push({ type: 'win', at: c.end * 1000, who: top.accountId, campaign: c.name, link });
    }
    for (const map of c.maps ?? []) {
      const took = new Set();
      const log = firstLogOf(map);
      log.forEach((e, i) => {
        if (!i || !e.at) return;
        took.add(`${e.accountId}|${Date.parse(e.at)}`);
        events.push({ type: 'snipe', at: Date.parse(e.at), who: e.accountId, from: log[i - 1].accountId, map, campaign: c.name, link: `map/${map.uid}` });
      });
      if (someHidden(map)) continue;
      const places = placesOn(map);
      for (const r of map.records ?? []) {
        if (!r.at || took.has(`${r.accountId}|${Date.parse(r.at)}`)) continue;
        events.push({ type: 'best', at: Date.parse(r.at), who: r.accountId, time: r.time, place: places.get(r.accountId), medal: medalOf(r.time, map), map, campaign: c.name, link: `map/${map.uid}`, group: link });
      }
    }
  }
  events.sort((a, b) => b.at - a.at);
  const out = [];
  for (const e of events) {
    if (e.at > now) continue;
    const same = e.type === 'best' && out.find((x) => (x.type === 'best' || x.type === 'bests') && x.who === e.who && x.group === e.group && x.at - e.at < 6 * 3600e3);
    if (same) { same.type = 'bests'; same.n = (same.n ?? 1) + 1; same.link = same.group; continue; }
    if (out.length >= limit) break;
    out.push({ ...e });
  }
  return out;
}
