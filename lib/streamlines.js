// Evenly spaced streamlines through a wind field, in screen pixels.

/**
 * wind(x, y) returns [right, up, speed] or null. Returns lines as arrays of [x, y, speed].
 * A line starts only in an empty cell and stops when it reaches a cell another line uses.
 */
export function streamlines(wind, width, height, { gap = 20, step = 4, shortest = 45, longest = 900 } = {}) {
  const [cols, rows] = [Math.ceil(width / gap), Math.ceil(height / gap)];
  const taken = new Int32Array(cols * rows);
  const lines = [];
  const cell = (x, y) => Math.floor(y / gap) * cols + Math.floor(x / gap);
  const inside = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
  const unit = (x, y) => {
    const w = inside(x, y) ? wind(x, y) : null;
    return w && w[2] > 0.3 ? [w[0] / w[2], -w[1] / w[2], w[2]] : null;
  };

  // From the edges inwards, so lines run right across the map; then the middle fills the gaps.
  const seeds = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) seeds.push([Math.min(r, c, rows - 1 - r, cols - 1 - c), c, r]);
  seeds.sort((a, b) => a[0] - b[0]);

  for (const [, c, r] of seeds) {
    if (taken[r * cols + c]) continue;
    const id = lines.length + 1;
    const used = [];
    const trace = (dir) => {
      const pts = [];
      let [x, y] = [(c + 0.5) * gap, (r + 0.5) * gap];
      let here = -1;
      for (let n = 0; n < longest / step; n++) {
        const a = unit(x, y);
        if (!a) break;
        const k = cell(x, y);
        if (k !== here) {
          // Its own cells may not be entered twice either, so spirals end.
          if (taken[k] && !(pts.length === 0 && taken[k] === id)) break;
          taken[k] = id;
          used.push(k);
          here = k;
        }
        pts.push([x, y, a[2]]);
        const b = unit(x + (dir * a[0] * step) / 2, y + (dir * a[1] * step) / 2) ?? a;
        x += dir * b[0] * step;
        y += dir * b[1] * step;
      }
      return pts;
    };
    const ahead = trace(1);
    const behind = trace(-1);
    const line = [...behind.slice(1).reverse(), ...ahead];
    if ((line.length - 1) * step < shortest) for (const k of used) taken[k] = 0;
    else lines.push(line);
  }
  return lines;
}
