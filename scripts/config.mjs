// The club's settings: config.json, with the blanks filled in.
//
//   clubId       the number of your club (see docs/SETUP.md). 0 = not set up yet
//   clubName     optional: shown instead of the club's name in Trackmania
//   siteUrl      optional: only for a custom domain. Worked out from the repo's
//                name on GitHub Actions
//   contact      optional: sent to trackmania.io and Nadeo with each request, so
//                they can reach you. Your repo's address is used when blank
//   weeksPerRun, trophyPagesPerRun, commentsApi: see docs/SETUP.md
//
//   node scripts/config.mjs --check   says whether the club ID is set
import { appendFile, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const APP_NAME = 'Trackmania Club Overview';
export const APP_ID = 'trackmania-club-overview';

// owner/repo → where GitHub Pages puts it.
export function pagesUrl(repository) {
  const [owner, repo] = String(repository ?? '').split('/');
  if (!owner || !repo) return '';
  const host = `${owner.toLowerCase()}.github.io`;
  return repo.toLowerCase() === host ? `https://${host}/` : `https://${host}/${repo}/`;
}

export function withDefaults(cfg, env = process.env) {
  const text = (v) => String(v ?? '').trim();
  const repo = text(env.GITHUB_REPOSITORY);
  const siteUrl = text(cfg.siteUrl) || pagesUrl(repo);
  const contact = text(cfg.contact) || (repo ? `https://github.com/${repo}` : 'local run');
  const clubId = Number(cfg.clubId);
  return {
    ...cfg,
    clubId: Number.isSafeInteger(clubId) && clubId > 0 ? clubId : 0,
    clubName: text(cfg.clubName),
    siteUrl: siteUrl && !siteUrl.endsWith('/') ? `${siteUrl}/` : siteUrl,
    contact,
    userAgent: `${APP_ID} / ${contact}`,
  };
}

export async function loadConfig(env = process.env) {
  return withDefaults(JSON.parse(await readFile(new URL('../config.json', import.meta.url), 'utf8')), env);
}

export const NOT_SET_UP = 'No club yet: put your club’s ID in config.json as "clubId" (docs/SETUP.md, step 2).';

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { clubId } = await loadConfig();
  const set = clubId > 0;
  // A scheduled run in a repo that isn't set up just stops here, quietly.
  // Starting one by hand should say what's missing.
  const byHand = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  console.log(set ? `Club ${clubId}` : `${byHand ? '::error::' : '::notice::'}${NOT_SET_UP}`);
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `set=${set}\n`);
  if (!set && byHand) process.exit(1);
}
