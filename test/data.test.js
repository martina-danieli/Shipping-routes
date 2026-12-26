import test from 'node:test';
import assert from 'node:assert/strict';
import { parseShipNext } from '../lib/shipnext.js';
import { streamlines } from '../lib/streamlines.js';
import { weatherAt, windAt } from '../lib/weather.js';

const page = (position, updated) => `<title>X, IMO 9812262</title><span>Last Position update: <!-- -->${updated}</span>
  <p>on route to <b>Gibraltar, Gibraltar</b>. Estimated time of arrival at <b>Gibraltar, Gibraltar</b>is <b>31-12-2026 at 08:00</b>.
  Ship&#x27;s current position is <b>${position}</b></p>`;

test('ShipNext: position, UTC time, and the ETA converted from local time', () => {
  assert.deepEqual(parseShipNext(page(`046° 47' 47" N / 004° 13' 36" W`, '12/26/2026, 06:40 AM'), '9812262'),
    { lat: 46.79639, lon: -4.22667, time: '2026-12-26T06:40Z', port: 'Gibraltar', eta: '2026-12-31T07:00Z' });
  assert.equal(parseShipNext(page(`001° 30' 00" S / 010° 00' 00" E`, '12/26/2026, 12:05 AM'), '9812262').time, '2026-12-26T00:05Z');
  assert.equal(parseShipNext(page(`001° 30' 00" S / 010° 00' 00" E`, '12/26/2026, 12:05 PM'), '9812262').lat, -1.5);
});

test('ShipNext: refuses another ship or a page without a position', () => {
  assert.throws(() => parseShipNext(page(`046° 47' 47" N / 004° 13' 36" W`, '12/26/2026, 06:40 AM'), '1111111'));
  assert.throws(() => parseShipNext('<p>IMO 9812262</p>', '9812262'));
});

// Wind from the west at 10 knots, rising to 20 after six hours.
const grid = (south, west, step) => {
  const four = (a, b) => [[a, a, a, a], [b, b, b, b]];
  return { south, west, step, rows: 2, cols: 2, u: four(100, 200), v: four(0, 0), temp: four(10, 14), rain: four(0, 20) };
};
const weather = { times: [0, 6 * 3600], near: grid(40, -10, 1), full: grid(30, -20, 20) };

test('the forecast is interpolated in time and falls back to the coarse grid', () => {
  const w = weatherAt(weather, [40.5, -9.5], 3 * 3600e3);
  assert.deepEqual([w.wind, w.from, w.temp, w.rain].map(Math.round), [15, 270, 12, 1]);
  assert.equal(Math.round(weatherAt(weather, [32, -15], 0).wind), 10);
  assert.equal(weatherAt(weather, [10, 0], 0), null);
  assert.equal(windAt(weather, 7 * 3600e3), null);
});

test('streamlines follow the wind, keep apart and end in a vortex', () => {
  const east = streamlines(() => [10, 0, 10], 400, 200, { gap: 20 });
  assert.equal(east.length, 10);
  for (const line of east) {
    assert.ok(line.at(-1)[0] > line[0][0]);
    assert.ok(Math.abs(line.at(-1)[1] - line[0][1]) < 1e-6);
  }
  const north = streamlines(() => [0, 10, 10], 200, 200)[0];
  assert.ok(north.at(-1)[1] < north[0][1], 'up on the screen');
  const vortex = streamlines((x, y) => [y - 150, x - 150, Math.hypot(x - 150, y - 150)], 300, 300);
  assert.ok(vortex.length > 3 && vortex.every((l) => l.length < 500));
  assert.deepEqual(streamlines(() => null, 200, 200), []);
});
