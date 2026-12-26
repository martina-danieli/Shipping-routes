// Gets the ship's latest position and saves it with update-voyage.mjs. Run by .github/workflows/update.yml.
// Asks VesselAPI first, if VESSELAPI_KEY is set, and ShipNext if that fails or has nothing new.
// Exit codes: 0 saved or nothing new, 1 no source could be read or every report was rejected.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { arrivedAt } from '../lib/route.js';
import { parseShipNext } from '../lib/shipnext.js';
import { parseVesselApi } from '../lib/vesselapi.js';

const voyage = JSON.parse(readFileSync(new URL('../data/voyage.json', import.meta.url)));
const { vessel, fix, declared, arrived } = voyage;
if (arrived) { console.log(`Already in ${arrived.port}`); process.exit(0); }

async function get(name, url, headers) {
  const res = await fetch(url, { headers: { 'User-Agent': 'shipping-routes/1.0', ...headers }, signal: AbortSignal.timeout(30e3) });
  if (!res.ok) throw new Error(`${name} answered ${res.status}`);
  return res;
}
const key = process.env.VESSELAPI_KEY;
const slug = vessel.name.toLowerCase().replaceAll(' ', '-');
const sources = {
  VesselAPI: async () => parseVesselApi(await (await get('VesselAPI',
    `https://api.vesselapi.com/v1/vessel/${vessel.imo}/position?filter.idType=imo`, { Authorization: `Bearer ${key}` })).json(), vessel.imo),
  ShipNext: async () => parseShipNext(await (await get('ShipNext', `https://shipnext.com/vessel/${vessel.imo}-${slug}`)).text(), vessel.imo),
};
if (!key) { console.log('VESSELAPI_KEY is not set: using ShipNext only'); delete sources.VesselAPI; }

/** Saves a report. Returns the exit code of update-voyage.mjs. */
function save(name, now) {
  const args = [`--lat=${now.lat}`, `--lon=${now.lon}`, `--time=${now.time}`, `--source=${name} (AIS)`];
  if (now.speed == null) args.push('--calculated');
  else args.push(`--speed=${now.speed}`, `--course=${now.course}`);
  if (now.port && now.port !== declared.port) args.push(`--port=${now.port}`);
  if (now.eta) args.push(`--eta=${now.eta}`);
  // Updates end only at the destination the ship declares now, which can change during the voyage.
  const port = arrivedAt(voyage, now, now.port ?? declared.port);
  if (port) args.push(`--arrived=${port}`);
  return spawnSync(process.execPath, [new URL('update-voyage.mjs', import.meta.url).pathname, ...args], { stdio: 'inherit' }).status ?? 1;
}

let read = false;
for (const [name, ask] of Object.entries(sources)) {
  try {
    const now = await ask();
    console.log(`${name}:`, JSON.stringify(now));
    if (Date.parse(now.time) - Date.parse(fix.time) < 3600e3) { console.log(`Nothing new since ${fix.time}`); read = true; continue; }
    const status = save(name, now);
    if (status === 0) process.exit(0);
    if (status === 2) read = true;
    else throw new Error(`The ${name} report was rejected`);
  } catch (error) {
    console.log(`::warning::${error.message}`); // shown on the workflow run even if the other source works
  }
}
process.exit(read ? 0 : 1);
