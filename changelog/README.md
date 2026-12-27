# Portal changelog

Each change that club members will notice gets one file here. After the next
website update, the bot posts it to the Discord channel (the same webhook as
the other portal posts), once. See `scripts/changelog.mjs`.

- Name: `YYYY-MM-DD-short-name.md` (lowercase, digits and dashes). Files are
  posted oldest name first.
- Optional first line `# Title` replaces the default
  title, "🏁 <your club> portal update". The site link is added at the top.
- Write it for the club, not for developers: short bullets about what they can
  now see or do. Discord markdown works (`**bold**`, `- ` bullets).
- Don't edit or rename an entry once it's posted: it won't post again.

Example:

```
🏆 **NEW: Hall of Fame**
- 30 achievements, each showing who has earned it
- Fun ones too: Sniper, Grudge Match, Photo Finish

👻 **NEW: World Record in replays**
- Race the world record ghost against the club's best runs
```
