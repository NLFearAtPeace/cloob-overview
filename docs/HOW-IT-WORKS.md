# How it works

```
GitHub Action (every 2 h)
  due job      ── stops here until config.json has a club ID
  fetch job    ── has the Nadeo secrets, read-only access to the repo
    scripts/fetch.mjs  → Nadeo Core + Live APIs (club times, ranks, standings)
                       → trackmania.io (names, map names, weekly rank history)
                       → download links for members' ghosts and the map files
  replays job  ── no secrets, read-only access to the repo
    scripts/replays.mjs → downloads ghosts + map files (from Nadeo, no login)
                        → replays of each Weekly Shorts and season map
  publish job  ── never sees the secrets
    scripts/merge.mjs  → saves history to the `data` branch
    scripts/events.mjs → what's new since the last run (for Discord)
    scripts/changelog.mjs → changelog/ entries not posted yet (for Discord)
    site/ + data       → GitHub Pages
  notify job   ── only the Discord webhook, read-only access to the repo
    scripts/discord.mjs → posts what's new to Discord (skips if not set up)
```

- Club times come from Nadeo's records endpoint (personal bests of the club's
  members on each map), falling back to the club leaderboard endpoint.
- Without Nadeo secrets it still runs, using trackmania.io only: members, map
  lists and Weekly Shorts rank history, but no per-map times.
- Finished weeks are saved once they've been closed for 6 hours and never
  overwritten, so the history shows results as they were when the week ended.
- Replays: for each Weekly Shorts and current season map, every member's best run is read from
  their ghost, and a sketch of the map from the map file (`scripts/gbx/`). A
  map's replay is rebuilt only when someone's time on it changes, and a week's
  replays stop changing 6 hours after it ends, like its results. A Weekly
  Shorts week only gets replays once it has ended: while it runs, times are
  hidden, and a replay would show everyone's line and time.
- Improvements: each fetch is compared with the one saved before, and every
  time a member's personal best on a map changes (a faster time, or a newer
  "set at" date while times are hidden) it counts as one improvement. Checks
  are every 2 hours, so two improvements in between count as one.
- Hall of Fame (`site/achievements.js`): worked out in the browser from the
  saved history. For snipes, each saved map keeps `firstLog`, who held club 1st
  and when, updated on every merge; maps saved before that have it guessed
  from when each member's best was set. World rank tiers use each member's
  overall Weekly Shorts rank (per-map ranks aren't available to the portal's
  Nadeo account). The log is left out of the site while a week's times are secret.
- Season Wrapped: Home links to it from two weeks before a season ends until
  three weeks after. The Season page always does. Until the season ends it says
  "so far".
- Weekly Shorts times are hidden by Nadeo until the Sunday 17:00 UTC reveal; the
  site shows them as "hidden" until then.

Front end: `site/app.js` (pages and routing), `logic.js` (rules shared by the
pages: places, gaps, feed, rivalries; no DOM), `dom.js` (builds elements),
`ghosts.js` + `map3d.js` (replay viewer), `progress.js` (how far along the
course each run is, for order, gaps and sectors), `social.js` (comments),
`wrapped-data.js` + `wrapped.js` + `wrapped.css` (Season Wrapped: rules, story, looks).
`scripts/replay-cards.mjs` writes each course's outline when the site is built.

Comments are `worker/worker.js`, a Cloudflare Worker with one SQLite Durable
Object. The site leaves them out until `config.json` has the Worker's address.

## Security

- Your login details are never in the repo. Each copy of this project has its
  own GitHub secrets: they aren't in the files, and GitHub doesn't pass them on
  to forks or to copies made from the template.
- The dedicated server account is not your Ubisoft login, and you can delete it
  on trackmania.com at any time. It does belong to your Ubisoft account though:
  [misuse of the API could get either one restricted](https://webservices.openplanet.dev/auth/dedi),
  so don't raise how often the portal asks for data.
- The secrets are only available to the `fetch` job, and only on `main`. That job
  can't change the repo or the site. The `publish` job, which can, never sees them.
- The login and password are only ever sent to Nadeo's login endpoint
  (`prod.trackmania.core.nadeo.online`). The access token is kept in memory for
  the run and is never written to disk or logged.
- The Discord webhook URL is only available to the `notify` job, on `main`. It
  is only ever sent to `discord.com`'s webhook address (checked before use).
  Messages can't ping anyone, and names are escaped so they can't add links or
  formatting.
- No npm packages: the scripts use only Node's built-in modules.
- The Cloudflare token is only available to the *Deploy map comments*
  workflow, on `main`, and is only sent to `api.cloudflare.com`. It can edit
  Workers scripts and nothing else.
- Comments: posting needs the club code, which is never in the repo or on the
  site. Anyone who has it can post under any member's name (there are no
  logins). Posts are plain text, size-capped and rate-limited, and only the
  poster's browser or the admin code can delete them. Reading is effectively
  public. IPs are only kept hashed, for up to a day, for the limits.
- Ghost and map files are downloaded and read by the `replays` job, which has
  no secrets and can't change the repo or the site. It only downloads over
  https from Nadeo's hosts, never sends a login, caps file sizes, and its file
  readers bounds-check everything, so a broken file just fails that replay.
- *Update portal* only runs on its schedule or when you start it by hand, never
  for pull requests. Pull requests only run *Tests*, which has no secrets.
- The site is plain HTML. Names and map names are inserted as text, never as HTML.
- `test/mock-nadeo.mjs` checks that the credentials only go to the login
  endpoint and that no secret ends up in the output.

## What's public

- The website: anyone with the address can open it. It shows members' names,
  times and ranks.
- In a public repo, also the `data` branch (the saved history) and the
  workflow logs. Weekly Shorts times saved in the first 48 hours, before the
  site hides them, can be read there while the week is still running. Nadeo
  shows those times in that window anyway.
- Never: your Nadeo login, webhook address, Cloudflare token or club code.
