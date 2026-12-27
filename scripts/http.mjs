// Small JSON-over-HTTP helper with pacing and retries. No dependencies.
// Error messages include the URL but never request headers, so credentials
// and tokens can't end up in logs.

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function makeClient({ userAgent, minGapMs, label }) {
  let last = 0;

  return async function request(url, { method = 'GET', headers = {}, body, retries = 3 } = {}) {
    for (let attempt = 0; ; attempt++) {
      const wait = last + minGapMs - Date.now();
      if (wait > 0) await sleep(wait);
      last = Date.now();

      let res;
      try {
        res = await fetch(url, {
          method,
          headers: { 'User-Agent': userAgent, Accept: 'application/json', ...headers },
          body,
        });
      } catch {
        if (attempt < retries) { await sleep(2000 * (attempt + 1)); continue; }
        throw new Error(`${label}: network error for ${url}`);
      }

      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(5000 * (attempt + 1));
        continue;
      }
      if (!res.ok) throw new Error(`${label}: HTTP ${res.status} for ${url}`);

      const text = await res.text();
      if (!text) return null;
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`${label}: response was not JSON for ${url}`);
      }
    }
  };
}
