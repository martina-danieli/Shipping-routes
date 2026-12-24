import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { averageSpeed, bearing, currentLeg, distance, plan, windEffect } from '../lib/route.js';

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
