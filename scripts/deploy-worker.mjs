// Deploys worker/worker.js (map comments) to Cloudflare with the REST API,
// so no npm packages or wrangler are needed. Run by .github/workflows/worker.yml.
//
//   CLOUDFLARE_API_TOKEN    token with Account > Workers Scripts > Edit
//   CLOUDFLARE_ACCOUNT_ID   the account's id
//   CLUB_CODE               what members type to post (at least 8 characters)
//   ADMIN_CODE              optional: lets you delete anyone's comment
//
// Uploads worker.js, binds the Durable Object (SQLite storage), turns on the
// <name>.<subdomain>.workers.dev address and prints it.

import { readFile, appendFile } from 'node:fs/promises';
import { loadConfig } from './config.mjs';

const NAME = 'trackmania-club-overview-comments';
const API = 'https://api.cloudflare.com/client/v4';
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) {
  console.log('::notice::Cloudflare isn’t set up yet (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID missing), so the Worker wasn’t deployed.');
  process.exit(0);
}

const { CLUB_CODE = '', ADMIN_CODE = '' } = process.env;
if (CLUB_CODE.trim().length < 8) throw new Error('Set the CLUB_CODE secret (at least 8 characters): without it nobody could post.');
if (ADMIN_CODE && (ADMIN_CODE.trim().length < 8 || ADMIN_CODE.trim() === CLUB_CODE.trim())) throw new Error('ADMIN_CODE must be at least 8 characters and different from CLUB_CODE.');

const cfg = await loadConfig();
const site = new URL(cfg.siteUrl);

async function cf(method, path, body, headers = {}) {
  const res = await fetch(`${API}${path}`, { method, body, headers: { Authorization: `Bearer ${token}`, ...headers } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    const msg = (data.errors ?? []).map((e) => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`;
    const err = new Error(`${method} ${path.replace(account, '<account>')} failed: ${msg}`);
    err.codes = (data.errors ?? []).map((e) => e.code); err.text = msg;
    throw err;
  }
  return data.result;
}

const modules = { 'worker.js': await readFile('worker/worker.js', 'utf8') };

function form(withMigration) {
  const metadata = {
    main_module: 'worker.js',
    compatibility_date: '2025-09-01',
    bindings: [
      { type: 'durable_object_namespace', name: 'BOARD', class_name: 'Board' },
      { type: 'plain_text', name: 'ALLOWED_ORIGINS', text: site.origin },
      { type: 'secret_text', name: 'CLUB_CODE', text: CLUB_CODE.trim() },
      ...(ADMIN_CODE ? [{ type: 'secret_text', name: 'ADMIN_CODE', text: ADMIN_CODE.trim() }] : []),
      { type: 'plain_text', name: 'SITE_DATA', text: new URL('data', cfg.siteUrl).href },
    ],
    ...(withMigration ? { migrations: { new_tag: 'v1', new_sqlite_classes: ['Board'] } } : {}),
  };
  const f = new FormData();
  f.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  for (const [name, code] of Object.entries(modules)) f.append(name, new Blob([code], { type: 'application/javascript+module' }), name);
  return f;
}

const path = `/accounts/${account}/workers/scripts/${NAME}`;
try {
  await cf('PUT', path, form(true));
} catch (e) {
  // The storage already exists (migration v1 was applied by an earlier deploy).
  console.log(`First upload refused: ${e.text}`);
  if (!/migration/i.test(e.text ?? '')) throw e;
  console.log('Storage already set up; updating the code only.');
  await cf('PUT', path, form(false));
}
console.log(`Uploaded ${NAME}.`);

await cf('POST', `${path}/subdomain`, JSON.stringify({ enabled: true, previews_enabled: false }), { 'Content-Type': 'application/json' });
let url = '(open Workers & Pages in the Cloudflare dashboard once to create your workers.dev subdomain)';
try {
  const sub = await cf('GET', `/accounts/${account}/workers/subdomain`);
  if (sub?.subdomain) url = `https://${NAME}.${sub.subdomain}.workers.dev`;
} catch (e) { console.log(e.message); }
console.log(`Comments: ${url}`);
console.log(`The site needs "commentsApi": "${url}" in config.json.`);
if (process.env.GITHUB_STEP_SUMMARY) {
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `### Map comments deployed\n\n\`${url}\`\n\nThe portal uses it when config.json has \`"commentsApi": "${url}"\`.\n`);
}
const current = (cfg.commentsApi ?? '').replace(/\/$/, '');
if (url.startsWith('https://') && current && current !== url) console.log(`::warning::config.json commentsApi is ${current}, but the Worker is at ${url}.`);
