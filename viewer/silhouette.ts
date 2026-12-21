// The outline of a ball in perspective (1.2, #58). Off the middle of the view a ball's outline is an ellipse, wider
// than the angle it covers, and from close up it is far wider than its radius over its distance. The planet's quad,
// the selection ring, the hole in the overlay and the click all come from here, so they agree with what is drawn.

export type V3 = [number, number, number];
// the camera: its axes in the atlas frame and the window in CSS pixels
export type Lens = { r: V3; u: V3; f: V3; w: number; h: number; focal: number };   // focal: CSS pixels per unit of tan(angle)

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** A direction from the camera in its own axes: right, up, ahead. */
export const toLens = (L: Lens, rel: V3): V3 => [dot(rel, L.r), dot(rel, L.u), dot(rel, L.f)];

/** Does the ball of radius R centred at c (camera axes) cover the pixel x, y? grow widens it by some pixels. */
export function covers(L: Lens, c: V3, R: number, x: number, y: number, grow = 0): boolean {
  const d = Math.hypot(...c); if (d <= R) return true;
  const v: V3 = [(x - L.w / 2) / L.focal, (L.h / 2 - y) / L.focal, 1];
  const cosA = dot(c, v) / d / Math.hypot(...v);
  return Math.acos(Math.max(-1, Math.min(1, cosA))) <= Math.asin(R / d) + grow / L.focal;
}

/** The window's box round the ball, CSS pixels, or null when it is off screen. The whole window from very close. */
export function box(L: Lens, c: V3, R: number, pad = 2): [number, number, number, number] | null {
  const [cx, cy, cz] = c;
  if (cz <= -R) return null;                                       // behind the camera
  if (cz <= R * 1.001) return [0, 0, L.w, L.h];                    // its outline runs past the camera's plane
  const k = cz * cz - R * R;
  const ex = R * Math.sqrt(Math.max(0, cx * cx + k)), ey = R * Math.sqrt(Math.max(0, cy * cy + k));
  const x0 = L.w / 2 + (cx * cz - ex) / k * L.focal - pad, x1 = L.w / 2 + (cx * cz + ex) / k * L.focal + pad;
  const y0 = L.h / 2 - (cy * cz + ey) / k * L.focal - pad, y1 = L.h / 2 - (cy * cz - ey) / k * L.focal + pad;
  if (x1 < 0 || y1 < 0 || x0 > L.w || y0 > L.h) return null;
  return [Math.max(0, x0), Math.max(0, y0), Math.min(L.w, x1), Math.min(L.h, y1)];
}

/** The outline as an ellipse, CSS pixels (ang in degrees), or null when it runs past the camera's plane. */
export function ellipse(L: Lens, c: V3, R: number): { x: number; y: number; rx: number; ry: number; ang: number } | null {
  const d = Math.hypot(...c); if (d <= R) return null;
  const s = R / d, ca2 = 1 - s * s, off = Math.hypot(c[0], c[1]), st = off / d, ct = c[2] / d;
  const k = ct * ct - s * s;
  if (ct <= 0 || k < 1e-4) return null;
  const mid = st * ct / k, rx = s * Math.sqrt(ca2) / k, ry = s / Math.sqrt(k);   // in units of tan(angle), out from the middle
  const ux = off > 0 ? c[0] / off : 1, uy = off > 0 ? c[1] / off : 0;
  return { x: L.w / 2 + ux * mid * L.focal, y: L.h / 2 - uy * mid * L.focal, rx: rx * L.focal, ry: ry * L.focal,
    ang: Math.atan2(-uy, ux) * 180 / Math.PI };
}

/** A closed ring of directions or points (camera axes) as a polygon on screen, cut where it passes the camera's plane. */
export function polygon(L: Lens, ring: V3[]): [number, number][] {
  const out: [number, number][] = [], n = ring.length;
  const eps = 0.01 * Math.max(...ring.map((p) => Math.hypot(...p)));
  const put = (p: V3) => out.push([L.w / 2 + p[0] / p[2] * L.focal, L.h / 2 - p[1] / p[2] * L.focal]);
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], ina = a[2] > eps, inb = b[2] > eps;
    if (ina) put(a);
    if (ina !== inb) { const t = (eps - a[2]) / (b[2] - a[2]); put([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), eps]); }
  }
  return out;
}
/** The ball's outline as such a ring, drawn in by some pixels. */
export function outline(L: Lens, c: V3, R: number, shrink = 0, n = 180): V3[] {
  const d = Math.hypot(...c), a = Math.max(0, Math.asin(Math.min(1, R / d)) - shrink / L.focal), w = c.map((v) => v / d) as V3;
  const t: V3 = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let p: V3 = [w[1] * t[2] - w[2] * t[1], w[2] * t[0] - w[0] * t[2], w[0] * t[1] - w[1] * t[0]];
  const l = Math.hypot(...p); p = p.map((v) => v / l) as V3;
  const q: V3 = [w[1] * p[2] - w[2] * p[1], w[2] * p[0] - w[0] * p[2], w[0] * p[1] - w[1] * p[0]];
  return Array.from({ length: n }, (_, i) => { const g = i / n * 2 * Math.PI, sa = Math.sin(a);
    return w.map((v, j) => v * Math.cos(a) + (p[j] * Math.cos(g) + q[j] * Math.sin(g)) * sa) as V3; });
}
