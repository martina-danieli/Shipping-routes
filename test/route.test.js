import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { arrivedAt, averageSpeed, bearing, currentLeg, distance, plan, windEffect } from '../lib/route.js';

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const voyage = read('voyage.json');
const land = read('land.json');

test('distance and bearing', () => {
  assert.ok(Math.abs(distance([0, 0], [1, 0]) - 60.04) < 0.1);
  assert.equal(Math.round(bearing([0, 0], [0, 1])), 90);
});

test('ETAs are in order and slower speeds arrive later', () => {
  const [fast, slow] = [plan(voyage, 9).etas, plan(voyage, 4).etas];
  fast.forEach((e, i) => {
    assert.ok(slow[i].time > e.time);
    if (i) assert.ok(e.time > fast[i - 1].time);
  });
});

test('the ship reaches each port at its ETA and waits out the canal delay', () => {
  const p = plan(voyage, 9);
  for (const { port, time } of p.etas) {
    const target = voyage.route.find((r) => r.port === port).at;
    assert.ok(distance(p.at(+time).position, target) < 0.5, port);
  }
  const said = p.etas.find((e) => e.port === 'Port Said').time;
  assert.deepEqual(p.at(+said + 6 * 3600e3).position, p.at(+said + 20 * 3600e3).position);
});

test('average speed needs time under way and is plausible', () => {
  const avg = averageSpeed(voyage);
  assert.ok(avg === null || (avg > 0 && avg < 25), `got ${avg}`);
  assert.equal(averageSpeed({ ...voyage, fix: { ...voyage.fix, time: voyage.departure.time } }), null);
});

test('updates end only when the ship has stopped at its declared destination', () => {
  const at = (lat, lon, hour) => ({ lat, lon, time: `2026-12-31T${hour}:00:00Z` });
  const stopped = { ...voyage, fix: at(36.13, -5.36, '06') };
  assert.equal(arrivedAt(stopped, at(36.13, -5.37, '12'), 'Gibraltar'), 'Gibraltar');
  assert.equal(arrivedAt(stopped, at(36.13, -5.37, '12'), 'Port Said'), null, 'a stop on the way');
  assert.equal(arrivedAt(stopped, at(36.13, -5.37, '12'), 'Valletta'), null, 'a port not on the route');
  assert.equal(arrivedAt(stopped, at(36.0, -5.1, '07'), 'Gibraltar'), null, 'still moving');
  assert.equal(arrivedAt(voyage, at(36.13, -5.36, '12'), 'Gibraltar'), null, 'only just reached');
});

test('wind effect is relative to heading', () => {
  assert.equal(windEffect(20, 200, 200), 'headwind');
  assert.equal(windEffect(20, 20, 200), 'tailwind');
  assert.equal(windEffect(20, 350, 80), 'crosswind');
  assert.equal(windEffect(20, 10, 350), 'headwind');
  assert.equal(windEffect(3, 10, 350), 'light');
});

test('the route stays at sea, apart from the Suez Canal', () => {
  const inside = ([la, lo], ring) =>
    ring.reduce((odd, [x, y], i) => {
      const [px, py] = ring[(i + ring.length - 1) % ring.length];
      return y > la !== py > la && lo < ((px - x) * (la - y)) / (py - y) + x ? !odd : odd;
    }, false);
  const onLand = (p) => land.some((rings) => rings.reduce((odd, r) => odd !== inside(p, r), false));
  const hits = [];
  for (let i = 1; i < voyage.route.length; i++) {
    const [a, b] = [voyage.route[i - 1].at, voyage.route[i].at];
    for (let f = 0; f <= 1; f += 0.02) {
      const p = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      const canal = p[0] > 29.7 && p[0] < 31.5 && p[1] > 32 && p[1] < 33;
      if (!canal && onLand(p)) hits.push(p.map((v) => v.toFixed(2)).join(','));
    }
  }
  assert.deepEqual(hits, []);
});

test('the update script saves good reports and rejects bad ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'voyage-'));
  const file = join(dir, 'voyage.json');
  const url = (p) => new URL(p, import.meta.url);
  const start = Date.now() - 24 * 3600e3;
  const old = { ...voyage.fix, time: new Date(start).toISOString() };
  writeFileSync(file, readFileSync(url('../data/voyage.json'), 'utf8').replace(/^ {2}"fix": .*$/m, `  "fix": ${JSON.stringify(old)},`));
  const next = (min) => new Date(start + min * 60e3).toISOString().slice(0, 16) + 'Z';
  const run = (o) => {
    const args = Object.entries({ lat: voyage.fix.lat, lon: voyage.fix.lon, speed: 7, course: 200, file, ...o });
    try {
      execFileSync('node', [url('../scripts/update-voyage.mjs').pathname, ...args.filter(([, v]) => v !== undefined).map(([k, v]) => (v === true ? `--${k}` : `--${k}=${v}`))], { stdio: 'pipe' });
      return 0;
    } catch (e) { return e.status; }
  };
  try {
    assert.equal(run({ time: next(-60) }), 2, 'older');
    assert.equal(run({ time: '2099-01-01T00:00Z' }), 1, 'future');
    assert.equal(run({ time: next(1), lat: voyage.fix.lat - 5 }), 1, 'jump');
    assert.equal(run({ time: next(1), lat: '' }), 1, 'missing latitude');
    assert.equal(run({ time: next(1) }), 0, 'good');
    const saved = JSON.parse(readFileSync(file));
    assert.equal(saved.fix.speed, 7);
    assert.deepEqual(saved.route, voyage.route);

    // Position only: 0.5 degrees south in 5 hours is 6 knots on course 180.
    const calc = { speed: undefined, course: undefined, calculated: true, source: 'ShipNext (AIS)', lat: voyage.fix.lat - 0.5 };
    assert.equal(run({ ...calc, time: next(31) }), 1, 'too close to calculate');
    assert.equal(run({ ...calc, time: next(301), speed: 7 }), 1, 'both given and calculated');
    assert.equal(run({ ...calc, time: next(301), source: undefined }), 1, 'calculated without a source');
    assert.equal(run({ ...calc, time: next(301) }), 0, 'calculated');
    const { fix } = JSON.parse(readFileSync(file));
    assert.deepEqual([fix.speed, fix.course, fix.calculated, fix.source], [6, 180, true, 'ShipNext (AIS)']);
    assert.equal(run({ time: next(302), lat: voyage.fix.lat - 0.5 }), 0, 'reported again');
    assert.equal(JSON.parse(readFileSync(file)).fix.calculated, undefined);
  } finally { rmSync(dir, { recursive: true }); }
});
