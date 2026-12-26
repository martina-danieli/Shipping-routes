// The saved MET Norway forecast (data/weather.json), plus gusts and waves from Open-Meteo,
// because MET Norway has neither for most of the route.
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const MARINE = 'https://marine-api.open-meteo.com/v1/marine';

/** Position of a time inside an increasing series: [index, fraction], or null when outside it. */
function slot(times, time) {
  const t = time / 1000;
  if (!(t >= times[0] && t <= times.at(-1))) return null;
  let i = 0;
  while (i < times.length - 2 && t > times[i + 1]) i++;
  return [i, (t - times[i]) / (times[i + 1] - times[i])];
}

/** Freeze one grid at a slot; returns (lat, lon) => values of the given columns, or null outside the grid. */
function layer(grid, [i, f], keys) {
  const { south, west, step, rows, cols } = grid;
  const now = keys.map((k) => grid[k][i].map((a, p) => {
    const b = grid[k][i + 1][p];
    return a == null || b == null ? null : a * (1 - f) + b * f;
  }));
  return (lat, lon) => {
    const y = (lat - south) / step;
    const x = (lon - west) / step;
    if (!(x >= 0 && y >= 0 && x <= cols - 1 && y <= rows - 1)) return null;
    const r = Math.min(Math.floor(y), rows - 2);
    const c = Math.min(Math.floor(x), cols - 2);
    const [fy, fx] = [y - r, x - c];
    const p = r * cols + c;
    const out = now.map((v) => (v[p] * (1 - fx) + v[p + 1] * fx) * (1 - fy) + (v[p + cols] * (1 - fx) + v[p + cols + 1] * fx) * fy);
    return now.some((v) => v[p] == null || v[p + 1] == null || v[p + cols] == null || v[p + cols + 1] == null) ? null : out;
  };
}

/** Wind at one moment: (lat, lon) => [east, north] in knots. Uses the fine grid where there is one, or null outside the forecast. */
export function windAt(weather, time) {
  const s = slot(weather.times, time);
  if (!s) return null;
  const [near, full] = [weather.near, weather.full].map((g) => layer(g, s, ['u', 'v']));
  return (lat, lon) => (near(lat, lon) ?? full(lat, lon))?.map((x) => x / 10) ?? null;
}

/** MET Norway forecast at one place and time, or null where there is none. */
export function weatherAt(weather, [lat, lon], time) {
  const s = slot(weather.times, time);
  if (!s) return null;
  const read = (keys) => layer(weather.near, s, keys)(lat, lon) ?? layer(weather.full, s, keys)(lat, lon);
  const wind = read(['u', 'v']);
  if (!wind) return null;
  const [u, v] = wind.map((x) => x / 10);
  const rain = read(['rain']);
  return { wind: Math.hypot(u, v), from: ((Math.atan2(-u, -v) * 180) / Math.PI + 360) % 360, temp: read(['temp'])?.[0] ?? null, rain: rain ? rain[0] / 10 : null };
}

/** Gusts (knots) and waves (metres) at each { position, time }, null where a model has none. */
export async function loadSea(stops) {
  const get = async (base, hourly, extra = {}) => {
    const url = new URL(base);
    url.search = new URLSearchParams({
      latitude: stops.map((s) => s.position[0].toFixed(2)).join(','), longitude: stops.map((s) => s.position[1].toFixed(2)).join(','),
      hourly, forecast_days: 7, timeformat: 'unixtime', timezone: 'GMT', ...extra,
    });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
    const body = await res.json();
    return Array.isArray(body) ? body : [body];
  };
  const [wind, sea] = await Promise.all([
    get(FORECAST, 'wind_gusts_10m', { wind_speed_unit: 'kn' }).catch(() => null),
    get(MARINE, 'wave_height').catch(() => null),
  ]);
  return stops.map((stop, i) => {
    const at = (h, key) => {
      const s = h && slot(h.time, stop.time);
      return s ? (h[key][Math.round(s[0] + s[1])] ?? null) : null;
    };
    return { gust: at(wind?.[i]?.hourly, 'wind_gusts_10m'), wave: at(sea?.[i]?.hourly, 'wave_height') };
  });
}
