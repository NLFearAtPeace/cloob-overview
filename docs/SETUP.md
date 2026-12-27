# Set it up for your club

Only one person needs to do this. Everyone else in the club just opens the
website: no login, nothing to install.

It's all done in the browser. Steps 1 to 5 give you a working website;
6 and 7 are optional. Everything your club needs to change is in `config.json`
and in your own repo's secrets.

**You need:** a free GitHub account, the Ubisoft account you play Trackmania
with, and a club in the game.

## 1. Make your own copy

Press **Use this template → Create a new repository**, and name it after your
club (the name becomes part of the web address).

- Choose **Public**. GitHub's free plan only publishes websites from public
  repos, and only there can you limit secrets to the `main` branch (steps 4, 6
  and 7). See [what's public](HOW-IT-WORKS.md#whats-public).
- Leave *Include all branches* off.

## 2. Put in your club

Open your club on [trackmania.io](https://trackmania.io/#/clubs). The number at
the end of the page's address is your club ID. In your repo, open
`config.json`, press the pencil, and set it:

```json
"clubId": 12345,
```

That's the only setting you have to change. The others:

| Setting | What it does |
| --- | --- |
| `clubName` | Name to show. Blank: your club's name in Trackmania |
| `siteUrl` | Only for a custom domain. Blank: your GitHub Pages address |
| `contact` | Sent to trackmania.io and Nadeo with each request so they can reach you. Blank: your repo's address |
| `weeksPerRun` | Weekly Shorts weeks to refresh each time |
| `trophyPagesPerRun` | Pages of rank history to read per member each time |
| `commentsApi` | Address of the comments service (step 7). Blank: no comments |

## 3. Turn on the website

Settings → Pages → *Build and deployment* → Source: **GitHub Actions**.

## 4. Connect to Nadeo

This is what gets your club's times and standings. Without it the site still
runs, but shows only members, map lists and past Weekly Shorts ranks.

1. On [trackmania.com](https://www.trackmania.com), sign in, open the
   **dedicated servers** page of your player profile, and create an account
   just for this portal. Save its **login** and **password**: the password is
   shown only once.
2. In your repo: Settings → Environments → **New environment**, named `nadeo`.
3. Under *Deployment branches and tags*, choose **Selected branches and tags**
   and add `main`.
4. Add two **environment secrets**: `NADEO_LOGIN` and `NADEO_PASSWORD`.

Never put these in a file, an issue or a chat. If one gets out, delete the
dedicated server account and make a new one.

## 5. First run

Actions → *Update portal* → **Run workflow**. This first time, set *weeks* to
`20` and *trophy pages* to `10` to fill in history. When it finishes, your site
is at the address shown in Settings → Pages.

From then on it updates itself about every 2 hours.

## 6. Discord posts (optional)

1. In Discord: channel settings → Integrations → Webhooks → **New Webhook**,
   then **Copy Webhook URL**. Treat it like a password.
2. In your repo: Settings → Environments → **New environment** named
   `discord`, limited to `main` like step 4, with one secret,
   `DISCORD_WEBHOOK_URL`.
3. Test it: Actions → *Discord test* → **Run workflow** sends a hello message.

The bot posts new weeks, final results, new club 1sts, live standings, and a
fun fact every 48 hours. No fun facts? Actions → *Fun fact* → **⋯** →
**Disable workflow**.

## 7. Map comments (beta, optional)

Comments and reactions need somewhere to be stored: a free Cloudflare account.

1. Create the account and open **Workers & Pages** once, so your `workers.dev`
   subdomain is created. Note your **Account ID** there.
2. My Profile → API Tokens → **Create Token** → *Create Custom Token*, with one
   permission: **Account → Workers Scripts → Edit**, for that account only.
3. In your repo: Settings → Environments → **New environment** named
   `cloudflare`, limited to `main`, with these secrets:
   - `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`
   - `CLUB_CODE`: a phrase of 8 or more characters that members type once to
     post. Share it privately.
   - `ADMIN_CODE` (optional): a different phrase that lets you delete anyone's
     comment.
4. Actions → *Deploy map comments* → **Run workflow**. Its summary shows an
   address. Put it in `config.json` as `commentsApi`. Comments appear after the
   next update.

## Something's not right

| What you see | What to do |
| --- | --- |
| "No club yet" | Set `clubId` in `config.json` (step 2) |
| The run fails at *configure-pages* | Turn on Pages (step 3) |
| Players and maps, but no times | Check the names and values of the two `nadeo` secrets (step 4) |
| Times say "Secret" | Normal: Nadeo hides Weekly Shorts times until the week ends |
| Updates stopped | GitHub can switch off schedules in public repos after 60 days without activity. Actions → *Update portal* → **Enable workflow** |

Still stuck? Open an issue, and never paste a password, webhook or token in it.

## Getting later improvements

Your copy doesn't update by itself. To take a newer version, copy over
everything from this repo except `config.json`, `changelog/` and `funfacts/`.
Your club's history is on your `data` branch and isn't touched.
