// Season Wrapped: a full-screen story for each member, ending in a picture to
// share. The numbers come from wrapped-data.js; this only draws them.
import { carPicture, mountRealCar } from './car3d.js';
import { h, svg } from './dom.js';
import { fmtTime, plain } from './logic.js';
import { ordinal, powerHour } from './wrapped-data.js';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const secs = (ms) => `${(ms / 1000).toFixed(3)} s`;
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
// Weekly Shorts maps are called "3 - Name"; the number means nothing here.
const mapName = (map) => plain(map.name).replace(/^\d - /, '');
// The car's paint comes out paler than the colour asked for, so ask for a deeper one.
const paint = (hex) => `#${[1, 3, 5].map((i) => Math.round(255 * (parseInt(hex.slice(i, i + 2), 16) / 255) ** 1.9).toString(16).padStart(2, '0')).join('')}`;
const hour = (n) => new Date(2026, 0, 1, n).toLocaleTimeString(undefined, { hour: 'numeric' });

// ---------- drawing pieces -----------------------------------------------------

// Things come in one after another: `i` is the place in the queue.
const up = (i, cls, ...kids) => h('p', { class: `wr-up ${cls}`, style: `--i: ${i}` }, kids);
const chevrons = (cls = '') => h('div', { class: `wr-chev ${cls}`, 'aria-hidden': 'true' }, h('i'));

// A huge number that counts up, with a speed trail behind it.
function bigNumber(n) {
  const el = h('p', { class: `wr-big len${String(n).length}`, 'data-n': n }, String(n));
  if (!calm() && n > 1) {
    const from = performance.now() + 250; const time = 1100;
    const step = (now) => {
      const t = Math.max(0, Math.min(1, (now - from) / time));
      const v = Math.round(n * (1 - (1 - t) ** 3));
      el.textContent = v; el.dataset.n = v;
      if (t < 1) requestAnimationFrame(step);
    };
    el.textContent = '0'; el.dataset.n = 0;
    requestAnimationFrame(step);
  }
  return el;
}

// A map's course drawn as a road, with a car's light running along it.
function road(line) {
  const path = (cls) => svg('path', { d: line, class: cls, pathLength: 100 });
  const dot = svg('circle', { r: 2.1, class: 'wr-road-car' });
  if (!calm()) dot.append(svg('animateMotion', { dur: '5s', begin: '1.3s', repeatCount: 'indefinite', path: line }));
  // Zoomed in on the course, so long thin ones fill the screen too.
  const n = line.match(/[\d.]+/g).map(Number); const [xs, ys] = [0, 1].map((k) => n.filter((_, i) => i % 2 === k));
  const [x, y] = [Math.min(...xs), Math.min(...ys)]; const [w, t] = [Math.max(...xs) - x, Math.max(...ys) - y];
  const k = Math.max(w / 100, t / 78, 0.3); dot.setAttribute('r', 2.4 * k);
  return svg('svg', { viewBox: [x - 5 * k, y - 5 * k, w + 10 * k, t + 10 * k].map((v) => v.toFixed(1)).join(' '), style: `--k: ${k.toFixed(3)}`, class: 'wr-road', 'aria-hidden': 'true' }, path('edge'), path('tar'), path('mid'), calm() ? [] : dot);
}
// A checkpoint ring, for maps without a saved course.
const ring = () => svg('svg', { viewBox: '-4 -4 108 68', class: 'wr-road', 'aria-hidden': 'true' },
  svg('path', { d: 'M22 58V24L34 8H66L78 24V58', class: 'edge', pathLength: 100 }), svg('path', { d: 'M22 58V24L34 8H66L78 24V58', class: 'tar', pathLength: 100 }),
  svg('path', { d: 'M40 24l8 8-8 8M52 24l8 8-8 8', class: 'arrow' }));

function crosshair() {
  return svg('svg', { viewBox: '0 0 200 200', class: 'wr-cross', 'aria-hidden': 'true' },
    svg('circle', { cx: 100, cy: 100, r: 78 }), svg('circle', { cx: 100, cy: 100, r: 58, class: 'thin' }),
    svg('path', { d: 'M100 2V44M100 156V198M2 100H44M156 100H198' }));
}

// The day as a rev counter: one bar for each hour, midnight at the bottom.
function dial(p) {
  const top = Math.max(...p.hours);
  const at = (deg, r) => [100 + Math.sin((deg * Math.PI) / 180) * r, 100 - Math.cos((deg * Math.PI) / 180) * r].map((v) => v.toFixed(1)).join(' ');
  return svg('svg', { viewBox: '0 0 200 200', class: 'wr-dial', 'aria-hidden': 'true' },
    p.hours.map((n, i) => {
      const deg = 180 + (i + 0.5) * 15;
      return svg('path', { d: `M${at(deg, 58)}L${at(deg, 60 + (n / top) * 34)}`, class: i === p.hour ? 'on' : n ? '' : 'off', style: `--i: ${i}` });
    }),
    [[0, 12], [6, 18], [12, 0], [18, 6]].map(([k, deg]) => { const [x, y] = at(deg * 15, 43).split(' '); const t = svg('text', { x, y, dy: 4 }); t.textContent = hour(k); return t; }),
    svg('path', { d: `M100 100L${at(180 + (p.hour + 0.5) * 15, 34)}`, class: 'needle' }), svg('circle', { cx: 100, cy: 100, r: 6, class: 'hub' }));
}

// Club place in every week of the season; gaps where they sat one out.
function weekChart(line) {
  const last = Math.max(...line.map((x) => x.of)); const W = 100; const H = 62;
  const x = (i) => 6 + (i * (W - 12)) / Math.max(1, line.length - 1);
  const y = (p) => 7 + ((p - 1) * (H - 18)) / Math.max(1, last - 1);
  const runs = [[]];
  line.forEach((w, i) => { if (w.place) runs.at(-1).push([x(i), y(w.place)]); else if (runs.at(-1).length) runs.push([]); });
  const text = (tx, ty, s, cls) => { const t = svg('text', { x: tx, y: ty, class: cls }); t.textContent = s; return t; };
  return svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'wr-chart', role: 'img', 'aria-label': `Club place by week: ${line.map((w) => `${plain(w.week.name)} ${w.place ? ordinal(w.place) : 'not driven'}`).join(', ')}` },
    Array.from({ length: last }, (_, i) => svg('path', { d: `M2 ${y(i + 1)}H98`, class: 'grid' })),
    runs.filter((r) => r.length > 1).map((r) => svg('path', { d: `M${r.map((p) => p.map((v) => v.toFixed(1)).join(' ')).join('L')}`, class: 'line', pathLength: 100 })),
    line.map((w, i) => (w.place ? [svg('circle', { cx: x(i), cy: y(w.place), r: 3.3, class: w.place === 1 ? 'win' : '' }), text(x(i), y(w.place) + 1.35, w.place, w.place === 1 ? 'win' : '')] : [])),
    text(x(0), H - 1, plain(line[0].week.name).replace('Week ', 'W'), 'axis'), line.length > 1 ? text(x(line.length - 1), H - 1, plain(line.at(-1).week.name).replace('Week ', 'W'), 'axis') : []);
}

const carBox = (color, cls = '') => {
  const box = h('div', { class: `wr-car ${cls}` });
  requestAnimationFrame(() => mountRealCar(box, { body: paint(color) }).catch((e) => console.warn('No 3D car in Wrapped:', e.message)));
  return box;
};

// ---------- the slides ----------------------------------------------------------

// Everything is in the past tense, so "You" and a name both fit.
function slidesFor(m, data, ctx) {
  const { nameOf, colorOf, cards, mine } = ctx;
  const name = nameOf(m.id); const You = mine ? 'You' : name; const Your = mine ? 'Your' : `${name}’s`;
  const season = plain(data.season.name); const color = colorOf(m.id);
  const slides = [];
  const add = (cls, make, style) => slides.push({ cls, make, style });

  add('start', () => [
    h('div', { class: 'wr-lights', 'aria-hidden': 'true' }, [0, 1, 2].map((i) => h('i', { style: `--i: ${i}` }))),
    h('div', { class: 'wr-title' }, up(1, 'wr-kicker', `${name}, this was`), up(2, 'wr-huge', season.split(' ').map((w) => [w, h('br')]), h('span', { class: 'wr-hot' }, 'Wrapped'))),
    h('div', { class: 'wr-floor', 'aria-hidden': 'true' }, h('i')), carBox(color, 'drive-in'),
    data.over ? null : up(5, 'wr-small', `Season so far. It ends ${new Date(data.season.end * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.`)]);

  const lines = m.uids.map((u) => cards[u]?.line).filter(Boolean).slice(0, 36);
  add('tracks', () => [
    h('div', { class: 'wr-wall', 'aria-hidden': 'true' }, lines.map((d, i) => svg('svg', { viewBox: '0 0 100 60', style: `--i: ${i}` }, svg('path', { d, pathLength: 100 })))),
    h('div', { class: 'wr-foot' }, up(1, 'wr-lead', `${You} finished`), bigNumber(m.driven), up(3, 'wr-lead', m.driven === 1 ? 'map' : 'different maps'),
      up(5, 'wr-text', `${m.mapCount === m.driven ? 'Every single one' : `Out of ${m.mapCount}`} this season${m.weeksPlayed ? `, across ${many(m.weeksPlayed, 'Weekly Shorts week')}` : ''}.`))]);

  const medals = m.medals.author + m.medals.gold + m.medals.silver + m.medals.bronze;
  if (medals) {
    const kind = m.medals.author ? 'author' : 'gold'; const n = m.medals[kind] || medals;
    add('medals', () => [
      h('div', { class: 'wr-pile', 'aria-hidden': 'true' }, Array.from({ length: Math.min(n, 60) }, (_, i) => h('img', { src: `img/medals/${kind}.svg`, alt: '', style: `--i: ${i}; --r: ${(i * 47) % 70 - 35}deg; --x: ${(i * 31) % 9 - 4}; --y: ${(i * 53) % 11 - 5}` }))),
      h('div', { class: 'wr-foot' }, up(1, 'wr-lead', `${You} took home`), bigNumber(n), up(3, 'wr-lead', `${m.medals[kind] ? `${kind} ` : ''}${n === 1 ? 'medal' : 'medals'}`),
        kind === 'author' ? up(5, 'wr-text', [m.medals.gold && `${m.medals.gold} gold`, m.medals.silver && `${m.medals.silver} silver`, m.medals.bronze && `${m.medals.bronze} bronze`].filter(Boolean).join(', ') || 'And nothing less. Not one.') : null)]);
  }

  if (m.firsts) {
    add('firsts', () => [chevrons('a'), chevrons('b'), h('div', { class: 'wr-mid' },
      up(1, 'wr-lead', `${You} finished 1st in the club on`), bigNumber(m.firsts), up(3, 'wr-lead', m.firsts === 1 ? 'map' : 'maps'),
      up(5, 'wr-text', [m.seasonFirsts && `${m.seasonFirsts} in the ${season} campaign`, m.weekFirsts && `${m.weekFirsts} in Weekly Shorts`].filter(Boolean).join(', '), '.', m.wins ? ` Plus ${many(m.wins, 'whole week')} won.` : ''))]);
  } else if (m.nearest) {
    add('firsts', () => [chevrons('a'), chevrons('b'), h('div', { class: 'wr-mid' },
      up(1, 'wr-lead', `${You} came this close to a club 1st`), up(2, 'wr-gap', (m.nearest.toFirst / 1000).toFixed(3)), up(3, 'wr-lead', 'seconds'),
      up(5, 'wr-text', `On ${mapName(m.nearest.map)}. Next season, maybe.`))]);
  }

  if (m.snipes || m.sniped) {
    add('snipes', () => [crosshair(), h('div', { class: 'wr-mid' },
      up(1, 'wr-lead', m.snipes ? `${You} sniped` : `${You} got sniped`), bigNumber(m.snipes || m.sniped), up(3, 'wr-lead', m.snipes ? `club 1st${m.snipes === 1 ? '' : 's'} from someone else` : (m.sniped === 1 ? 'time' : 'times'))),
    h('div', { class: 'wr-duo' },
      m.victim ? up(5, 'wr-fact', h('span', {}, 'Favourite target'), h('b', {}, nameOf(m.victim.id)), h('span', {}, `${m.victim.n} times`.replace(/^1 times/, 'once'))) : null,
      m.sniper ? up(6, 'wr-fact', h('span', {}, 'Lost most 1sts to'), h('b', {}, nameOf(m.sniper.id)), h('span', {}, `${m.sniper.n} of ${m.sniped}`)) : null)]);
  }

  if (m.best) {
    const b = m.best; const line = cards[b.map.uid]?.line;
    add('best', () => [h('div', { class: 'wr-foot head' }, up(1, 'wr-lead', `${Your} map of the season`), up(2, 'wr-map', mapName(b.map))),
      line ? road(line) : ring(),
      h('div', { class: 'wr-foot' }, up(4, 'wr-gap', fmtTime(b.time)),
        up(5, 'wr-text', b.place === 1 ? `1st in the club, ${secs(b.gap)} clear of ${nameOf(b.next)}.` : `${ordinal(b.place)} of ${b.of} in the club, ${secs(b.toFirst)} from 1st.`))]);
  }

  const p = powerHour(m.dates);
  if (p) {
    add('hours', () => [up(1, 'wr-lead', `${Your} power hour`), dial(p),
      h('div', { class: 'wr-foot' }, up(4, 'wr-gap', `${hour(p.hour)} to ${hour((p.hour + 1) % 24)}`), up(5, 'wr-text', `${p.n} of ${mine ? 'your' : 'their'} ${p.of} dated bests came in that hour, in your local time.`))]);
  }

  if (m.weeksPlayed > 1) {
    const best = Math.min(...m.line.filter((x) => x.place).map((x) => x.place)); const times = m.line.filter((x) => x.place === best);
    add('weeks', () => [h('div', { class: 'wr-foot head' }, up(1, 'wr-lead', `${Your} Weekly Shorts`), up(2, 'wr-map', m.wins ? `${many(m.wins, 'win')}, ${many(m.podiums, 'podium')}` : `Best finish: ${ordinal(best)}`)),
      weekChart(m.line),
      h('div', { class: 'wr-foot' }, m.bestRank ? [up(5, 'wr-gap', `#${m.bestRank.rank.toLocaleString()}`), up(6, 'wr-text', `in the world in ${plain(m.bestRank.week.name)}, ${mine ? 'your' : 'their'} best week.`)]
        : up(5, 'wr-text', `${ordinal(best)} in ${plain(times.at(-1).week.name)}.`))]);
  }

  if (m.rival) {
    const r = m.rival; const share = Math.max(18, Math.min(82, (m.rival.won / Math.max(1, r.won + r.lost)) * 100));
    add('rival', () => [h('div', { class: 'wr-split', 'aria-hidden': 'true' }),
      h('div', { class: 'wr-side' }, up(1, 'wr-lead', 'The big rivalry'), up(2, 'wr-name', name), bigNumber(r.won)),
      h('div', { class: 'wr-side them' }, bigNumber(r.lost), up(3, 'wr-name', nameOf(r.id)),
        up(5, 'wr-text', `Who was faster, over ${many(r.of, 'shared map')}.${r.took + r.gave ? ` ${mine ? 'You' : name} sniped ${r.took}, ${nameOf(r.id)} sniped ${r.gave}.` : ''}`))],
    `--a: ${color}; --b: ${colorOf(r.id) === color ? '#e8ebf1' : colorOf(r.id)}; --cut: ${share}%`);
  }

  add('type', () => [chevrons('a'), h('div', { class: 'wr-foot head' }, up(1, 'wr-lead', `${mine ? 'You were' : `${name} was`}`), up(3, 'wr-huge', m.type.title), up(5, 'wr-text', m.type.line)),
    carBox('#10141c', 'reveal'), up(6, 'wr-pill', cap(m.type.why))], `--a: ${color}`);

  add('card', () => {
    const slot = h('div', { class: 'wr-poster' }, h('span', { class: 'sr', role: 'status' }, 'Making the picture…'));
    const poster = ctx.poster();
    poster.then((canvas) => { canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', posterText(m, data, ctx)); slot.replaceChildren(canvas); });
    return [slot, h('div', { class: 'wr-actions' }, shareButtons(poster, m, data, ctx))];
  });
  return slides;
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// ---------- sharing ---------------------------------------------------------------

const posterText = (m, data, { nameOf }) => `${nameOf(m.id)}, ${plain(data.season.name)} Wrapped: ${m.type.title}. ${many(m.firsts, 'club 1st')}, ${many(m.snipes, 'snipe')}, ${many(m.medals.author, 'author medal')}.`;

function shareButtons(poster, m, data, ctx) {
  const file = `${ctx.nameOf(m.id)}-${plain(data.season.name)}-wrapped.png`.toLowerCase().replace(/[^a-z0-9.]+/g, '-');
  const png = () => poster.then((c) => new Promise((ok, no) => { c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/png'); }));
  const save = async () => {
    const url = URL.createObjectURL(await png());
    h('a', { href: url, download: file }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10e3);
    ctx.toast('Picture saved.');
  };
  // Made ahead of time: phones only open the share sheet straight after a tap.
  let ready = null; png().then((b) => { ready = new File([b], file, { type: 'image/png' }); }).catch(() => {});
  const send = async () => {
    if (!ready || !navigator.canShare?.({ files: [ready] })) return save();
    try { await navigator.share({ files: [ready] }); } catch (e) { if (e.name !== 'AbortError') await save(); }
  };
  const copy = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]); ctx.toast('Picture copied. Paste it in Discord.'); } catch { await save(); }
  };
  const button = (label, onclick, cls = '') => h('button', { type: 'button', class: `wr-btn ${cls}`, onclick }, label);
  const phone = matchMedia('(pointer: coarse)').matches && navigator.canShare;
  return [phone ? button('Share picture', send, 'main') : button('Copy picture', copy, 'main'), button('Save', save), button('Link', () => ctx.shareLink())];
}

// The picture itself, 1080 x 1350: what Discord shows without cropping.
async function drawPoster(m, data, ctx) {
  const { nameOf, colorOf, cards } = ctx; const W = 1080; const H = 1350; const color = colorOf(m.id); const ink = '#0b0f17';
  await document.fonts.load('italic 900 100px "Exo 2"').catch(() => {});
  const car = await carPicture({ body: paint(color), width: 1080, height: 620, angle: 0.72 }).catch(() => null);
  const canvas = h('canvas', { width: W, height: H }); const g = canvas.getContext('2d');
  const font = (px, weight = 900) => { g.font = `italic ${weight} ${px}px "Exo 2", system-ui, sans-serif`; };
  const text = (s, x, y, { px, weight, fill = ink, max = W - 2 * 64, align = 'left' }) => {
    let size = px; font(size, weight);
    while (g.measureText(s).width > max && size > 18) font(size -= 2, weight);
    g.textAlign = align; g.fillStyle = fill; g.fillText(s, x, y); return size;
  };
  // Still too long at the smallest size a reader can manage: cut it short.
  const clip = (s, px, max) => { font(px, 800); let out = s; while (g.measureText(out).width > max && out.length > 1) out = `${out.slice(0, -2).trimEnd()}…`; return out; };
  const chev = (x, y, s, fill) => { g.fillStyle = fill; g.beginPath(); [[0, 0], [0.45, 0], [0.95, 0.5], [0.45, 1], [0, 1], [0.5, 0.5]].forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](x + a * s, y + b * s)); g.closePath(); g.fill(); };

  g.fillStyle = color; g.fillRect(0, 0, W, H);
  g.globalAlpha = 0.13; for (let i = 0; i < 5; i++) chev(-60 + i * 250, -40, 440, '#fff'); g.globalAlpha = 1;
  text(plain(data.season.name).toUpperCase(), 64, 100, { px: 40, max: 460 });
  text(data.over ? 'WRAPPED' : 'WRAPPED SO FAR', W - 64, 100, { px: 40, align: 'right', max: 460 });
  text(nameOf(m.id).toUpperCase(), 58, 262, { px: 176, max: W - 120 });

  // The road band, with boost arrows and the car.
  g.fillStyle = ink; g.beginPath(); g.moveTo(0, 372); g.lineTo(W, 300); g.lineTo(W, 772); g.lineTo(0, 844); g.closePath(); g.fill();
  g.save(); g.clip();
  const glow = g.createRadialGradient(660, 600, 20, 660, 600, 520); glow.addColorStop(0, `${color}88`); glow.addColorStop(1, `${color}00`); g.fillStyle = glow; g.fillRect(0, 280, W, 600);
  for (let i = 0; i < 4; i++) { g.globalAlpha = 0.25 + i * 0.22; chev(20 + i * 86, 560 - i * 5.5, 118, i % 2 ? '#ff3b30' : '#ffc61a'); } g.globalAlpha = 1;
  g.restore();
  if (car) g.drawImage(car, 130, 268, 1080, 620);
  text(m.type.title.toUpperCase(), 64, 452, { px: 84, fill: '#fff', max: 640 });

  const stats = [[m.firsts, m.firsts === 1 ? 'club 1st' : 'club 1sts'], [m.snipes, m.snipes === 1 ? 'snipe' : 'snipes'], [m.medals.author, m.medals.author === 1 ? 'author medal' : 'author medals'], [m.standing && ordinal(m.standing.place), 'in the club'],
    [m.driven, 'maps driven'], [m.podiums, 'weekly top 3s'], [m.medals.gold, 'gold medals']].filter(([n]) => n).slice(0, 4);
  stats.forEach(([n, label], i) => { const x = 64 + i * 244; text(String(n), x - 4, 985, { px: 118, max: 220 }); text(label, x, 1028, { px: 29, weight: 700, max: 214 }); });

  g.fillStyle = ink; g.fillRect(64, 1066, W - 128, 3);
  if (m.best) {
    const line = cards[m.best.map.uid]?.line;
    if (line) { g.save(); g.translate(64, 1092); g.scale(1.75, 1.75); g.lineWidth = 6; g.lineJoin = g.lineCap = 'round'; g.strokeStyle = ink; g.stroke(new Path2D(line)); g.restore(); }
    const x = line ? 262 : 64; const max = 560 - x;
    text('Best map', x, 1118, { px: 29, weight: 700 }); text(clip(mapName(m.best.map), 31, max), x, 1164, { px: 40, weight: 800, max });
    text(fmtTime(m.best.time), x, 1206, { px: 34, weight: 700 });
  }
  if (m.rival) {
    text('Biggest rival', 620, 1118, { px: 29, weight: 700 }); text(clip(nameOf(m.rival.id), 31, 390), 620, 1164, { px: 40, weight: 800, max: 390 });
    text(`${m.rival.won} – ${m.rival.lost} on shared maps`, 620, 1206, { px: 34, weight: 700, max: 396 });
  }
  g.fillStyle = ink; g.fillRect(0, 1256, W, 94);
  text(ctx.club, 64, 1314, { px: 34, weight: 800, fill: '#fff', max: 440 });
  if (car) text('Car model: amogusstrikesback2, CC BY 4.0', W - 64, 1312, { px: 22, weight: 500, fill: '#aab3c2', align: 'right', max: 480 });
  return canvas;
}

// ---------- the player --------------------------------------------------------------

export function wrappedStory(m, data, ctx) {
  let made = null; ctx.poster = () => (made ??= drawPoster(m, data, ctx));
  const slides = slidesFor(m, data, ctx);
  const title = `${ctx.nameOf(m.id)}’s ${plain(data.season.name)} Wrapped`;
  const back = `#wrapped/all/${data.season.campaignId}`;
  let at = -1; let paused = calm();

  const bars = h('div', { class: 'wr-bars', 'aria-hidden': 'true' }, slides.map(() => h('i', {}, h('b'))));
  const holder = h('div', { class: 'wr-slides', 'aria-live': 'polite' });
  const pause = h('button', { type: 'button', class: 'wr-icon', onclick: () => setPaused(!paused) });
  const setPaused = (v) => { paused = v; root.classList.toggle('paused', v); pause.textContent = v ? '▶' : '❚❚'; pause.setAttribute('aria-label', v ? 'Play' : 'Pause'); };

  // Tap the left third to go back, the rest to go on; hold to stop the clock.
  const zone = (cls, step) => {
    let down = 0;
    const free = () => root.classList.remove('held');
    return h('div', { class: `wr-zone ${cls}`, 'aria-hidden': 'true', onpointerdown: () => { down = performance.now(); root.classList.add('held'); }, onpointerleave: free, onpointercancel: free,
      onpointerup: () => { free(); if (performance.now() - down < 300) go(at + step); }, oncontextmenu: (e) => e.preventDefault() });
  };
  const arrow = (cls, label, step) => h('button', { type: 'button', class: `wr-arrow ${cls}`, 'aria-label': label, onclick: () => go(at + step) }, step < 0 ? '‹' : '›');
  const [prev, next] = [arrow('prev', 'Previous', -1), arrow('next', 'Next', 1)];

  const root = h('section', { class: 'wr-root', 'aria-label': title }, h('h2', { class: 'sr' }, title), prev,
    h('div', { class: 'wr-stage' }, holder, zone('back', -1), zone('on', 1), bars,
      h('div', { class: 'wr-top' }, h('span', { class: 'wr-who' }, ctx.avatar(m.id), ctx.nameOf(m.id)), pause, h('a', { class: 'wr-icon', href: back, 'aria-label': 'Close' }, '✕'))),
    next);

  function go(i) {
    if (i < 0 || i >= slides.length || i === at) return;
    const forward = i > at; at = i; const s = slides[i];
    const el = h('div', { class: `wr-slide wr-${s.cls} ${forward ? 'fwd' : 'rev'}`, style: s.style }, s.make());
    // The slide before stays underneath until the new one has wiped across it.
    for (const old of [...holder.children].slice(0, -1)) old.remove();
    const under = holder.lastElementChild; if (under) { under.inert = true; under.setAttribute('aria-hidden', 'true'); }
    holder.append(el);
    const done = () => { if (under?.isConnected) under.remove(); };
    if (calm() || !under) done(); else el.addEventListener('animationend', (e) => { if (e.target === el) done(); });
    [...bars.children].forEach((b, k) => { b.className = k < i ? 'done' : k === i ? 'now' : ''; });
    root.dataset.slide = s.cls; root.style.setProperty('--a', ctx.colorOf(m.id));
    prev.disabled = i === 0; next.disabled = i === slides.length - 1;
  }
  bars.addEventListener('animationend', () => go(at + 1));
  const onKey = (e) => {
    if (!root.isConnected) { document.removeEventListener('keydown', onKey); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'ArrowRight') go(at + 1); else if (e.key === 'ArrowLeft') go(at - 1);
    else if (e.key === 'Escape') location.hash = back;
    else if (e.key === ' ' && !e.target.closest?.('button, a')) { e.preventDefault(); setPaused(!paused); }
  };
  document.addEventListener('keydown', onKey);
  setPaused(paused); go(0);
  setTimeout(() => ctx.poster().catch(() => {}), 2500); // ready by the time they get there
  return root;
}

// ---------- everyone's ----------------------------------------------------------------

export function wrappedTickets(data, ctx) {
  const list = [...data.members.values()].sort((a, b) => (b.id === ctx.me) - (a.id === ctx.me) || (a.standing?.place ?? 99) - (b.standing?.place ?? 99));
  return h('div', { class: 'wr-tickets' }, list.map((m) => h('a', { class: `wr-ticket${m.id === ctx.me ? ' mine' : ''}`, href: `#wrapped/${m.id}/${data.season.campaignId}`, style: `--a: ${ctx.colorOf(m.id)}` },
    chevrons(), h('span', { class: 'wr-ticket-season' }, plain(data.season.name)), h('strong', {}, ctx.nameOf(m.id)), h('span', { class: 'wr-ticket-play' }, m.id === ctx.me ? '▶ Play yours' : '▶ Play'))));
}
