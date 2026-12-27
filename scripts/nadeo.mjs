// Nadeo Live API, authenticated with a dedicated server account.
// Docs: https://webservices.openplanet.dev
//
// The login and password are only ever sent to Nadeo's own login endpoint
// (CORE below). The access token is kept in memory for this run only.
import { makeClient } from './http.mjs';

const CORE = 'https://prod.trackmania.core.nadeo.online';
const LIVE = 'https://live-services.trackmania.nadeo.live';

export async function createNadeo({ login, password, userAgent }) {
  const http = makeClient({ userAgent, minGapMs: 400, label: 'Nadeo' });

  const basic = Buffer.from(`${login}:${password}`).toString('base64');
  async function getToken(audience) {
    let auth;
    try {
      auth = await http(`${CORE}/v2/authentication/token/basic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Basic ${basic}` },
        body: JSON.stringify({ audience }),
        retries: 1,
      });
    } catch (e) {
      throw new Error(`login failed (${e.message.replace(/ for .*/, '')}); check the NADEO_LOGIN and NADEO_PASSWORD secrets`);
    }
    if (!auth?.accessToken) throw new Error('login failed: no access token returned');
    return auth.accessToken;
  }
  // Live API (campaigns, leaderboards) and Core API (records) need separate tokens.
  const token = await getToken('NadeoLiveServices');
  const coreToken = await getToken('NadeoServices');

  const live = (path, opts = {}) =>
    http(LIVE + path, { ...opts, headers: { ...(opts.headers ?? {}), Authorization: `nadeo_v1 t=${token}` } });

  const core = (path) => http(CORE + path, { headers: { Authorization: `nadeo_v1 t=${coreToken}` } });

  return {
    // The current season and the one before it, newest first.
    async seasons() {
      const data = await live('/api/campaign/official?offset=0&length=2');
      return data?.campaignList ?? [];
    },

    async weeklyShorts(length) {
      // Fetched in small pages; the API may cap how many it returns at once.
      const out = [];
      while (out.length < length) {
        const want = Math.min(10, length - out.length);
        const data = await live(`/api/campaign/weekly-shorts?offset=${out.length}&length=${want}`);
        const list = data?.campaignList ?? [];
        out.push(...list);
        if (list.length < want) break;
      }
      return out;
    },

    async clubMembers(clubId) {
      const out = [];
      for (let offset = 0; offset < 10000; offset += 250) {
        const data = await live(`/api/token/club/${clubId}/member?offset=${offset}&length=250`);
        const list = data?.clubMemberList ?? [];
        out.push(...list);
        if (list.length < 250) break;
      }
      return out;
    },

    // Club members' personal bests on one map, best first.
    // One page of a club's map leaderboard, as Nadeo sends it (for the log).
    async clubMapTopRaw(clubId, mapUid, groupUid) {
      return live(`/api/token/leaderboard/group/${groupUid}/map/${mapUid}/club/${clubId}/top?offset=0&length=100`);
    },

    async clubMapTop(clubId, mapUid, groupUid = 'Personal_Best') {
      const out = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        const data = await live(
          `/api/token/leaderboard/group/${groupUid}/map/${mapUid}/club/${clubId}/top?offset=${offset}&length=100`,
        );
        const list = data?.top ?? [];
        out.push(...list);
        if (list.length < 100) break;
      }
      return out;
    },

    // The world's best time on a map: { accountId, score, position } or null.
    async mapWorldTop(mapUid, groupUid = 'Personal_Best') {
      const data = await live(`/api/token/leaderboard/group/${groupUid}/map/${mapUid}/top?onlyWorld=true&offset=0&length=1`);
      const world = (data?.tops ?? []).find((t) => t.zoneName === 'World') ?? data?.tops?.[0];
      const top = world?.top?.[0];
      return top?.accountId && top.score > 0 ? top : null;
    },

    // One page (up to 100) of a map's world leaderboard: [{ accountId, position, score }].
    // While Weekly Shorts times are secret the scores are hidden, but the order is still there.
    async mapTopPage(mapUid, groupUid, offset) {
      const data = await live(`/api/token/leaderboard/group/${groupUid}/map/${mapUid}/top?onlyWorld=true&offset=${offset}&length=100`);
      const world = (data?.tops ?? []).find((t) => t.zoneName === 'World') ?? data?.tops?.[0];
      return world?.top ?? [];
    },

    // Club standings for a whole campaign (season or week). position = rank within the club.
    async clubCampaignTop(clubId, groupUid) {
      const out = [];
      for (let offset = 0; offset < 10000; offset += 100) {
        const data = await live(`/api/token/leaderboard/group/${groupUid}/club/${clubId}/top?offset=${offset}&length=100`);
        const list = data?.top ?? [];
        out.push(...list);
        if (list.length < 100) break;
      }
      return out;
    },

    // One player's overall position in a whole campaign (season or week), by
    // points, not times, so it still answers while Weekly Shorts times are
    // secret. Returns { sp, zones: [{ zoneName, ranking: { position } }] },
    // or {} for an unknown player or group.
    async campaignRanking(groupUid, accountId) {
      return live(`/api/token/leaderboard/group/${groupUid}?accountId=${encodeURIComponent(accountId)}`);
    },

    // Personal bests of the given accounts on one map (Core API). Needs the map's ID, not its UID.
    async mapRecordsByAccounts(mapId, accountIds, hasClones = false) {
      const mode = hasClones ? 'TimeAttackClone' : 'TimeAttack';
      const out = [];
      for (let i = 0; i < accountIds.length; i += 100) {
        const ids = accountIds.slice(i, i + 100).join(',');
        const data = await core(`/v2/mapRecords/by-account/?accountIdList=${ids}&mapId=${mapId}&gameMode=${mode}`);
        if (Array.isArray(data)) out.push(...data);
      }
      return out;
    },

    // Map details (mapId, name, fileUrl for the .Map.Gbx) by map UID (Core API).
    async mapsByUid(uids) {
      for (const path of ['/maps/by-uid/?mapUidList=', '/maps/?mapUidList=']) {
        try {
          const data = await core(path + uids.join(','));
          if (Array.isArray(data) && data.length) return data;
        } catch { /* try the older endpoint */ }
      }
      return [];
    },

    // Download a file a record points to (a ghost). The Core token is only
    // ever attached for Nadeo's own hosts. Returns { bytes, status, auth }.
    async download(url) {
      const u = new URL(url);
      const nadeoHost = /(^|\.)nadeo\.(online|live)$/.test(u.hostname);
      const tries = nadeoHost ? [false, true] : [false];
      let status = 0;
      for (const auth of tries) {
        const res = await fetch(url, {
          headers: { 'User-Agent': userAgent, ...(auth ? { Authorization: `nadeo_v1 t=${coreToken}` } : {}) },
        });
        status = res.status;
        if (res.ok) return { bytes: Buffer.from(await res.arrayBuffer()), status, auth };
      }
      return { bytes: null, status, auth: null };
    },

    // World position a time would have on a map (one time per request).
    // Throws with the start of the response if it has no position in it.
    async worldPositionFor(mapUid, score, { groupUid = 'Personal_Best', onlyWorld = true } = {}) {
      const data = await live(
        `/api/token/leaderboard/group/${groupUid}/map/${mapUid}/surround/0/0?score=${score}${onlyWorld ? '&onlyWorld=true' : ''}`,
      );
      const tops = data?.tops ?? [];
      const world = tops.find((t) => t.zoneName === 'World') ?? tops[0];
      const entries = world?.top ?? [];
      const hit = entries.find((e) => e.score === score) ?? entries[0];
      if (!hit?.position) {
        // Public leaderboard data only; logged so the response shape can be checked.
        throw new Error(`no position in response: ${JSON.stringify(data).slice(0, 300)}`);
      }
      return hit.position;
    },

    // World positions for times. entries: [{ mapUid, score, groupUid? }], each map at most once, up to 50.
    // Returns the raw response: [{ mapUid, zones: [{ zoneName, ranking: { position } }] }].
    async worldPositions(entries) {
      if (!entries.length) return [];
      const query = entries.map((e) => `scores[${e.mapUid}]=${e.score}`).join('&');
      const body = JSON.stringify({ maps: entries.map((e) => ({ mapUid: e.mapUid, groupUid: e.groupUid ?? 'Personal_Best' })) });
      const data = await live(`/api/token/leaderboard/group/map?${query}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      return Array.isArray(data) ? data : [];
    },
  };
}
