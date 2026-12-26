// Saves a new ship report in data/voyage.json, after checking that it makes sense.
// node scripts/update-voyage.mjs --lat=48.84 --lon=-6.05 --speed=7.7 --course=246 --time=2026-12-25T14:04Z
//   optional: --eta=2026-12-31T07:00Z  --port=Gibraltar (declared destination)  --arrived=Gibraltar
//   --calculated  instead of --speed and --course, when the source gives only a position: works out
//                 the average speed and course from the saved report, which must be at least 1 hour older
// Exit codes: 0 saved, 2 not newer than the saved report, 1 rejected.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { bearing, distance } from '../lib/route.js';

const names = ['lat', 'lon', 'speed', 'course', 'time', 'eta', 'port', 'arrived', 'source', 'file'];
const { values: a } = parseArgs({
  options: { ...Object.fromEntries(names.map((n) => [n, { type: 'string' }])), calculated: { type: 'boolean' } },
});
const stop = (message, code = 1) => { console.error(message); process.exit(code); };
const number = (name, min, max) => {
  const v = a[name]?.trim() ? Number(a[name]) : NaN;
  if (!(v >= min && v <= max)) stop(`--${name} must be a number from ${min} to ${max}`);
  return v;
};
const utc = (name) => {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?Z$/.test(a[name] ?? '') || Number.isNaN(Date.parse(a[name])))
    stop(`--${name} must be UTC, like 2026-12-25T14:04Z`);
  return new Date(a[name]).toISOString().replace('.000Z', 'Z');
};

const file = a.file ?? new URL('../data/voyage.json', import.meta.url);
let text = readFileSync(file, 'utf8');
const old = JSON.parse(text);
if (a.calculated && (a.speed !== undefined || a.course !== undefined)) stop('Use either --calculated or --speed and --course');
if (a.calculated && !a.source?.trim()) stop('--calculated needs --source');
const fix = {
  lat: number('lat', -90, 90), lon: number('lon', -180, 180),
  ...(a.calculated ? { speed: 0, course: 0 } : { speed: number('speed', 0, 30), course: number('course', 0, 360) }),
  time: utc('time'), source: a.source ?? 'MyShipTracking (AIS)',
};
const [before, after] = [Date.parse(old.fix.time), Date.parse(fix.time)];
if (after > Date.now() + 10 * 60e3) stop('The report is in the future: check the time zone');
if (after < before || (after === before && !a.arrived)) stop(`Not newer than the saved report (${old.fix.time})`, 2);
const nm = distance([old.fix.lat, old.fix.lon], [fix.lat, fix.lon]);
if (nm > 2 + (25 * (after - before)) / 3600e3) stop(`Impossible jump: ${nm.toFixed(0)} nm since ${old.fix.time}`);
if (a.calculated) {
  const h = (after - before) / 3600e3;
  if (h === 0) Object.assign(fix, { speed: old.fix.speed, course: old.fix.course }); // same report, now known to be in port
  else if (h < 1) stop(`--calculated needs reports at least 1 hour apart, not ${h.toFixed(1)}`);
  else {
    fix.speed = +(nm / h).toFixed(1);
    fix.course = Math.round(bearing([old.fix.lat, old.fix.lon], [fix.lat, fix.lon])) % 360;
  }
  if (h || old.fix.calculated) fix.calculated = true;
}
if (a.arrived) {
  const port = old.route.find((p) => p.port === a.arrived);
  if (!port) stop(`Unknown port: ${a.arrived}`);
  if (distance(port.at, [fix.lat, fix.lon]) > 20) stop(`The ship is more than 20 nm from ${a.arrived}`);
}

const line = (o) => JSON.stringify(o).replace(/^\{/, '{ ').replace(/\}$/, ' }').replace(/":/g, '": ').replace(/,"/g, ', "');
const declared = { port: a.port ?? old.declared.port, eta: a.eta ? utc('eta') : a.port && a.port !== old.declared.port ? undefined : old.declared.eta };
text = text
  .replace(/^ {2}"arrived": .*\n/m, '')
  .replace(/^ {2}"fix": .*$/m, () => `  "fix": ${line(fix)},`)
  .replace(/^ {2}"declared": .*$/m, () => `  "declared": ${line(declared)},${a.arrived ? `\n  "arrived": ${line({ port: a.arrived, time: fix.time })},` : ''}`);
JSON.parse(text);
writeFileSync(file, text);
console.log(`Saved ${fix.lat}, ${fix.lon} at ${fix.time}${a.calculated ? `, calculated ${fix.speed} knots, course ${fix.course}` : ''}${a.arrived ? `, arrived in ${a.arrived}` : ''}`);
