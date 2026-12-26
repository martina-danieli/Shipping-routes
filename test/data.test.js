import test from 'node:test';
import assert from 'node:assert/strict';
import { parseShipNext } from '../lib/shipnext.js';
import { parseVesselApi } from '../lib/vesselapi.js';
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

const answer = (position, eta) => ({
  vesselPosition: { imo: 9812262, latitude: 46.123456, longitude: -3.5, timestamp: '2026-12-26T11:07:54.27Z', suspected_glitch: false, cog: 148.2, sog: 8, ...position },
  vesselEta: { destination: 'GBTYN > GIGIB', destination_port: 'GIGIB', eta: '2026-12-31T08:00:00Z', ...eta },
});

test('VesselAPI: position, reported speed and course, destination and ETA', () => {
  assert.deepEqual(parseVesselApi(answer(), '9812262'),
    { lat: 46.12346, lon: -3.5, time: '2026-12-26T11:07Z', speed: 8, course: 148.2, port: 'Gibraltar', eta: '2026-12-31T08:00Z' });
  const other = parseVesselApi(answer({ sog: 102.3 }, { destination: 'GBTYN > BILBAO', destination_port: '', eta: '2026-01-01T00:00:00Z' }), '9812262');
  assert.deepEqual([other.speed, other.course, other.port, other.eta], [null, null, 'BILBAO', null]);
  assert.equal(parseVesselApi({ vesselPosition: answer().vesselPosition }, '9812262').port, null);
});

test('VesselAPI: refuses another ship, a GPS error or an empty answer', () => {
  assert.throws(() => parseVesselApi(answer(), '1111111'));
  assert.throws(() => parseVesselApi(answer({ suspected_glitch: true }), '9812262'));
  assert.throws(() => parseVesselApi({}, '9812262'));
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
