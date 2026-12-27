# Trackmania Club Overview

A free website and Discord bot for your Trackmania club. It collects everyone's
times on the seasonal campaign and Weekly Shorts, and turns them into
standings, replays, rivalries, a Hall of Fame and an end-of-season Wrapped. It
updates itself every couple of hours and carries your club's own name.

**[Set it up for your club →](docs/SETUP.md)** One person sets it up, with no
coding and no server to run. Everyone else just opens the website.

Made by **[Dean Cook](https://x.com/deanishes)** · **[OBSIDEA](https://obsidea.com.au/)**

![Home page: the season leader, this week's Weekly Shorts and a 3D car](docs/images/home.jpg)

<sub>Every player, time and map in these pictures is made up.</sub>

## What you get

### Standings and times
- **Season:** every member's time, medal and gap to the club best on all 25
  maps, plus the season standings.
- **Weekly Shorts:** the same for each week, with past weeks kept. While Nadeo
  hides the times, it still shows who's 1st, 2nd and 3rd in the club on each map
  where that can be told.
- **Map pages:** the club leaderboard, the world record and who has held 1st.

![Weekly Shorts standings](docs/images/weekly.jpg)

| Every time on every season map | One map's leaderboard |
| --- | --- |
| ![Season table with each member's time on each map](docs/images/season.jpg) | ![Map page with the club leaderboard and world record](docs/images/map.jpg) |

### Replays
- Everyone's best run on a map, raced side by side with the world record, from
  above or in 3D.
- Live standings and speed, a chart of where the time goes, and sector times.
- Share a link to an exact moment.

![A replay seen from above, with live standings](docs/images/replay.jpg)

| The same replay in 3D | Where the time goes |
| --- | --- |
| ![3D replay with the cars on the track](docs/images/replay-3d.jpg) | ![Gap chart and sector times](docs/images/replay-gaps.jpg) |

![All replays, each with its track outline](docs/images/replays.jpg)

### Rivalries and players
- **Rivalry pages:** any two members, map by map and week by week, and who's
  closing in.
- **Player pages:** weekly results, medals, rivals and next targets.
- **Who beats whom:** how often each member is faster than each other member.
- Pick your name at the top and your results are highlighted everywhere.

![A rivalry page between two players](docs/images/rivalry.jpg)

| A player's page | Who beats whom |
| --- | --- |
| ![Player page with medals, wins and next targets](docs/images/player.jpg) | ![Table of how often each member is faster than each other member](docs/images/who-beats-whom.jpg) |

### Hall of Fame
- 30 achievements showing everyone who has earned each: 7 all-time Legends, and
  23 that start fresh each season.

![Hall of Fame standings](docs/images/fame.jpg)

![Achievement cards with the members who earned them](docs/images/achievements.jpg)

### Discord bot (optional)
- Posts new weeks, final results, new club 1sts and changes in the live
  standings.
- A Trackmania fun fact every 48 hours.
- Your own news, when you add a file to [`changelog/`](changelog/README.md).

### Season Wrapped
- A full-screen story of each member's season: maps, medals, club 1sts, snipes,
  best map, rival and driver type.
- It ends in a picture to share.
- The home page links to it as each season ends.

| | | | |
| --- | --- | --- | --- |
| ![Opening slide](docs/images/wrapped-start.jpg) | ![Author medals](docs/images/wrapped-medals.jpg) | ![The big rivalry](docs/images/wrapped-rival.jpg) | ![The picture to share](docs/images/wrapped-card.jpg) |

![Everyone's Wrapped for the season](docs/images/wrapped-all.jpg)

### Works on phones

| Home | Weekly Shorts | Rivalry |
| --- | --- | --- |
| ![Home on a phone](docs/images/phone-home.jpg) | ![Weekly Shorts on a phone](docs/images/phone-weekly.jpg) | ![Rivalry on a phone](docs/images/phone-rivalry.jpg) |

### Comments (beta, optional)
- Comments and reactions on every map, for members who have your club code.

## Try it first

With [Node](https://nodejs.org) 20 or newer, this opens a demo with a made-up
club. No accounts needed:

```bash
npm run demo
```

Then go to http://localhost:8080.

## What you need

Only the person setting it up needs these. Members don't log in or give the
site any details.

| | For | Cost |
| --- | --- | --- |
| GitHub account | The website and the updates | Free (public repo) |
| Trackmania dedicated server account | Reading your club's times | Free |
| Your club's ID | Telling it which club to show | |
| Discord webhook | Bot posts (optional) | Free |
| Cloudflare account | Comments (beta, optional) | Free plan |

That person adds the dedicated server account's login once, as an encrypted
GitHub secret in the club's own copy. It's a separate account made just for
this, not anyone's Ubisoft login. It never appears in the files or on the
website, and nothing is sent to the makers of this project. [How it works and how it's secured](docs/HOW-IT-WORKS.md) covers the
details, including what's public.

## Make it yours

- **Name and club:** `config.json`
- **Colours:** the variables at the top of `site/style.css`
- **Fun facts:** `funfacts/facts.md`
- **Achievements:** `site/achievements.js`

It's plain HTML, CSS and JavaScript with no packages to install. Run the tests
with `npm run test:all` (Node 22). Issues and pull requests are welcome.

## Licence and credits

Made by [Dean Cook](https://x.com/deanishes), [OBSIDEA](https://obsidea.com.au/).

The code is under the [MIT licence](LICENSE). These parts have their own:

- **3D car:** ["trackmania 2020 carsport"](https://sketchfab.com/3d-models/trackmania-2020-carsport-c8b80bfc1ed1427eb37f3eba8d1ecfbf)
  by amogusstrikesback2, CC BY 4.0, compressed. Keep the credit in the page
  footer. [Details](site/models/README.md)
- **three.js** r170, MIT. [Licence](site/vendor/three/LICENSE)
- **Exo 2** font, SIL Open Font License. [Details](site/fonts/README.md)

Data comes from Nadeo's services and [trackmania.io](https://trackmania.io).
This is a fan project, not affiliated with or endorsed by Nadeo or Ubisoft.
