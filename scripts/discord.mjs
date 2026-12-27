// Posts the messages from scripts/events.mjs to a Discord channel webhook.
//
//   DISCORD_WEBHOOK_URL=... node scripts/discord.mjs out/events.json
//   DISCORD_WEBHOOK_URL=... node scripts/discord.mjs --hello   (test message)
//
// The webhook URL is a secret (anyone who has it can post in the channel):
// it lives only in the GitHub `discord` environment and is only ever sent
// to Discord's own webhook address. Nothing in a message can ping anyone
// (allowed_mentions is empty), and names are escaped so they can't format.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.mjs';

export const hello = (clubName) => `Hey, I’m the ${clubName || 'club’s Trackmania'} bot. I’ll let you know about updated times.`;

const MAX_PER_RUN = 10;

// Only a real Discord webhook address.
export function checkWebhook(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('DISCORD_WEBHOOK_URL is not a URL'); }
  const ok = u.protocol === 'https:' && ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'].includes(u.hostname)
    && /^\/api\/webhooks\/\d+\/[\w-]+\/?$/.test(u.pathname) && !u.username && !u.password && !u.port;
  if (!ok) throw new Error('DISCORD_WEBHOOK_URL is not a Discord webhook address');
  return u;
}

// Stops Discord markdown, mentions and links in names from doing anything.
export const escape = (s) => String(s ?? '')
  .replace(/([\\*_~`|>#[\]()<])/g, '\\$1')
  .replace(/@/g, '@\u200b') // no @everyone even if mentions were allowed
  .slice(0, 3500);

// Changelog entries (scripts/changelog.mjs) come from files in this repo, so
// their Discord formatting is kept; mentions still can't ping anyone.
export function payload(e) {
  const embed = e.markdown
    ? { title: String(e.title).slice(0, 250), description: String(e.text).replace(/@/g, '@\u200b').slice(0, 4000), color: 0xffb020 }
    : { title: escape(e.title).slice(0, 250), description: escape(e.text), color: 0x27c4ff };
  if (e.url && /^https:\/\//.test(e.url)) embed.url = e.url;
  return { username: 'Club Portal', allowed_mentions: { parse: [] }, embeds: [embed] };
}

async function post(url, body) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (res.ok) return;
    if (res.status === 429) { // rate limited: wait as told (capped), then retry
      const wait = Math.min(10, Number((await res.json().catch(() => ({}))).retry_after) || 2);
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    throw new Error(`Discord answered HTTP ${res.status}`); // never echo the URL
  }
  throw new Error('Discord kept rate-limiting');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [eventsPath = 'out/events.json'] = process.argv.slice(2);
  const test = eventsPath === '--hello';
  const raw = process.env.DISCORD_WEBHOOK_URL;
  if (!raw) {
    // The test message should fail loudly; the regular update just skips.
    if (test) { console.log('::error::No DISCORD_WEBHOOK_URL secret in the discord environment.'); process.exit(1); }
    console.log('No DISCORD_WEBHOOK_URL set: nothing posted.'); process.exit(0);
  }
  const url = checkWebhook(raw);
  const cfg = await loadConfig();
  const list = test ? [{ title: '👋 Hello', text: hello(cfg.clubName), url: cfg.siteUrl }] : JSON.parse(await readFile(eventsPath, 'utf8'));
  if (list.length > MAX_PER_RUN) console.log(`::warning::${list.length} messages, posting the first ${MAX_PER_RUN}`);
  let sent = 0;
  for (const e of list.slice(0, MAX_PER_RUN)) {
    try { await post(url, payload(e)); sent++; } catch (err) {
      if (test) { console.log(`::error::${err.message}`); process.exit(1); }
      console.log(`::warning::${e.title}: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  console.log(`Posted ${sent} of ${Math.min(list.length, MAX_PER_RUN)} message(s) to Discord.`);
}
