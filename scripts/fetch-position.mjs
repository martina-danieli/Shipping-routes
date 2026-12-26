// Gets the ship's latest position and saves it with update-voyage.mjs. Run by .github/workflows/update.yml.
// Exit codes: 0 saved or nothing new, 1 the source could not be read or the report was rejected.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { arrivedAt } from '../lib/route.js';
import { parseShipNext } from '../lib/shipnext.js';

const voyage = JSON.parse(readFileSync(new URL('../data/voyage.json', import.meta.url)));
const { vessel, fix, declared, arrived } = voyage;
if (arrived) { console.log(`Already in ${arrived.port}`); process.exit(0); }

const slug = vessel.name.toLowerCase().replaceAll(' ', '-');
const res = await fetch(`https://shipnext.com/vessel/${vessel.imo}-${slug}`, {
  headers: { 'User-Agent': 'shipping-routes/1.0' }, signal: AbortSignal.timeout(30e3),
});
if (!res.ok) throw new Error(`ShipNext answered ${res.status}`);
const now = parseShipNext(await res.text(), vessel.imo);
console.log('ShipNext:', JSON.stringify(now));

const hours = (Date.parse(now.time) - Date.parse(fix.time)) / 3600e3;
if (hours < 1) { console.log(`Nothing new since ${fix.time}`); process.exit(0); }

const args = [`--lat=${now.lat}`, `--lon=${now.lon}`, `--time=${now.time}`, '--calculated', '--source=ShipNext (AIS)'];
if (now.port && now.port !== declared.port) args.push(`--port=${now.port}`);
if (now.eta) args.push(`--eta=${now.eta}`);
// Updates end only at the destination the ship declares now, which can change during the voyage.
const port = arrivedAt(voyage, now, now.port ?? declared.port);
if (port) args.push(`--arrived=${port}`);

const { status } = spawnSync(process.execPath, [new URL('update-voyage.mjs', import.meta.url).pathname, ...args], { stdio: 'inherit' });
process.exit(status === 2 ? 0 : (status ?? 1));
