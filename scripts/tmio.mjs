// trackmania.io public API (no login). Used for display names, map names and
// medal times, and each member's Weekly Shorts world rank history (trophies).
import { makeClient } from './http.mjs';

const BASE = 'https://trackmania.io/api';

export function createTmio({ userAgent }) {
  // Be gentle with a community-run site: at most ~1 request per second.
  const http = makeClient({ userAgent, minGapMs: 1100, label: 'trackmania.io' });

  return {
    club: (clubId) => http(`${BASE}/club/${clubId}`),

    async clubMembers(clubId) {
      const out = [];
      for (let page = 0; page < 40; page++) {
        const data = await http(`${BASE}/club/${clubId}/members/${page}`);
        const members = data?.members ?? [];
        out.push(...members);
        if (!members.length || page + 1 >= (data?.page_max ?? 1)) break;
      }
      return out;
    },

    player: (accountId) => http(`${BASE}/player/${accountId}`),

    // kind: "seasonal" | "weeklyshorts"
    campaignList: (kind, page = 0) => http(`${BASE}/campaigns/${kind}/${page}`),
    campaign: (kind, id) => http(`${BASE}/campaign/${kind}/${id}`),

    trophies: (accountId, page) => http(`${BASE}/player/${accountId}/trophies/${page}`),
  };
}
