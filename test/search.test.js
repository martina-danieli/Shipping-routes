import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { test } from 'node:test';
import { createApp } from '../search/server.mjs';
import { STRINGS } from '../search/strings.js';
import { cleanPosition, createClient, searchFilter, sortShips } from '../search/vesselapi.js';

const raw = {
  vesselPosition: { mmsi: 123456789, imo: 1234567, vessel_name: 'TEST SHIP', latitude: 10, longitude: -20, timestamp: '2026-01-01T00:00:00Z', sog: 12, cog: 90, heading: 511 },
  vessel: { name: 'TEST SHIP', vessel_type: 'Cargo' }, vesselEta: { destination: ' NLRTM ', eta: 'soon' },
};
const answer = (body, status = 200, left = 99) => new Response(JSON.stringify(body), { status, headers: { 'x-ratelimit-remaining': String(left) } });

test('search text is a name, an IMO or an MMSI number', () => {
  assert.deepEqual(searchFilter(' IMO 9812262 '), ['filter.imo', '9812262']);
  assert.deepEqual(searchFilter('538007332'), ['filter.mmsi', '538007332']);
  assert.deepEqual(searchFilter('Imola'), ['filter.name', 'Imola']);
  assert.throws(() => searchFilter('ab'), { code: 'tooShort' });
});

test('the exact name in service comes first', () => {
  const ships = [{ name: 'EVER GIVEN 2', imo: 1 }, { name: 'EVER GIVEN', imo: 2, gone: true }, { name: 'EVER GIVEN', imo: 3 }];
  assert.deepEqual(sortShips(ships, 'ever given').map((s) => s.imo), [3, 2, 1]);
});

test('unusable AIS values are dropped', () => {
  const p = cleanPosition(raw);
  assert.deepEqual([p.heading, p.course, p.destination, p.eta], [90, 90, 'NLRTM', null]);
  assert.equal(cleanPosition({ ...raw, vesselPosition: { ...raw.vesselPosition, sog: 102.3, cog: 360 } }).speed, null);
  assert.throws(() => cleanPosition({ vesselPosition: { ...raw.vesselPosition, latitude: 91 } }), { code: 'noPosition' });
});

test('repeats do not use calls, and failures are explained', async () => {
  let calls = 0;
  let clock = 0;
  let next = () => answer(raw);
  const c = createClient('k', { fetch: async () => { calls++; return next(); }, now: () => clock });
  await c.position('imo', '1234567');
  await c.position('imo', '1234567');
  assert.deepEqual([calls, c.left()], [1, 99]);
  clock = 16 * 60e3;
  for (const [status, left, code] of [[401, 99, 'badKey'], [429, 0, 'quota'], [429, 5, 'busy'], [500, 5, 'unreachable'], [404, 5, 'noPosition']]) {
    next = () => answer({}, status, left);
    await assert.rejects(c.position('imo', '1234567'), { code });
  }
  assert.throws(() => c.position('imo', '../x'), { code: 'tooShort' });
});

test('the server answers only this computer and never serves the key', async () => {
  const app = createApp(createClient('secret', { fetch: async () => answer({ vessels: [{ imo: 1234567, name: 'TEST SHIP' }] }) }));
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const get = (path, headers = {}) => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: app.address().port, path, headers: { host: 'localhost', ...headers } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; }).on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject).end();
  });
  try {
    const ok = await get('/api/search?q=test');
    assert.deepEqual(JSON.parse(ok.body).ships.map((s) => s.name), ['TEST SHIP']);
    assert.ok(!ok.body.includes('secret'));
    assert.equal((await get('/api/search?q=test', { host: 'evil.example' })).status, 403);
    assert.equal((await get('/api/search?q=test', { 'sec-fetch-site': 'cross-site' })).status, 403);
    for (const path of ['/vesselapi-key.txt', '/search/../vesselapi-key.txt', '/search/%2e%2e/vesselapi-key.txt', '/.git/config', '/search/server.mjs']) assert.equal((await get(path)).status, 404, path);
    // Every file the page loads has to be on the list.
    for (const path of ['index.html', 'app.js', 'data/voyage.json', 'data/weather.json', 'data/land.json', 'search/index.html', 'search/search.js', 'search/strings.js', 'search/search.css', 'search/land.json', 'style.css', 'lib/i18n.js', 'lib/route.js', 'lib/weather.js']) assert.equal((await get(`/${path}`)).status, 200, path);
  } finally { app.close(); }
});

test('the search page has the same text in every language', () => {
  const shape = (o) => Object.entries(o).map(([k, v]) => `${k}:${typeof v === 'object' ? shape(v) : typeof v}`).sort().join();
  for (const [code, s] of Object.entries(STRINGS)) assert.equal(shape(s), shape(STRINGS.en), code);
  const html = readFileSync(new URL('../search/index.html', import.meta.url), 'utf8');
  for (const [, key] of html.matchAll(/data-t(?:-label)?="(\w+)"/g)) assert.ok(STRINGS.en.page[key], key);
});
