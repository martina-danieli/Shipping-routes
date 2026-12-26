// Downloads MET Norway forecasts on two grids and saves them in data/weather.json. Run by .github/workflows/update.yml.
// A fine grid covers the next days of the voyage; a coarse one covers the whole route.
// Set CONTACT to a web page or address if you want MET Norway to be able to reach you. https://api.met.no/doc/TermsOfService
import { readFileSync, writeFileSync } from 'node:fs';
import { averageSpeed, plan } from '../lib/route.js';

const PER_SECOND = 8; // MET Norway allows 20
const HOUR = 3600e3;
const root = new URL('../data/', import.meta.url);
const voyage = JSON.parse(readFileSync(new URL('voyage.json', root)));
if (voyage.arrived) { console.log(`Already in ${voyage.arrived.port}`); process.exit(0); }

const agent = ['shipping-routes/1.0', process.env.CONTACT].filter(Boolean).join(' ');
const start = Math.floor(Date.now() / (3 * HOUR)) * 3 * HOUR;
const times = [];
for (let h = 0; h <= 132; h += h < 48 ? 3 : 6) times.push(start + h * HOUR);

function box(points, step, lat, lon) {
  const range = (v, pad) => [Math.floor((Math.min(...v) - pad) / step) * step, Math.ceil((Math.max(...v) + pad) / step) * step];
  const [south, north] = range(points.map((p) => p[0]), lat);
  const [west, east] = range(points.map((p) => p[1]), lon);
  return { south, west, step, rows: Math.round((north - south) / step) + 1, cols: Math.round((east - west) / step) + 1 };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function forecast(lat, lon) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(2)}&lon=${lon.toFixed(2)}`, {
        headers: { 'User-Agent': agent }, signal: AbortSignal.timeout(20e3),
      });
      if (res.status === 403 || res.status === 422) throw Object.assign(new Error(`MET Norway answered ${res.status}`), { final: true });
      if (!res.ok) throw new Error(`MET Norway answered ${res.status}`);
      return (await res.json()).properties;
    } catch (err) {
      if (err.final || attempt === 3) throw err;
      await wait(attempt * 5000);
    }
  }
}

/** One point as columns over `times`: wind components in 0.1 knots, temperature in °C, rain in 0.1 mm per 6 hours. */
function sample({ timeseries }) {
  const at = timeseries.map((s) => Date.parse(s.time));
  const wind = timeseries.map(({ data: { instant: { details: d } } }) => {
    const [s, a] = [d.wind_speed * 1.94384, (d.wind_from_direction * Math.PI) / 180];
    return [-s * Math.sin(a), -s * Math.cos(a), d.air_temperature];
  });
  return times.map((t) => {
    let i = at.findIndex((x) => x >= t);
    if (i < 0) return null;
    if (i === 0) i = 1;
    const f = Math.max(0, (t - at[i - 1]) / (at[i] - at[i - 1]));
    const [u, v, c] = wind[i].map((x, k) => wind[i - 1][k] * (1 - f) + x * f);
    const rain = timeseries[f > 0.5 ? i : i - 1].data.next_6_hours?.details?.precipitation_amount;
    return [Math.round(u * 10), Math.round(v * 10), Math.round(c), rain == null ? null : Math.round(rain * 10)];
  });
}

async function load(name, grid) {
  const n = grid.rows * grid.cols;
  const jobs = [];
  let updated = null;
  let missing = 0;
  for (let i = 0; i < n; i++) {
    const [lat, lon] = [grid.south + Math.floor(i / grid.cols) * grid.step, grid.west + (i % grid.cols) * grid.step];
    jobs.push(forecast(lat, lon).then((p) => {
      if (!updated || p.meta.updated_at < updated) updated = p.meta.updated_at;
      return sample(p);
    }).catch((err) => { if (missing++ < 3) console.error(`${lat}, ${lon}: ${err.message}`); return times.map(() => null); }));
    await wait(1000 / PER_SECOND);
  }
  const data = await Promise.all(jobs);
  console.log(`${name}: ${n - missing} of ${n} points, ${grid.step}° apart`);
  if (missing > n * 0.05) throw new Error(`Too many points are missing from the ${name} grid`);
  const column = (k) => times.map((_, t) => data.map((p) => p[t]?.[k] ?? null));
  return { ...grid, updated, u: column(0), v: column(1), temp: column(2), rain: column(3) };
}

const course = plan(voyage, averageSpeed(voyage) ?? voyage.fix.speed);
const days = Array.from({ length: 11 }, (_, i) => course.at(Date.now() + i * 12 * HOUR).position);
const near = await load('near', box(days, 1, 4, 6));
const full = await load('full', box(voyage.route.map((p) => p.at), 2.5, 4, 15));
const updated = near.updated < full.updated ? near.updated : full.updated;
writeFileSync(new URL('weather.json', root), JSON.stringify({ source: 'MET Norway', updated, times: times.map((t) => t / 1000), near, full }) + '\n');
