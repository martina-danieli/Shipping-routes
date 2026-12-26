import { LANGUAGES, pickLanguage } from '../lib/i18n.js';
import { compass } from '../lib/route.js';
import { loadSea, windAt } from '../lib/weather.js';
import { STRINGS } from './strings.js';

const $ = (id) => document.getElementById(id);
const HOUR = 3600e3;
const RAD = Math.PI / 180;
const RAMP = [[0, '#f3f3d2'], [8, '#c4e3c9'], [16, '#83cad0'], [24, '#549fcb'], [32, '#6f73bd'], [40, '#9a4f9b']];
const SPANS = [3, 8, 20, 45, 100]; // degrees of longitude across the map

let ships = null; // search results
let found = null; // position of the chosen ship
let message = () => '';
let left = null;
let zoom = 2;
let start = Date.now();
let hours = 0;
let weather = null; // wind around the ship
let wind = null; // that wind at the selected time
let daily = null; // { stops, data } or { failed: true }
let request = 0;
let proj = null;

/* ---------- language ---------- */
let t, locale, points, date;
function setLanguage(code) {
  t = STRINGS[code];
  ({ locale, compass: points } = LANGUAGES[code]);
  const fmt = (o) => { const f = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...o }); return (x) => f.format(x); };
  date = { local: fmt({}), utc: fmt({ year: 'numeric', weekday: undefined, timeZone: 'UTC' }) };
  document.documentElement.lang = code;
  document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t.page[el.dataset.t]; });
  document.querySelectorAll('[data-t-label]').forEach((el) => el.setAttribute('aria-label', t.page[el.dataset.tLabel]));
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === code));
  show();
}
const num = (v, digits = 0) => v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const point = (deg) => points[LANGUAGES.en.compass.indexOf(compass(deg))];
const coord = ([la, lo]) => `${num(Math.abs(la), 2)}° ${point(la < 0 ? 180 : 0)}, ${num(Math.abs(lo), 2)}° ${point(lo < 0 ? 270 : 90)}`;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* ---------- search ---------- */
async function ask(path) {
  let res, body;
  try { res = await fetch(path); } catch { throw new Error('noServer'); }
  try { body = await res.json(); } catch { throw new Error('noServer'); }
  left = body.left ?? left;
  if (!res.ok) throw new Error(body.error);
  return body;
}
const say = (text) => { message = text; showMessage(); };
const problem = (err) => { if (!STRINGS.en.problems[err.message]) console.error(err); return () => t.problems[err.message] ?? t.problems.unreachable; };

$('form').onsubmit = async (e) => {
  e.preventDefault();
  const id = ++request;
  ships = found = null;
  show();
  say(() => t.searching);
  try {
    const body = await ask(`/api/search?q=${encodeURIComponent($('q').value)}`);
    if (id !== request) return;
    ships = body.ships;
    const n = ships.length;
    say(() => t.found(n));
    show();
  } catch (err) { if (id === request) say(problem(err)); }
};

async function choose(ship) {
  const id = ++request;
  found = null;
  show();
  say(() => t.loading);
  try {
    const { position } = await ask(`/api/position?type=${ship.imo ? 'imo' : 'mmsi'}&id=${ship.imo ?? ship.mmsi}`);
    if (id !== request) return;
    found = position;
    found.ship.name ??= ship.name;
    ships = null;
    [start, hours, zoom, weather, daily] = [Date.now(), 0, 2, null, null];
    say(() => '');
    show();
    $('name').focus();
    loadDays();
    loadWind();
  } catch (err) { if (id === request) say(problem(err)); }
}

/* ---------- weather ---------- */
/** Wind on a grid that covers the map, in the form lib/weather.js reads. */
async function loadWind() {
  const id = request;
  const at = zoom;
  weather = null;
  showTime();
  const [north, west] = proj.from(0, 0);
  const [south, east] = proj.from(proj.w, proj.h);
  const step = (east - west) / 10.9;
  const [cols, rows] = [12, Math.ceil((north - south) / step) + 1];
  const grid = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) grid.push([Math.min(90, south + r * step), west + c * step]);
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: grid.map((p) => p[0].toFixed(2)).join(','), longitude: grid.map((p) => (((p[1] + 540) % 360) - 180).toFixed(2)).join(','),
    hourly: 'wind_speed_10m,wind_direction_10m', wind_speed_unit: 'kn', forecast_days: 7, timeformat: 'unixtime', timezone: 'GMT',
  });
  let next;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
    const data = await res.json();
    const times = data[0].hourly.time;
    const part = (f) => times.map((_, i) => data.map(({ hourly: h }) => {
      const [s, a] = [h.wind_speed_10m[i], h.wind_direction_10m[i]];
      return s == null || a == null ? null : -10 * s * f(a * RAD); // tenths of a knot, towards
    }));
    const g = { south, west, step, rows, cols, u: part(Math.sin), v: part(Math.cos) };
    next = { times, near: g, full: g };
  } catch (err) { console.error(err); next = { failed: true }; }
  if (id !== request || at !== zoom) return;
  weather = next;
  showTime();
}

async function loadDays() {
  const id = request;
  const position = [found.lat, found.lon];
  const stops = [0, 1, 2, 3, 4, 5].map((d) => ({ position, time: start + d * 24 * HOUR }));
  const data = await loadSea(stops);
  if (id !== request) return;
  daily = { stops, data };
  showDays();
}

/* ---------- map ---------- */
const layers = ['base', 'wind', 'top'].map((id) => $(id).getContext('2d'));
const [base, streaks, top] = layers;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let streakColour = css('--streak');
const mercator = (la) => Math.log(Math.tan(Math.PI / 4 + (la * RAD) / 2)) / RAD;
const unmercator = (y) => (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;
let land = [];
fetch('land.json').then((r) => r.json()).then((d) => { land = d; if (found) drawTop(); }, console.error);

function project() {
  const { clientWidth: w, clientHeight: h } = $('map');
  const k = w / SPANS[zoom];
  const [cx, cy] = [found.lon, mercator(Math.max(-85, Math.min(85, found.lat)))];
  proj = {
    w, h, k,
    to: ([la, lo]) => [w / 2 + (lo - cx) * k, h / 2 - (mercator(Math.max(-89, Math.min(89, la))) - cy) * k],
    from: (x, y) => [unmercator(cy - (y - h / 2) / k), cx + (x - w / 2) / k],
  };
  const dpr = Math.min(devicePixelRatio || 1, 2);
  for (const c of layers) {
    c.canvas.width = w * dpr;
    c.canvas.height = h * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const STOPS = RAMP.map(([v, c]) => [v, rgb(c)]);
function shade(knots) {
  let i = 1;
  while (i < STOPS.length - 1 && knots > STOPS[i][0]) i++;
  const [[a, ca], [b, cb]] = [STOPS[i - 1], STOPS[i]];
  const f = Math.min(1, (knots - a) / (b - a));
  return ca.map((c, j) => c + (cb[j] - c) * f);
}

function drawWind() {
  const { w, h, from } = proj;
  base.clearRect(0, 0, w, h);
  streaks.clearRect(0, 0, w, h);
  if (!wind) return;
  const n = 6;
  const [cols, rows] = [Math.ceil(w / n), Math.ceil(h / n)];
  const img = new ImageData(cols, rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const uv = wind(...from((c + 0.5) * n, (r + 0.5) * n));
      if (uv) img.data.set([...shade(Math.hypot(...uv)), 255], (r * cols + c) * 4);
    }
  const small = Object.assign(document.createElement('canvas'), { width: cols, height: rows });
  small.getContext('2d').putImageData(img, 0, 0);
  base.globalAlpha = +css('--shade');
  base.drawImage(small, 0, 0, cols * n, rows * n);
  base.globalAlpha = 1;
  if (calm.matches) drawArrows();
}

function drawArrows() {
  streaks.strokeStyle = `rgba(${css('--streak')}, .75)`;
  streaks.lineWidth = 1.3;
  for (let y = 20; y < proj.h; y += 38)
    for (let x = 20; x < proj.w; x += 38) {
      const uv = wind(...proj.from(x, y));
      if (!uv) continue;
      const s = Math.hypot(...uv) || 1;
      const [dx, dy] = [(uv[0] / s) * Math.min(14, 4 + s / 3), (-uv[1] / s) * Math.min(14, 4 + s / 3)];
      streaks.beginPath();
      streaks.moveTo(x - dx, y - dy);
      streaks.lineTo(x + dx, y + dy);
      streaks.lineTo(x + dx * 0.4 - dy * 0.35, y + dy * 0.4 + dx * 0.35);
      streaks.moveTo(x + dx, y + dy);
      streaks.lineTo(x + dx * 0.4 + dy * 0.35, y + dy * 0.4 - dx * 0.35);
      streaks.stroke();
    }
}

let particles = [];
const spawn = () => ({ x: Math.random() * proj.w, y: Math.random() * proj.h, age: Math.random() * 90 });
function seed() {
  particles = Array.from({ length: Math.round((proj.w * proj.h) / 420) }, spawn);
}
function flow() {
  streaks.globalCompositeOperation = 'destination-in';
  streaks.fillStyle = 'rgba(0,0,0,.94)';
  streaks.fillRect(0, 0, proj.w, proj.h);
  streaks.globalCompositeOperation = 'source-over';
  streaks.strokeStyle = `rgba(${streakColour}, .6)`;
  streaks.lineWidth = 1.1;
  streaks.beginPath();
  for (const p of particles) {
    const uv = p.age++ < 90 && wind(...proj.from(p.x, p.y));
    if (!uv) { Object.assign(p, spawn(), { age: 0 }); continue; }
    const [x, y] = [p.x + uv[0] * 0.07, p.y - uv[1] * 0.07];
    streaks.moveTo(p.x, p.y);
    streaks.lineTo(x, y);
    [p.x, p.y] = [x, y];
  }
  streaks.stroke();
}
function frame() {
  if (found && wind && !calm.matches) flow();
  requestAnimationFrame(frame);
}

function drawTop() {
  const { w, h, to, from } = proj;
  top.clearRect(0, 0, w, h);
  const [west, east] = [from(0, 0)[1], from(w, 0)[1]];
  top.beginPath();
  // Near the date line the other side of the world map has to be drawn too.
  for (const shift of [-360, 0, 360]) {
    if (180 + shift < west || -180 + shift > east) continue;
    for (const rings of land)
      for (const ring of rings) {
        ring.forEach(([lo, la], i) => top[i ? 'lineTo' : 'moveTo'](...to([la, lo + shift])));
        top.closePath();
      }
  }
  top.fillStyle = css('--land');
  top.fill('evenodd');
  top.strokeStyle = css('--coast');
  top.lineWidth = 0.8;
  top.stroke();

  top.save();
  top.translate(w / 2, h / 2);
  top.beginPath();
  if (found.heading == null) top.arc(0, 0, 8, 0, 7); // direction unknown
  else {
    top.rotate(found.heading * RAD);
    top.moveTo(0, -14); top.lineTo(9, 11); top.lineTo(0, 6); top.lineTo(-9, 11);
    top.closePath();
  }
  top.fillStyle = css('--route');
  top.strokeStyle = css('--halo');
  top.lineWidth = 2;
  top.stroke();
  top.fill();
  top.restore();
}

/* ---------- page ---------- */
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text, className: cls ?? '' });
function showMessage() {
  $('message').textContent = [message(), left == null ? '' : t.left(num(left))].filter(Boolean).join(' ');
}
const details = (s) => [s.type, s.flag, s.built && t.built(s.built), s.length && `${num(s.length)} m`, s.imo ? `IMO ${s.imo}` : `MMSI ${s.mmsi}`, s.gone && t.gone].filter(Boolean).join(' · ');

function show() {
  showMessage();
  $('results').replaceChildren(...(ships ?? []).map((s) => {
    const b = Object.assign(el('button', ''), { type: 'button', onclick: () => choose(s) });
    b.append(el('b', s.name ?? t.noName), el('span', details(s)));
    const li = el('li', '');
    li.append(b);
    return li;
  }));
  $('ship').hidden = !found;
  document.title = found ? `${found.ship.name ?? t.noName} | ${t.page.title}` : t.page.title;
  if (!found) return;
  const { ship } = found;
  const age = Math.max(0, (Date.now() - Date.parse(found.time)) / HOUR);
  $('name').textContent = ship.name ?? t.noName;
  $('status').textContent = [t.status(t.ago(age), date.local(Date.parse(found.time))), age > 12 && !(found.speed < 1) && t.old, found.doubtful && t.doubtful].filter(Boolean).join(' ');
  const facts = {
    position: coord([found.lat, found.lon]),
    speed: found.speed == null ? null : found.speed < 0.5 ? t.stopped : `${num(found.speed, 1)} ${t.knots}`,
    course: found.course == null || !(found.speed >= 0.5) ? null : `${num(found.course)}° ${point(found.course)}`,
    destination: found.destination, eta: found.eta && `${date.utc(Date.parse(found.eta))} UTC`,
    type: ship.type, flag: ship.flag, built: ship.built, length: ship.length && `${num(ship.length)} m`,
    IMO: ship.imo, MMSI: ship.mmsi,
  };
  $('facts').replaceChildren(...Object.entries(facts).map(([k, v]) => {
    const div = el('div', '');
    div.append(el('dt', t.facts[k] ?? k), el('dd', v || '–'));
    return div;
  }));
  $('in').disabled = zoom === 0;
  $('out').disabled = zoom === SPANS.length - 1;
  project();
  seed();
  showTime();
}

function showTime() {
  const time = start + hours * HOUR;
  $('hours').value = hours;
  $('when').textContent = hours ? date.local(time) : t.now;
  $('hours').setAttribute('aria-valuetext', $('when').textContent);
  wind = weather && !weather.failed ? windAt(weather, time) : null;
  const uv = wind?.(found.lat, found.lon);
  $('readout').textContent = uv ? t.windHere(num(Math.hypot(...uv)), point((Math.atan2(-uv[0], -uv[1]) / RAD + 360) % 360)) : weather ? t.noWeather : t.loadingWeather;
  drawWind();
  drawTop();
  showDays();
}

function showDays() {
  const { stops, data } = daily ?? { stops: [], data: [] };
  $('days').replaceChildren(...stops.map(({ time }, i) => {
    const uv = weather && !weather.failed ? windAt(weather, time)?.(found.lat, found.lon) : null;
    const tr = document.createElement('tr');
    const amount = (v, unit, digits) => (v == null ? '–' : `${num(v, digits)} ${unit}`);
    tr.append(el('td', date.local(time)), el('td', uv ? t.windCell(num(Math.hypot(...uv)), point((Math.atan2(-uv[0], -uv[1]) / RAD + 360) % 360)) : '–'),
      el('td', amount(data[i].gust, 'kn'), 'num'), el('td', amount(data[i].wave, 'm', 1), 'num'));
    return tr;
  }));
}

const setZoom = (z) => { zoom = Math.max(0, Math.min(SPANS.length - 1, z)); show(); loadWind(); };
$('in').onclick = () => setZoom(zoom - 1);
$('out').onclick = () => setZoom(zoom + 1);
$('hours').oninput = (e) => { hours = +e.target.value; showTime(); };
let resizing;
let size = '';
new ResizeObserver(() => {
  const next = `${$('map').clientWidth}x${$('map').clientHeight}`;
  if (next === '0x0' || next === size) return;
  const first = !size;
  size = next;
  if (first) return;
  clearTimeout(resizing);
  resizing = setTimeout(() => { if (found) { show(); loadWind(); } }, 300);
}).observe($('map'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { streakColour = css('--streak'); if (found) showTime(); });

$('ramp').replaceChildren(...RAMP.map(([v, c]) => Object.assign(document.createElement('b'), { textContent: v, style: `background:${c}` })));
for (const b of document.querySelectorAll('[data-lang]'))
  b.onclick = () => {
    setLanguage(b.dataset.lang);
    try { localStorage.setItem('language', b.dataset.lang); } catch { /* the choice lasts until the page closes */ }
  };
let saved = null;
try { saved = localStorage.getItem('language'); } catch { /* storage can be blocked */ }
setLanguage(pickLanguage(saved, navigator.languages));
// Without the local server, as on the public site, say so before anyone types. This uses no calls.
ask('/api/status').then(showMessage, (err) => { if (!request) say(problem(err)); });
requestAnimationFrame(frame);
