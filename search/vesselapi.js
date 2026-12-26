// Talks to VesselAPI (https://vesselapi.com/docs) and keeps only the fields the page shows.
const BASE = 'https://api.vesselapi.com/v1';
const MINUTE = 60e3;

/** A problem the page can explain; `code` names its text in strings.js. */
export class Problem extends Error {
  constructor(code, status) { super(code); Object.assign(this, { code, status }); }
}

/** What to ask for: a 7-digit IMO number, a 9-digit MMSI number, or a name. */
export function searchFilter(text) {
  const q = text.trim().replace(/^(imo|mmsi)\s*:?\s*(?=\d)/i, '');
  if (/^\d{7}$/.test(q)) return ['filter.imo', q];
  if (/^\d{9}$/.test(q)) return ['filter.mmsi', q];
  if (q.length < 3 || q.length > 60) throw new Problem('tooShort', 400);
  return ['filter.name', q];
}

const ship = (v) => ({
  imo: v.imo || null, mmsi: v.mmsi || null, name: v.name || v.name_ais || null, type: v.vessel_type || null,
  flag: v.country || null, built: v.year_built || null, length: v.length || null,
  gone: /decommission|lost|scrap|broken|demolish/i.test(v.operating_status ?? ''),
});

/** Exact names first, then ships in service, then ships with an IMO number (most pleasure craft have none). */
export function sortShips(ships, text) {
  const q = text.trim().toUpperCase();
  const rank = (s) => (s.name?.toUpperCase() === q ? 0 : 4) + (s.gone ? 2 : 0) + (s.imo ? 0 : 1);
  return ships.map((s) => [rank(s), s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

/** Position, speed and declared destination. Unusable AIS values become null. */
export function cleanPosition({ vesselPosition: p, vessel, vesselEta: e }) {
  const known = (v, max) => (Number.isFinite(v) && v >= 0 && v <= max ? v : null);
  if (!p || !(Math.abs(p.latitude) <= 90) || !(Math.abs(p.longitude) <= 180) || Number.isNaN(Date.parse(p.timestamp))) throw new Problem('noPosition', 404);
  const course = known(p.cog, 359.99);
  return {
    ship: { ...ship(vessel ?? {}), imo: p.imo || vessel?.imo || null, mmsi: p.mmsi || null, name: vessel?.name || p.vessel_name || null },
    lat: p.latitude, lon: p.longitude, time: p.timestamp,
    speed: known(p.sog, 102.2), course, heading: known(p.heading, 359) ?? course,
    doubtful: Boolean(p.suspected_glitch),
    destination: e?.destination?.trim() || null, eta: Number.isNaN(Date.parse(e?.eta)) ? null : e.eta,
  };
}

/** Results are kept in memory only, so repeats do not use up the monthly calls and nothing is stored on disk. */
export function createClient(key, { fetch: get = fetch, now = Date.now } = {}) {
  const cache = new Map();
  let left = null;

  async function call(path, params) {
    const url = `${BASE}${path}?${new URLSearchParams(params)}`;
    let res;
    try {
      res = await get(url, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20e3) });
    } catch { throw new Problem('unreachable', 502); }
    const count = res.headers.get('x-ratelimit-remaining');
    if (count !== null && Number.isFinite(+count)) left = +count;
    if (res.status === 404) throw new Problem('noPosition', 404);
    if (res.status === 401 || res.status === 403) throw new Problem('badKey', 502);
    if (res.status === 429) throw new Problem(left === 0 ? 'quota' : 'busy', 429);
    if (!res.ok) throw new Problem('unreachable', 502);
    try { return await res.json(); } catch { throw new Problem('unreachable', 502); }
  }

  function remember(id, minutes, load) {
    const hit = cache.get(id);
    if (hit && hit.until > now()) return hit.value;
    const value = load();
    cache.set(id, { value, until: now() + minutes * MINUTE });
    value.catch((err) => { if (err.code !== 'noPosition') cache.delete(id); });
    return value;
  }

  return {
    left: () => left,
    search(text) {
      const [filter, value] = searchFilter(text);
      return remember(`${filter}=${value.toUpperCase()}`, 24 * 60, async () => {
        const { vessels } = await call('/search/vessels', { [filter]: value, 'pagination.limit': 20 });
        return sortShips((vessels ?? []).map(ship).filter((s) => s.imo || s.mmsi), value);
      });
    },
    position(type, id) {
      if (!['imo', 'mmsi'].includes(type) || !/^\d{7,9}$/.test(id ?? '')) throw new Problem('tooShort', 400);
      return remember(`${type}:${id}`, 15, async () => cleanPosition(await call(`/vessel/${id}/position`, { 'filter.idType': type })));
    },
  };
}
