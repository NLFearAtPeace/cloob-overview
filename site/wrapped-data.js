// Season Wrapped: what each member did in one season, worked out from the
// saved history. Pure rules, no DOM (wrapped.js draws it), tested by
// test/wrapped.mjs.
import { firstLogOf, someHidden } from './achievements.js';
import { medalOf, phaseOf, placesOn, rivalry } from './logic.js';

const count = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);
const top = (map) => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id, n]) => ({ id, n }))[0] ?? null;

// The finished weeks that belong to a season: a week counts for the season it ends in.
export const weeksOf = (season, weeks) => weeks
  .filter((w) => w.closed && w.end > season.start && w.end <= season.end)
  .sort((a, b) => a.start - b.start);

// Which season to open on: the one that's nearly over, else the last one that
// ended, else whatever there is.
export const NEARLY_OVER = 14 * 86400;
export function defaultSeason(list, now = Date.now() / 1000) {
  const newest = [...list].sort((a, b) => b.start - a.start);
  return newest.find((s) => s.start <= now && s.end - now <= NEARLY_OVER) ?? newest.find((s) => s.start <= now) ?? null;
}
// The Home page points at it for the last two weeks of a season and three weeks after.
export const inTheAir = (s, now = Date.now() / 1000) => Boolean(s) && s.end - now <= NEARLY_OVER && now - s.end <= 21 * 86400;

// ---- driver types ---------------------------------------------------------------
// Everyone gets a different one: whatever sets them furthest apart from the club.

export const TYPES = [
  { id: 'boss', title: 'The Boss', line: 'First place felt like home.', of: (m) => m.firsts, why: (m) => `${m.firsts} club 1sts` },
  { id: 'sniper', title: 'The Sniper', line: 'No club 1st was safe.', of: (m) => m.snipes, why: (m) => `${m.snipes} 1sts taken from someone else` },
  { id: 'hunter', title: 'The Medal Hunter', line: 'Good enough was never green enough.', of: (m) => (m.driven >= 10 ? m.medals.author / m.driven : 0), why: (m) => `author medals on ${Math.round((m.medals.author / m.driven) * 100)}% of maps` },
  { id: 'explorer', title: 'The Explorer', line: 'If it had a finish line, it got crossed.', of: (m) => m.driven, why: (m) => `${m.driven} of ${m.mapCount} maps driven` },
  { id: 'grinder', title: 'The Grinder', line: 'One more run. Then one more.', of: (m) => m.improved, why: (m) => `beat their own best ${m.improved} times` },
  { id: 'specialist', title: 'The Specialist', line: 'Picked the moments, then won them.', of: (m) => (m.driven >= 5 ? m.firsts / m.driven : 0), why: (m) => `1st on ${Math.round((m.firsts / m.driven) * 100)}% of maps driven` },
  { id: 'podium', title: 'The Podium Regular', line: 'Always somewhere in the photo.', of: (m) => m.podiums, why: (m) => `${m.podiums} weekly top 3s` },
  { id: 'closer', title: 'The Photo Finisher', line: 'Lived and died by the thousandth.', of: (m) => (m.driven >= 5 ? m.close / m.driven : 0), why: (m) => `${m.close} results within 0.1 s of a clubmate` },
  { id: 'guest', title: 'The Guest Star', line: 'Short appearances. Big impression.', of: (m) => (m.driven < m.mapCount / 2 ? m.mapCount - m.driven : 0), why: (m) => `${m.driven} maps driven, ${m.medals.author} author medals` },
  { id: 'wildcard', title: 'The Wildcard', line: 'Nobody knew what was coming next.', of: (m) => m.spread, why: (m) => `anywhere from ${ordinal(m.bestPlace)} to ${ordinal(m.worstPlace)} on a map` },
];
export const ordinal = (p) => { const t = p % 100; return `${p}${t > 10 && t < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][p % 10] ?? 'th'}`; };

function giveTypes(list) {
  const pairs = TYPES.flatMap((type) => {
    const values = list.map(type.of);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const sd = Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length) || 1;
    return list.map((m, i) => ({ m, type, score: values[i] > 0 ? (values[i] - mean) / sd : -Infinity }));
  }).sort((a, b) => b.score - a.score || a.m.id.localeCompare(b.m.id));
  const used = new Set();
  const give = (p) => { p.m.type = { id: p.type.id, title: p.type.title, line: p.type.line, why: p.type.why(p.m) }; used.add(p.type.id); };
  for (const p of pairs) if (!p.m.type && !used.has(p.type.id) && p.score > -Infinity) give(p);
  // More members than types: share the best fitting one.
  for (const p of pairs) if (!p.m.type && p.score > -Infinity) give(p);
}

// ---- one season --------------------------------------------------------------------

export function computeWrapped({ season, weeks = [], weeklyRanks = {}, ids, now = Date.now() / 1000 }) {
  const played = weeksOf(season, weeks);
  const maps = [...season.maps.map((m) => ({ map: m, campaign: season })), ...played.flatMap((w) => w.maps.map((m) => ({ map: m, campaign: w })))];
  const blank = (id) => ({
    id, mapCount: maps.length, driven: 0, uids: [], medals: { author: 0, gold: 0, silver: 0, bronze: 0 },
    firsts: 0, seasonFirsts: 0, weekFirsts: 0, improved: 0, close: 0, spread: 0, bestPlace: null, worstPlace: null,
    snipes: 0, sniped: 0, victims: new Map(), snipers: new Map(), dates: [], results: [],
  });
  const all = new Map(ids.map((id) => [id, blank(id)]));
  const club = { maps: 0, authors: 0, snipes: 0, hottest: null };

  for (const { map, campaign } of maps) {
    const recs = (map.records ?? []).filter((r) => r.time != null).sort((a, b) => a.time - b.time);
    const hidden = someHidden(map);
    const places = placesOn(map);
    if (recs.length) club.maps++;
    recs.forEach((r, i) => {
      const m = all.get(r.accountId);
      if (!m) return;
      m.driven++; m.uids.push(map.uid);
      if (r.at) m.dates.push(r.at);
      const medal = medalOf(r.time, map);
      if (medal in m.medals) m.medals[medal]++;
      if (medal === 'author') club.authors++;
      if (hidden || recs.length < 2) return; // alone on a map proves nothing
      const place = places.get(r.accountId);
      if (place === 1) { m.firsts++; if (campaign === season) m.seasonFirsts++; else m.weekFirsts++; }
      const next = place === 1 ? recs.find((x) => x !== r) : recs.filter((x) => x.time < r.time).at(-1);
      if ((recs[i - 1] && r.time - recs[i - 1].time <= 100) || (recs[i + 1] && recs[i + 1].time - r.time <= 100)) m.close++;
      m.results.push({ map, campaign, time: r.time, medal, place, of: recs.length, next: next.accountId, gap: Math.abs(next.time - r.time), fought: ['author', 'gold'].includes(medalOf(next.time, map)), toFirst: r.time - recs[0].time });
    });
    for (const [id, i] of Object.entries(map.improvements ?? {})) if (all.has(id)) all.get(id).improved += i.n;
    const log = firstLogOf(map);
    log.forEach((e, i) => {
      if (!i) return;
      const from = log[i - 1].accountId;
      club.snipes++;
      if (all.has(e.accountId)) { const m = all.get(e.accountId); m.snipes++; count(m.victims, from); }
      if (all.has(from)) { const m = all.get(from); m.sniped++; count(m.snipers, e.accountId); }
    });
    if (log.length > 1 && log.length - 1 > (club.hottest?.changes ?? 0)) club.hottest = { map, changes: log.length - 1 };
  }

  const vs = rivalry([{ maps: maps.map((x) => x.map) }], ids);
  const members = [...all.values()].filter((m) => m.driven).map((m) => {
    const line = played.filter((w) => w.standings?.length).map((w) => ({
      week: w, place: w.standings.find((s) => s.accountId === m.id)?.clubPos ?? null, of: w.standings.length,
    }));
    const inWeeks = line.filter((x) => x.place);
    const ranks = (weeklyRanks[m.id] ?? []).filter((r) => r.rank).map((r) => ({ rank: r.rank, week: played.find((w) => w.seasonUid === r.seasonUid) }))
      .filter((r) => r.week).sort((a, b) => a.rank - b.rank);
    // Best map: the highest place; between 1sts the biggest lead over someone
    // who drove a proper run (gold or better, so not a parked car), otherwise
    // the most people beaten, then the smallest gap to 1st.
    const best = [...m.results].sort((a, b) => a.place - b.place
      || (a.place === 1 ? b.fought - a.fought || b.gap / b.time - a.gap / a.time : b.of - a.of || a.toFirst / a.time - b.toFirst / b.time))[0] ?? null;
    // Biggest rival: the most even record over the maps both drove (as on the player page).
    const others = [...vs.get(m.id)].filter(([id, x]) => id !== m.id && x.of).map(([id, x]) => {
      const lost = vs.get(id).get(m.id).won;
      return { id, won: x.won, lost, of: x.of, took: m.victims.get(id) ?? 0, gave: m.snipers.get(id) ?? 0 };
    });
    const enough = others.filter((x) => x.of >= 10);
    const rival = (enough.length ? enough : others).sort((a, b) => Math.abs(a.won - a.lost) / a.of - Math.abs(b.won - b.lost) / b.of || b.of - a.of)[0] ?? null;
    const places = m.results.map((r) => r.place);
    const stand = season.standings?.find((s) => s.accountId === m.id);
    return {
      ...m, best, rival,
      nearest: m.results.filter((r) => r.place > 1).sort((a, b) => a.toFirst - b.toFirst)[0] ?? null,
      victim: top(m.victims), sniper: top(m.snipers),
      line, weeksPlayed: inWeeks.length, wins: inWeeks.filter((x) => x.place === 1).length, podiums: inWeeks.filter((x) => x.place <= 3).length,
      bestRank: ranks[0] ?? null,
      bestPlace: places.length ? Math.min(...places) : null, worstPlace: places.length ? Math.max(...places) : null,
      spread: places.length ? Math.max(...places) - Math.min(...places) : 0,
      standing: stand ? { place: stand.clubPos, points: stand.points, of: season.standings.length } : null,
    };
  });
  giveTypes(members);
  return { season, weeks: played, over: phaseOf(season, now) !== 'live', club, members: new Map(members.map((m) => [m.id, m])) };
}

// The hour of the day most of someone's bests were set in, in the viewer's own
// time zone. Null with too few dates to mean anything.
export function powerHour(dates, hourOf = (d) => new Date(d).getHours()) {
  if (dates.length < 8) return null;
  const hours = Array(24).fill(0);
  for (const d of dates) hours[hourOf(d)]++;
  const n = Math.max(...hours);
  return n > 1 ? { hour: hours.indexOf(n), n, of: dates.length, hours } : null;
}
