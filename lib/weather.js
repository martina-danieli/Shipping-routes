// Forecasts from Open-Meteo (free for non-commercial use, no key). https://open-meteo.com
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const MARINE = 'https://marine-api.open-meteo.com/v1/marine';
const RAD = Math.PI / 180;

async function get(base, points, hourly, extra = {}) {
  const url = new URL(base);
  url.search = new URLSearchParams({
    latitude: points.map((p) => p[0].toFixed(2)).join(','),
    longitude: points.map((p) => p[1].toFixed(2)).join(','),
    hourly,
    forecast_days: 7,
    timeformat: 'unixtime',
    timezone: 'GMT',
    ...extra,
  });
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
  const body = await res.json();
  return Array.isArray(body) ? body : [body];
}

/** Position of a time inside an hourly series: [index, fraction], or null when outside it. */
function slot(times, time) {
  const x = (time / 1000 - times[0]) / 3600;
  if (x < 0 || x > times.length - 1) return null;
  const i = Math.min(Math.floor(x), times.length - 2);
  return [i, x - i];
}

/** A wind field over a box, sampled on a grid. */
export async function loadWind({ west, east, south, north }, cols = 12, rows = 12) {
  const points = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      points.push([south + ((north - south) * r) / (rows - 1), west + ((east - west) * c) / (cols - 1)]);
  const data = await get(FORECAST, points, 'wind_speed_10m,wind_direction_10m', { wind_speed_unit: 'kn' });
  const times = data[0].hourly.time;
  // Eastward and northward components can be interpolated; compass directions cannot.
  const uv = data.map(({ hourly: h }) =>
    times.map((_, i) => {
      const s = h.wind_speed_10m[i] ?? 0;
      const a = (h.wind_direction_10m[i] ?? 0) * RAD;
      return [-s * Math.sin(a), -s * Math.cos(a)];
    }),
  );

  /** Freeze the field at one moment; returns (lat, lon) => [u, v] in knots, or null outside. */
  return (time) => {
    const s = slot(times, time);
    if (!s) return null;
    const [i, f] = s;
    const now = uv.map((p) => [0, 1].map((k) => p[i][k] * (1 - f) + p[i + 1][k] * f));
    return (lat, lon) => {
      const y = ((lat - south) / (north - south)) * (rows - 1);
      const x = ((lon - west) / (east - west)) * (cols - 1);
      if (x < 0 || y < 0 || x > cols - 1 || y > rows - 1) return null;
      const r = Math.min(Math.floor(y), rows - 2);
      const c = Math.min(Math.floor(x), cols - 2);
      const [fy, fx] = [y - r, x - c];
      const p = r * cols + c;
      return [0, 1].map(
        (k) =>
          (now[p][k] * (1 - fx) + now[p + 1][k] * fx) * (1 - fy) +
          (now[p + cols][k] * (1 - fx) + now[p + cols + 1][k] * fx) * fy,
      );
    };
  };
}

/** Wind, gusts and waves at each { position, time }. Waves are null where the marine model has none. */
export async function loadAlong(stops) {
  const points = stops.map((s) => s.position);
  const [wind, sea] = await Promise.all([
    get(FORECAST, points, 'wind_speed_10m,wind_direction_10m,wind_gusts_10m', { wind_speed_unit: 'kn' }),
    get(MARINE, points, 'wave_height').catch(() => null),
  ]);
  return stops.map((stop, i) => {
    const at = (h, key) => {
      const s = h && slot(h.time, stop.time);
      return s ? (h[key][Math.round(s[0] + s[1])] ?? null) : null;
    };
    return {
      wind: at(wind[i].hourly, 'wind_speed_10m'),
      from: at(wind[i].hourly, 'wind_direction_10m'),
      gust: at(wind[i].hourly, 'wind_gusts_10m'),
      wave: at(sea?.[i]?.hourly, 'wave_height'),
    };
  });
}
