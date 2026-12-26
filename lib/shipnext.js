// Reads a ship's position from the HTML of its public ShipNext page. The page gives no speed or course.
const text = (html) =>
  html.replace(/<(script|style)[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, '|').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/(\|\s*)+/g, '|');

const degrees = (d, m, s, side) => +((+d + m / 60 + s / 3600) * (/[SW]/.test(side) ? -1 : 1)).toFixed(5);

/** Local wall-clock time in a time zone, as a UTC ISO string without seconds. */
function toUtc([y, mo, d, h, mi], timeZone) {
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  const shown = new Date(wall).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T') + 'Z';
  return new Date(2 * wall - Date.parse(shown)).toISOString().slice(0, 16) + 'Z';
}

export function parseShipNext(html, imo) {
  const t = text(html);
  if (!t.includes(imo)) throw new Error(`ShipNext did not return the page of IMO ${imo}`);
  const p = t.match(/(\d+)°\s*(\d+)'\s*(\d+(?:\.\d+)?)"\s*([NS])\s*\/\s*(\d+)°\s*(\d+)'\s*(\d+(?:\.\d+)?)"\s*([EW])/);
  const u = t.match(/Last Position update:[\s|]*(\d+)\/(\d+)\/(\d{4}),\s*(\d+):(\d+)\s*([AP])M/);
  if (!p || !u) throw new Error('ShipNext has no position, or its page layout changed');
  // Times are in UTC: compared with the clock for 11 ships on 26 December 2026.
  const hour = (+u[4] % 12) + (u[6] === 'P' ? 12 : 0);
  const result = {
    lat: degrees(p[1], p[2], p[3], p[4]),
    lon: degrees(p[5], p[6], p[7], p[8]),
    time: toUtc([+u[3], +u[1], +u[2], hour, +u[5]], 'UTC'),
    port: t.match(/on route to[\s|]*([^,|]+)/)?.[1].trim() ?? null,
    eta: null,
  };
  // The ETA is in the port's local time, so it is only used where the time zone is known.
  const e = t.match(/Estimated time of arrival at[\s|]*[^|]+\|\s*is[\s|]*(\d+)-(\d+)-(\d{4}) at (\d+):(\d+)/);
  if (e && result.port === 'Gibraltar') result.eta = toUtc([+e[3], +e[2], +e[1], +e[4], +e[5]], 'Europe/Gibraltar');
  return result;
}
