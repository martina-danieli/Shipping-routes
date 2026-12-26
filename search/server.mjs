// The private ship search. It runs on your own computer and only that computer can open it,
// because VesselAPI does not allow its data to be shown to anyone else without written consent.
//   npm run search     then open http://localhost:8010
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { Problem, createClient } from './vesselapi.js';

const root = new URL('../', import.meta.url);
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json' };
// Only these files are served, so the key can never be.
const FILES = new Set([
  'search/index.html', 'search/search.js', 'search/strings.js', 'search/search.css', 'search/land.json',
  'index.html', 'app.js', 'data/voyage.json', 'data/weather.json', 'data/land.json', // the page of the followed ship
  'style.css', 'lib/i18n.js', 'lib/route.js', 'lib/weather.js',
]);

export function createApp(client) {
  return createServer(async (req, res) => {
    const send = (status, type, body, extra) => {
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra });
      res.end(body);
    };
    const json = (status, body) => send(status, TYPES.json, JSON.stringify({ ...body, left: client.left() }));
    // Another web site must not be able to read results or use up the calls through this server.
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(403, 'text/plain', 'Open http://localhost instead');
    if (['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']) && req.url.startsWith('/api/')) return send(403, 'text/plain', 'Not allowed');
    if (req.method !== 'GET') return send(405, 'text/plain', 'Only GET');
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/') return send(302, 'text/plain', '', { location: '/search/' });
      if (url.pathname === '/api/status') return json(200, {});
      if (url.pathname === '/api/search') return json(200, { ships: await client.search(url.searchParams.get('q') ?? '') });
      if (url.pathname === '/api/position') return json(200, { position: await client.position(url.searchParams.get('type'), url.searchParams.get('id')) });
      const file = url.pathname === '/search/' ? 'search/index.html' : url.pathname.slice(1);
      if (!FILES.has(file)) return send(404, 'text/plain', 'Not found');
      return send(200, TYPES[file.split('.').pop()], readFileSync(new URL(file, root)));
    } catch (err) {
      if (err instanceof Problem) return json(err.status, { error: err.code });
      console.error(err);
      return json(500, { error: 'unreachable' });
    }
  });
}

async function findKey() {
  const file = new URL('vesselapi-key.txt', root);
  let key = process.env.VESSELAPI_KEY?.trim();
  try { key ||= readFileSync(file, 'utf8').trim(); } catch { /* first start */ }
  if (key) return key;
  if (!process.stdin.isTTY) throw new Error('No key: set VESSELAPI_KEY or put the key in vesselapi-key.txt');
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  key = (await ask.question('Paste your VesselAPI key and press Enter: ')).trim();
  ask.close();
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Error('That does not look like a key');
  writeFileSync(file, key + '\n', { mode: 0o600 });
  console.log('Saved in vesselapi-key.txt, which git ignores. Delete that file to use another key.');
  return key;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8010;
  try {
    const app = createApp(createClient(await findKey()));
    app.on('error', (err) => { console.error(err.code === 'EADDRINUSE' ? `Port ${port} is in use. The search may already be running: http://localhost:${port}` : err.message); process.exit(1); });
    app.listen(port, '127.0.0.1', () => console.log(`Ship search: http://localhost:${port}   (Ctrl+C to stop)`));
  } catch (err) { console.error(err.message); process.exit(1); }
}
