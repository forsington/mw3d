// Issue #43: the overlay (markers, structures, labels) drawn on a 2D canvas instead of an SVG. The SVG was rebuilt as
// a string every other frame and the browser then parsed, styled, laid out and painted thousands of elements; in
// Safari and Firefox that cost a third of the frame rate. Callers push draw ops in paint order; draw() paints them.
// Paths keep their SVG path data (clip.ts builds it), which Path2D reads directly.
import { clippedEllipse } from "./clip";

export type Stop = [offset: number, colour: string];
// a radial gradient fills the shape's bounding box, as SVG's default (objectBoundingBox) does
export type Radial = { radial: Stop[]; cx?: number; cy?: number; r?: number };
// a linear gradient in screen pixels (SVG's userSpaceOnUse)
export type Linear = { linear: Stop[]; x1: number; y1: number; x2: number; y2: number };
export type Fill = string | Radial | Linear;

type Paint = {
  stroke?: string | Linear;
  fill?: Fill;
  width?: number;          // stroke width, px (SVG's default 1)
  dash?: number[];
  cap?: CanvasLineCap;
  alpha?: number;          // the element's opacity
  blur?: number;           // a Gaussian blur, px (SVG's feGaussianBlur stdDeviation)
  front?: boolean | number;   // in front of the planets: painted over their discs, all of them or those farther than this
};
export type Op =
  | ({ t: "path"; d: string } & Paint)
  | ({ t: "circle"; x: number; y: number; r: number } & Paint)
  | ({ t: "ellipse"; x: number; y: number; rx: number; ry: number; ang: number } & Paint)   // ang in degrees
  | ({ t: "line"; x1: number; y1: number; x2: number; y2: number } & Paint)
  | ({ t: "rect"; x: number; y: number; w: number; h: number } & Paint)
  | { t: "text"; x: number; y: number; text: string; size: number; anchor: "start" | "middle"; italic?: boolean; caps?: boolean;
      fill: string; halo: string; front?: boolean };

// the labels' face, as the SVG overlay had it
export const OVERLAY_FONT = `-apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif`;
// constellation names and other capitals are spaced out by this share of the size
export const CAPS_SPACING = 0.12;

export function createOverlay(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d")!;
  const hasSpacing = typeof (g as any).letterSpacing === "string";
  const hasFilter = typeof (g as any).filter === "string";
  let dpr = 1, wide = 1, tall = 1;   // the canvas in CSS pixels

  function size() {
    dpr = Math.min(devicePixelRatio || 1, 3);
    wide = canvas.clientWidth; tall = canvas.clientHeight;
    const w = Math.round(wide * dpr), h = Math.round(tall * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  function stops(gr: CanvasGradient, s: Stop[]) { for (const [o, c] of s) gr.addColorStop(o, c); return gr; }
  function linear(l: Linear) { return stops(g.createLinearGradient(l.x1, l.y1, l.x2, l.y2), l.linear); }
  const isRadial = (f: Fill | undefined): f is Radial => typeof f === "object" && "radial" in f;

  // a radial gradient in the unit box [0,1]² of the shape's bounding box, then mapped onto the box
  function fillRadial(f: Radial, unitShape: () => void) {
    const gr = stops(g.createRadialGradient(f.cx ?? 0.5, f.cy ?? 0.5, 0, f.cx ?? 0.5, f.cy ?? 0.5, f.r ?? 0.5), f.radial);
    g.fillStyle = gr;
    g.beginPath(); unitShape(); g.fill();
  }

  function paint(op: Exclude<Op, { t: "text" }>) {
    g.save();
    if (op.alpha !== undefined) g.globalAlpha = Math.max(0, Math.min(1, op.alpha));
    if (op.blur && hasFilter) g.filter = `blur(${op.blur}px)`;
    // fill
    if (op.fill) {
      if (isRadial(op.fill)) {
        const f = op.fill;
        g.save();
        if (op.t === "circle") { g.translate(op.x - op.r, op.y - op.r); g.scale(2 * op.r, 2 * op.r); fillRadial(f, () => g.arc(0.5, 0.5, 0.5, 0, 2 * Math.PI)); }
        else if (op.t === "ellipse") {
          g.translate(op.x, op.y); g.rotate(op.ang * Math.PI / 180); g.translate(-op.rx, -op.ry); g.scale(2 * op.rx, 2 * op.ry);
          fillRadial(f, () => g.arc(0.5, 0.5, 0.5, 0, 2 * Math.PI));
        } else if (op.t === "rect") { g.translate(op.x, op.y); g.scale(op.w, op.h); fillRadial(f, () => g.rect(0, 0, 1, 1)); }
        g.restore();
      } else {
        g.fillStyle = typeof op.fill === "string" ? op.fill : linear(op.fill);
        if (op.t === "path") g.fill(new Path2D(op.d));
        else { g.beginPath(); shape(op); g.fill(); }
      }
    }
    // stroke
    if (op.stroke) {
      g.strokeStyle = typeof op.stroke === "string" ? op.stroke : linear(op.stroke);
      g.lineWidth = op.width ?? 1;
      g.lineCap = op.cap ?? "butt";
      g.setLineDash(op.dash ?? []);
      // an outline larger than the window: only the part of it in view (clip.ts)
      const round = op.t === "circle" ? [op.x, op.y, op.r, op.r, 0] : op.t === "ellipse" ? [op.x, op.y, op.rx, op.ry, op.ang] : null;
      if (op.t === "path") g.stroke(new Path2D(op.d));
      else if (round && !(Math.max(round[2], round[3]) <= Math.max(wide, tall))) { const d = clippedEllipse(round[0], round[1], round[2], round[3], round[4], wide, tall); if (d) g.stroke(new Path2D(d)); }
      else { g.beginPath(); shape(op); g.stroke(); }
    }
    g.restore();
  }
  function shape(op: Exclude<Op, { t: "text" } | { t: "path" }>) {
    if (op.t === "circle") g.arc(op.x, op.y, op.r, 0, 2 * Math.PI);
    else if (op.t === "ellipse") g.ellipse(op.x, op.y, op.rx, op.ry, op.ang * Math.PI / 180, 0, 2 * Math.PI);
    else if (op.t === "line") { g.moveTo(op.x1, op.y1); g.lineTo(op.x2, op.y2); }
    else g.rect(op.x, op.y, op.w, op.h);
  }

  // a name: a dark halo under the letters (SVG's paint-order: stroke, 2.5 px, round joins), then the letters
  function text(op: Extract<Op, { t: "text" }>) {
    g.font = `${op.italic ? "italic " : ""}${op.size}px ${OVERLAY_FONT}`;
    g.lineWidth = 2.5; g.lineJoin = "round"; g.strokeStyle = op.halo; g.fillStyle = op.fill;
    const ls = op.caps ? CAPS_SPACING * op.size : 0;
    if (!ls || hasSpacing) {
      if (hasSpacing) (g as any).letterSpacing = `${ls}px`;
      g.textAlign = op.anchor === "middle" ? "center" : "left";
      g.strokeText(op.text, op.x, op.y); g.fillText(op.text, op.x, op.y);
      return;
    }
    // no letterSpacing (older Safari): one letter at a time
    g.textAlign = "left";
    const ws = [...op.text].map((ch) => g.measureText(ch).width);
    let x = op.anchor === "middle" ? op.x - (ws.reduce((a, b) => a + b, 0) + ls * ws.length) / 2 : op.x;
    [...op.text].forEach((ch, i) => { g.strokeText(ch, x, op.y); g.fillText(ch, x, op.y); x += ws[i] + ls; });
  }

  // paint nothing inside this polygon from here on
  function cut(poly: [number, number][]) {
    if (poly.length < 3) return;
    g.beginPath(); g.rect(-1e5, -1e5, 2e5, 2e5);
    poly.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath();
    g.clip("evenodd");
  }

  return {
    // paint the ops in order over a cleared canvas; nothing is painted inside a hole (a planet's disc, #58)
    draw(ops: Op[], holes: { poly: [number, number][]; d: number }[] = []) {
      size();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (holes.length) {
        g.save();
        // one clip after another, so holes that overlap (Saturn and its rings, the Moon before the Earth) add up
        for (const h of holes) cut(h.poly);
      }
      const one = (op: Op) => { if (op.t === "text") text(op); else paint(op); };
      for (const op of ops) if (!holes.length || !op.front) one(op);
      if (holes.length) { g.restore(); for (const op of ops) if (op.front) {
        const nearer = typeof op.front === "number" ? holes.filter((h) => h.d < (op.front as number)) : [];
        g.save(); for (const h of nearer) cut(h.poly); one(op); g.restore();
      } }
      if (hasSpacing) (g as any).letterSpacing = "0px";
    },
  };
}
