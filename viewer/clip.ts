// Screen paths clipped to the window (plus a margin) before they reach the SVG overlay. A line projected far off
// screen still costs its full length to paint, and a dashed one costs a dash per few pixels: the Radcliffe Wave's
// dotted curve ran 73,000 px from the Sun and held Safari and Firefox near 25 fps.
type P2 = [number, number] | null;

/** An SVG path through screen points, cut to [-m, W+m] x [-m, H+m]; null points break the line. */
export function clippedPath(pts: P2[], W: number, H: number, m = 40): string {
  const x0 = -m, y0 = -m, x1 = W + m, y1 = H + m;
  let d = "", last: [number, number] | null = null; // the end of the last emitted segment
  const f = (v: number) => v.toFixed(1);
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1];
    if (!a || !b) continue;
    // Liang-Barsky
    const dx = b[0] - a[0], dy = b[1] - a[1];
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]] as [number, number][]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { last = null; continue; }
    const sx = a[0] + t0 * dx, sy = a[1] + t0 * dy, ex = a[0] + t1 * dx, ey = a[1] + t1 * dy;
    if (!last || Math.abs(last[0] - sx) > 0.05 || Math.abs(last[1] - sy) > 0.05) d += "M" + f(sx) + " " + f(sy);
    d += "L" + f(ex) + " " + f(ey);
    last = t1 < 1 ? null : [ex, ey];
  }
  return d;
}
