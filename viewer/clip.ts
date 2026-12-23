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

/** The part of an ellipse's outline that is in the window (plus the margin), as an SVG path of straight pieces no more
 *  than `flat` px off the curve. Centre, radii, and its turn in degrees. An outline far larger than the window is
 *  handed over as the few pieces of it that can be seen: a dashed ellipse 150,000 px wide (the galactic bar from
 *  beside Cygnus X-1, its centre a right angle off the view) took Safari's canvas seconds a frame to dash, and the
 *  page stood still for as long as 15 s (owner, 2026-12-22). */
export function clippedEllipse(cx: number, cy: number, rx: number, ry: number, deg: number, W: number, H: number, m = 40, flat = 0.25): string {
  if (!(rx > 0 && ry > 0) || ![cx, cy, rx, ry, deg].every(Number.isFinite)) return "";
  const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), most = Math.max(rx, ry);
  const at = (t: number): [number, number] => { const x = rx * Math.cos(t), y = ry * Math.sin(t); return [cx + x * ca - y * sa, cy + x * sa + y * ca]; };
  const x0 = -m, y0 = -m, x1 = W + m, y1 = H + m, pts: P2[] = [];
  let open = false;
  // an arc strays from its chord by no more than the larger radius times (1 - cos of half its angle)
  const arc = (t0: number, p0: [number, number], t1: number, p1: [number, number], depth: number) => {
    const off = most * (1 - Math.cos((t1 - t0) / 2));
    if (Math.max(p0[0], p1[0]) + off < x0 || Math.min(p0[0], p1[0]) - off > x1 || Math.max(p0[1], p1[1]) + off < y0 || Math.min(p0[1], p1[1]) - off > y1) { open = false; return; }
    if (off > flat && depth < 40) { const tm = (t0 + t1) / 2, pm = at(tm); arc(t0, p0, tm, pm, depth + 1); arc(tm, pm, t1, p1, depth + 1); return; }
    if (!open) pts.push(null, p0);
    pts.push(p1); open = true;
  };
  const n = 16;
  for (let i = 0; i < n; i++) { const t0 = i / n * 2 * Math.PI, t1 = (i + 1) / n * 2 * Math.PI; arc(t0, at(t0), t1, at(t1), 0); }
  return clippedPath(pts, W, H, m);
}
