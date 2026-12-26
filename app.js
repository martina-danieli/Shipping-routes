import { LANGUAGES, pickLanguage } from './lib/i18n.js';
import { averageSpeed, compass, plan, windEffect } from './lib/route.js';
import { loadAlong, loadWind } from './lib/weather.js';

const $ = (id) => document.getElementById(id);
const HOUR = 3600e3;
const RAD = Math.PI / 180;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const RAMP = [[0, '#f3f3d2'], [8, '#c4e3c9'], [16, '#83cad0'], [24, '#549fcb'], [32, '#6f73bd'], [40, '#9a4f9b']];

/* ---------- language ---------- */
let saved = null;
try { saved = localStorage.getItem('language'); } catch { /* storage can be blocked */ }
let t, day, stamp;
let showVoyage = () => {}; // set once the voyage has loaded
function setLanguage(code) {
  t = LANGUAGES[code];
  const fmt = (o) => { const f = new Intl.DateTimeFormat(t.locale, o); return (time) => f.format(time); };
  day = fmt({ weekday: 'short', day: 'numeric', month: 'short' });
  stamp = fmt({ weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  document.documentElement.lang = code;
  document.title = t.page.title;
  document.querySelectorAll('[data-t]').forEach((el) => { el.textContent = t.page[el.dataset.t]; });
  document.querySelectorAll('[data-t-label]').forEach((el) => el.setAttribute('aria-label', t.page[el.dataset.tLabel]));
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === code));
  showVoyage();
}
for (const b of document.querySelectorAll('[data-lang]'))
  b.onclick = () => {
    setLanguage(b.dataset.lang);
    try { localStorage.setItem('language', b.dataset.lang); } catch { /* the choice lasts until the page closes */ }
  };
setLanguage(pickLanguage(saved, navigator.languages));
const num = (v, digits = 0) => v.toLocaleString(t.locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
const portName = (port) => t.ports[port] ?? port;
const wind = (deg) => t.compass[LANGUAGES.en.compass.indexOf(compass(deg))];

const read = async (file) => {
  const res = await fetch(file, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  return res.json();
};
const [voyage, land] = await Promise.all([read('data/voyage.json'), read('data/land.json')]).catch((err) => {
  showVoyage = () => { $('status').textContent = t.loadFailed; };
  showVoyage();
  throw err;
});

const { vessel, fix, declared, arrived } = voyage;
// Once the ship is in port the voyage ends there.
if (arrived)
  voyage.route = [...voyage.route.slice(0, voyage.route.findIndex((p) => p.port === arrived.port)), { at: [fix.lat, fix.lon], port: arrived.port }];
const now = Math.max(Date.now(), Date.parse(fix.time));
const average = averageSpeed(voyage);
let speed = +(average ?? fix.speed).toFixed(1);
let course = plan(voyage, speed);
let hours = 0;
let view = 'near';
let field = null; // wind loader for the current view
let frozen = null; // that field at the selected time
let proj = null;
let request = 0;
let forecast = null; // { stops, data }, or { failed: true }

const coord = ([la, lo]) => `${num(Math.abs(la), 2)}° ${wind(la < 0 ? 180 : 0)}, ${num(Math.abs(lo), 2)}° ${wind(lo < 0 ? 270 : 90)}`;
const time = () => now + hours * HOUR;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/* ---------- map ---------- */
const layers = ['base', 'wind', 'top'].map((id) => $(id).getContext('2d'));
const [base, streaks, top] = layers;
const mercator = (la) => Math.log(Math.tan(Math.PI / 4 + (la * RAD) / 2)) / RAD;
const unmercator = (y) => (2 * Math.atan(Math.exp(y * RAD)) - Math.PI / 2) / RAD;

function project() {
  const { clientWidth: w, clientHeight: h } = $('map');
  const pts = view === 'full' ? voyage.route.map((p) => p.at) : [0, 24, 48, 72, 96, 120].map((x) => course.at(now + x * HOUR).position);
  const pad = view === 'full' ? 4 : 2.5;
  const xs = pts.map((p) => p[1]);
  const ys = pts.map((p) => mercator(p[0]));
  const [x0, x1, y0, y1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...ys) - pad, Math.max(...ys) + pad];
  const k = Math.min(w / (x1 - x0), h / (y1 - y0));
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  proj = {
    w, h, k,
    to: ([la, lo]) => [w / 2 + (lo - cx) * k, h / 2 - (mercator(la) - cy) * k],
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
  base.clearRect(0, 0, proj.w, proj.h);
  streaks.clearRect(0, 0, proj.w, proj.h);
  if (!frozen) return;
  const n = 6;
  const [cols, rows] = [Math.ceil(proj.w / n), Math.ceil(proj.h / n)];
  const img = new ImageData(cols, rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const uv = frozen(...proj.from((c + 0.5) * n, (r + 0.5) * n));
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
      const uv = frozen(...proj.from(x, y));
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
    const uv = p.age++ < 90 && frozen(...proj.from(p.x, p.y));
    if (!uv) { Object.assign(p, spawn(), { age: 0 }); continue; }
    const [x, y] = [p.x + uv[0] * 0.07, p.y - uv[1] * 0.07];
    streaks.moveTo(p.x, p.y);
    streaks.lineTo(x, y);
    [p.x, p.y] = [x, y];
  }
  streaks.stroke();
}
let streakColour = css('--streak');

function drawTop() {
  const { w, h, to } = proj;
  top.clearRect(0, 0, w, h);
  top.lineJoin = top.lineCap = 'round';
  top.beginPath();
  for (const rings of land)
    for (const ring of rings) {
      ring.forEach(([lo, la], i) => top[i ? 'lineTo' : 'moveTo'](...to([la, lo])));
      top.closePath();
    }
  top.fillStyle = css('--land');
  top.fill('evenodd');
  top.strokeStyle = css('--coast');
  top.lineWidth = 0.8;
  top.stroke();

  const line = (pts, dash, width) => {
    top.beginPath();
    pts.forEach((p, i) => top[i ? 'lineTo' : 'moveTo'](...to(p)));
    top.setLineDash(dash);
    top.lineWidth = width;
    top.stroke();
    top.setLineDash([]);
  };
  top.strokeStyle = css('--route');
  const ahead = course.path;
  line([...voyage.route.slice(0, voyage.route.length - ahead.length + 1).map((p) => p.at), ahead[0]], [], 2.5);
  line(ahead, [7, 6], 2);

  const boxes = [];
  const label = (text, [x, y], bold) => {
    top.font = `${bold ? 600 : 400} 14px ${getComputedStyle(document.body).fontFamily}`;
    const width = top.measureText(text).width;
    for (const [dx, dy] of [[11, 0], [-11 - width, 0], [-width / 2, -17], [-width / 2, 17]]) {
      const box = [x + dx - 2, y + dy - 9, x + dx + width + 2, y + dy + 9];
      if (box[0] < 2 || box[2] > w - 2 || box[1] < 2 || box[3] > h - 2) continue;
      if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      boxes.push(box);
      top.textBaseline = 'middle';
      top.strokeStyle = css('--halo');
      top.lineWidth = 4;
      top.strokeText(text, x + dx, y + dy);
      top.fillStyle = css('--ink');
      top.fillText(text, x + dx, y + dy);
      return;
    }
  };
  const dot = (p, r) => {
    top.beginPath();
    top.arc(...to(p), r, 0, 7);
    top.fillStyle = css('--halo');
    top.fill();
    top.strokeStyle = css('--route');
    top.lineWidth = 2;
    top.stroke();
  };

  const ship = course.at(time());
  const s = to(ship.position);
  boxes.push([s[0] - 13, s[1] - 13, s[0] + 13, s[1] + 13]);
  const marks = view === 'near'
    ? [1, 2, 3, 4, 5].map((d) => [course.at(now + d * 24 * HOUR).position, day(now + d * 24 * HOUR)])
    : voyage.route.filter((p) => p.port).map((p) => [p.at, portName(p.port)]);
  marks.forEach(([p]) => dot(p, 4.5));
  marks.forEach(([p, text]) => label(text, to(p)));

  top.save();
  top.translate(...s);
  top.rotate(ship.heading * RAD);
  top.beginPath();
  top.moveTo(0, -14); top.lineTo(9, 11); top.lineTo(0, 6); top.lineTo(-9, 11);
  top.closePath();
  top.fillStyle = css('--route');
  top.strokeStyle = css('--halo');
  top.lineWidth = 2;
  top.stroke();
  top.fill();
  top.restore();
}

/* ---------- page ---------- */
function setTime(h) {
  hours = h;
  $('hours').value = h;
  $('when').textContent = h < 1 ? t.now : stamp(time());
  $('hours').setAttribute('aria-valuetext', stamp(time()));
  frozen = field?.(time()) ?? null;
  const ship = course.at(time());
  let text = t.estimate(coord(ship.position));
  const uv = frozen?.(...ship.position);
  if (uv) {
    const knots = Math.hypot(...uv);
    const from = (Math.atan2(-uv[0], -uv[1]) / RAD + 360) % 360;
    text += ` ${t.windHere(num(knots), wind(from), t.effects[windEffect(knots, from, ship.heading)])}`;
  }
  $('readout').textContent = arrived ? t.inPort(portName(arrived.port)) : ship.arrived ? t.routeEnd : text;
  drawWind();
  drawTop();
}

const row = (cells) => {
  const tr = document.createElement('tr');
  cells.forEach(([text, num]) => {
    const td = tr.insertCell();
    td.textContent = text;
    if (num) td.className = 'num';
  });
  return tr;
};

function showEtas() {
  $('etas').replaceChildren(...course.etas.map((e) => row([
    [portName(e.port)], [arrived ? t.arrivedCell(stamp(Date.parse(arrived.time))) : stamp(e.time)],
    [e.port === declared?.port && declared.eta ? stamp(Date.parse(declared.eta)) : '–'],
    [`${num(e.nm)} ${t.nm}`, true],
  ])));
}

async function showWeather() {
  const id = request;
  const stops = [1, 2, 3, 4, 5].map((d) => ({ time: now + d * 24 * HOUR, ...course.at(now + d * 24 * HOUR) }));
  const next = await loadAlong(stops).then((data) => ({ stops, data }), () => ({ failed: true }));
  if (id !== request) return;
  forecast = next;
  showForecast();
}

function showForecast() {
  if (!forecast || forecast.failed) {
    $('outlook').textContent = forecast ? t.forecastFailed : t.forecastLoading;
    $('days').replaceChildren();
    return;
  }
  const { stops, data } = forecast;
  const effects = data.map((w, i) => (w.wind == null ? null : windEffect(w.wind, w.from, stops[i].heading)));
  const amount = (v, unit, digits) => (v == null ? '–' : `${num(v, digits)} ${unit}`);
  $('days').replaceChildren(...stops.map((s, i) => row([
    [stamp(s.time)], [coord(s.position)],
    [data[i].wind == null ? '–' : t.windCell(amount(data[i].wind, 'kn'), wind(data[i].from))],
    [arrived ? '–' : t.effects[effects[i]] ?? '–'], [amount(data[i].gust, 'kn'), true], [amount(data[i].wave, 'm', 1), true],
  ])));
  const against = stops.filter((_, i) => effects[i] === 'headwind' && data[i].wind >= 15).map((s) => day(s.time));
  $('outlook').textContent = arrived ? t.forecastFor(portName(arrived.port)) : against.length ? t.headwinds(against) : t.noHeadwinds;
}

async function refreshField() {
  const id = request;
  const [n, w] = proj.from(0, 0);
  const [s, e] = proj.from(proj.w, proj.h);
  try {
    const next = await loadWind({ west: w, east: e, south: s, north: n });
    if (id !== request) return;
    field = next;
    setTime(hours);
  } catch { /* the weather section reports the failure; the route still shows */ }
}

function rebuild() {
  request++;
  field = null;
  project();
  seed();
  setTime(hours);
  refreshField();
}

function showStatus() {
  const age = (Date.now() - Date.parse(fix.time)) / HOUR;
  const from = portName(voyage.departure.port);
  document.title = `${vessel.name} | ${t.page.title}`;
  $('name').textContent = vessel.name;
  $('status').textContent = arrived
    ? t.arrivedStatus(portName(arrived.port), from, stamp(Date.parse(arrived.time)))
    : t.status({
      to: portName(declared?.port ?? course.etas[0]?.port), from, ago: t.ago(age), at: coord([fix.lat, fix.lon]),
      speed: num(fix.speed, 1), calculated: fix.calculated, old: age > 36,
    });
  $('basis').textContent = arrived ? t.complete : average ? t.basisAverage(num(average, 1))
    : fix.calculated ? t.basisCalculated : t.basisReported;
}

/* ---------- controls ---------- */
let playing = false;
const play = (on) => { playing = on; $('play').textContent = on ? t.pause : t.play; };
$('play').onclick = () => { if (!playing && hours >= 120) setTime(0); play(!playing); };
$('hours').oninput = (e) => { play(false); setTime(+e.target.value); };
for (const b of document.querySelectorAll('[data-view]'))
  b.onclick = () => {
    if (view === b.dataset.view) return;
    view = b.dataset.view;
    document.querySelectorAll('[data-view]').forEach((x) => x.setAttribute('aria-pressed', x === b));
    rebuild();
    showWeather();
  };
$('speed').onchange = (e) => {
  const v = Math.min(25, Math.max(1, +e.target.value || speed));
  e.target.value = speed = v;
  course = plan(voyage, v);
  showEtas();
  rebuild();
  showWeather();
};
let resizing;
let size = '';
new ResizeObserver(() => {
  const next = `${$('map').clientWidth}x${$('map').clientHeight}`;
  if (size && size !== next) { clearTimeout(resizing); resizing = setTimeout(() => { rebuild(); showWeather(); }, 300); }
  size = next;
}).observe($('map'));
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { streakColour = css('--streak'); setTime(hours); });

let last = 0;
let carry = 0;
function frame(t) {
  const dt = Math.min(100, t - last);
  last = t;
  if (playing) {
    carry += dt / 120; // about 8 forecast hours a second
    if (carry >= 1) {
      setTime(Math.min(120, hours + Math.floor(carry)));
      carry %= 1;
      if (hours >= 120) play(false);
    }
  }
  if (frozen && !calm.matches) flow();
  requestAnimationFrame(frame);
}

/* ---------- start ---------- */
$('source').textContent = fix.source;
$('speed').value = speed;
$('speed').parentElement.hidden = Boolean(arrived);
$('ramp').replaceChildren(...RAMP.map(([v, c]) => Object.assign(document.createElement('b'), { textContent: v, style: `background:${c}` })));
showVoyage = () => {
  showStatus();
  play(playing);
  showEtas();
  showForecast();
  if (proj) setTime(hours);
};
showVoyage();
rebuild();
showWeather();
requestAnimationFrame(frame);
