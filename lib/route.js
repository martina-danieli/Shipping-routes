// Route geometry, position estimates and ETAs. No dependencies; runs in the browser and in Node.
const RAD = Math.PI / 180;
const EARTH_NM = 3440.065;
const HOUR = 3600e3;

/** Great-circle distance in nautical miles between two [lat, lon] points. */
export function distance([la1, lo1], [la2, lo2]) {
  const s =
    Math.sin(((la2 - la1) * RAD) / 2) ** 2 +
    Math.cos(la1 * RAD) * Math.cos(la2 * RAD) * Math.sin(((lo2 - lo1) * RAD) / 2) ** 2;
  return 2 * EARTH_NM * Math.asin(Math.sqrt(s));
}

/** Initial bearing in degrees (0 = north, clockwise). */
export function bearing([la1, lo1], [la2, lo2]) {
  const d = (lo2 - lo1) * RAD;
  const y = Math.sin(d) * Math.cos(la2 * RAD);
  const x = Math.cos(la1 * RAD) * Math.sin(la2 * RAD) - Math.sin(la1 * RAD) * Math.cos(la2 * RAD) * Math.cos(d);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

const length = (pts) => pts.slice(1).reduce((sum, p, i) => sum + distance(pts[i], p), 0);

/** Index of the route leg the ship is on: the one a detour through the ship lengthens least. */
export function currentLeg(route, position) {
  let best = 0;
  let least = Infinity;
  for (let i = 0; i < route.length - 1; i++) {
    const [a, b] = [route[i].at, route[i + 1].at];
    const detour = distance(a, position) + distance(position, b) - distance(a, b);
    if (detour < least) [best, least] = [i, detour];
  }
  return best;
}

/** Mean speed in knots since departure, or null if too little time has passed to be meaningful. */
export function averageSpeed({ route, departure, fix }) {
  const hours = (Date.parse(fix.time) - Date.parse(departure.time)) / HOUR;
  if (!(hours >= 3)) return null;
  const at = [fix.lat, fix.lon];
  return length([...route.slice(0, currentLeg(route, at) + 1).map((p) => p.at), at]) / hours;
}

/** Everything ahead of the ship at a constant speed: remaining path, ETAs and position over time. */
export function plan(voyage, speed) {
  const start = [voyage.fix.lat, voyage.fix.lon];
  const t0 = Date.parse(voyage.fix.time);
  const ahead = voyage.route.slice(currentLeg(voyage.route, start) + 1);

  const stops = [{ at: start, arrive: 0, leave: 0, nm: 0 }];
  for (const p of ahead) {
    const prev = stops.at(-1);
    const leg = distance(prev.at, p.at);
    const arrive = prev.leave + leg / speed;
    stops.push({ at: p.at, port: p.port, nm: prev.nm + leg, arrive, leave: arrive + (p.delayHours ?? 0) });
  }

  return {
    speed,
    path: stops.map((s) => s.at),
    etas: stops.filter((s) => s.port).map((s) => ({ port: s.port, nm: s.nm, time: new Date(t0 + s.arrive * HOUR) })),
    /** Estimated [lat, lon] and heading at a moment in time. */
    at(time) {
      const h = Math.max(0, (time - t0) / HOUR);
      for (let i = 1; i < stops.length; i++) {
        const [a, b] = [stops[i - 1], stops[i]];
        if (h > b.leave) continue;
        const f = Math.min(1, Math.max(0, (h - a.leave) / (b.arrive - a.leave || 1)));
        return {
          position: [a.at[0] + (b.at[0] - a.at[0]) * f, a.at[1] + (b.at[1] - a.at[1]) * f],
          heading: bearing(a.at, b.at),
          arrived: false,
        };
      }
      return { position: stops.at(-1).at, heading: 0, arrived: true };
    },
  };
}

/**
 * The declared destination if the ship has stopped there, otherwise null: two reports in a row within
 * 20 nm of it, with almost no movement in between. Stops at other ports on the way do not count.
 */
export function arrivedAt({ route, fix }, report, destination) {
  const port = route.find((p) => p.port === destination);
  if (!port) return null;
  const [before, here] = [fix, report].map((r) => [r.lat, r.lon]);
  const hours = (Date.parse(report.time) - Date.parse(fix.time)) / HOUR;
  const close = distance(before, port.at) < 20 && distance(here, port.at) < 20;
  return close && hours >= 1 && distance(before, here) / hours < 1 ? destination : null;
}

/** How the wind meets the ship. windFrom is the direction the wind comes from. */
export function windEffect(knots, windFrom, heading) {
  if (knots < 5) return 'light';
  const angle = Math.abs(((windFrom - heading + 540) % 360) - 180);
  return angle < 60 ? 'headwind' : angle < 120 ? 'crosswind' : 'tailwind';
}

export const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8];
