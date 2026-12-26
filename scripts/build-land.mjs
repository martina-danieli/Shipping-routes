// Rebuilds data/land.json from Natural Earth's ne_50m_land.geojson (public domain).
// Usage: node scripts/build-land.mjs path/to/ne_50m_land.geojson
// Add "world" at the end to rebuild search/land.json, which covers the whole world, instead.
import { readFileSync, writeFileSync } from 'node:fs';
const world = process.argv[3] === 'world';
const [W, S, E, N] = world ? [-180, -90, 180, 90] : [-25, 2, 75, 64];
const src = JSON.parse(readFileSync(process.argv[2]));
// Sutherland–Hodgman clip against one edge of the box.
const clip = (ring, inside, cut) =>
  ring.flatMap((p, i) => {
    const q = ring[(i + ring.length - 1) % ring.length];
    return inside(p) ? (inside(q) ? [p] : [cut(q, p), p]) : inside(q) ? [cut(q, p)] : [];
  });
const atX = (x) => (a, b) => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
const atY = (y) => (a, b) => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
const out = [];
for (const { geometry: g } of src.features)
  for (const poly of g.type === 'Polygon' ? [g.coordinates] : g.coordinates) {
    const rings = poly
      .map((r) => {
        r = clip(r.slice(0, -1), (p) => p[0] >= W, atX(W));
        r = clip(r, (p) => p[0] <= E, atX(E));
        r = clip(r, (p) => p[1] >= S, atY(S));
        r = clip(r, (p) => p[1] <= N, atY(N));
        return r.map((p) => p.map((v) => +v.toFixed(2))).filter((p, i, a) => !i || p.join() !== a[i - 1].join());
      })
      .filter((r) => r.length > 2);
    if (rings.length) out.push(rings);
  }
writeFileSync(new URL(world ? '../search/land.json' : '../data/land.json', import.meta.url), JSON.stringify(out));
console.log(`${out.length} polygons`);
