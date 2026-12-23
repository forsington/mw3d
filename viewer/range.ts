// A star's distance range, drawn (1.4, #99): the span its distance lies in with about two chances in three, as well
// as that is known (GLOSSARY.md, Distance range). One meaning, two routes:
//   measured   1000 ÷ (parallax ± its allowed error), the range the atlas vouches for: the recipe's route from parallax
//              to distance, with the stated error widened as pipeline/recipe.py's allowed_error widens it
//   estimated  the catalogue's own bounds, its 16th and 84th percentiles (pipeline/build_sample.py writes them into
//              distance_near_pc and distance_far_pc)
// The card and the star sheet draw it the same way: a line from the Sun, at the left end, to twice the distance, at
// the right end. The distance is always in the middle, so the band's width is how sure the distance is. A farther
// bound past the right end, or none at all (the parallax minus its error is not positive), runs the band off the
// end, fading out; the number at the end is that bound, or "no far limit". The range from the stated error alone is in
// the sheet's raw data.

type Rec = Record<string, any>;
export type Range = { near: number; d: number; far: number; estimated: boolean };

const PC_IN_LY = 3.2615637771674333;

/** The range from a star's record. null when the record has none to draw. An open far end comes as null (JSON has no
 *  Infinity) and is Infinity here. */
export function rangeOf(r: Rec): Range | null {
  const d = r.distance_pc, estimated = r.placement === "estimated";
  let near: number, far: number;
  if (estimated) {
    near = r.distance_near_pc;
    far = r.distance_far_pc === null || r.distance_far_pc === undefined ? Infinity : Number(r.distance_far_pc);
  } else {
    const plx = r.parallax_used, allowed = r.parallax_allowed_error ?? r.allowed_relative_error * plx;
    near = 1000 / (plx + allowed); far = allowed < plx ? 1000 / (plx - allowed) : Infinity;
  }
  if (!(d > 0) || !(near > 0) || !(far >= d)) return null;
  return { near, d, far, estimated };
}

export type Kind = "Measured" | "Estimated" | "Uncertain";
/** #99 far stars: what a star's distance rests on, for its card. Estimated: a catalogue's estimate. Measured: its own
 *  parallax passes the atlas's bar (measured_placement); a record that does not say so is measured only by its tree
 *  (fallback, the tree's name). Uncertain: placed by a parallax that misses the bar (a naked-eye star whose range has
 *  a far end, or, in Light, any star past the slider's default). Never Measured with no far limit. */
export function kindOf(r: Rec, g: Range | null, fallback: Kind = "Measured"): Kind {
  if (g?.estimated || r.placement === "estimated") return "Estimated";
  if (r.placement === "uncertain" || r.measured_placement === false) return "Uncertain";
  if (g && !Number.isFinite(g.far)) return "Uncertain";
  return r.measured_placement === true || r.placement === "measured" ? "Measured" : fallback;
}

/** Light-years for a bound: with enough digits that the two ends of a tight range differ. */
function boundLy(pc: number, g: Range, lyOf: (pc: number) => string) {
  const rel = (g.far - g.near) / (2 * g.d);
  if (!Number.isFinite(pc) || rel >= 0.002) return lyOf(pc);
  return (pc * PC_IN_LY).toLocaleString("en", { maximumSignificantDigits: Math.min(10, Math.ceil(-Math.log10(rel)) + 3) });
}

let gid = 0;
/** The range as an SVG, W wide. lyOf: light-years in words, "no far limit" for Infinity. */
export function rangeSvg(g: Range, lyOf: (pc: number) => string, W = 200, cls = "range"): string {
  const hi = 2 * g.d, X = (pc: number) => 4 + Math.min(1, Math.max(0, pc / hi)) * (W - 8);
  const runs = !(g.far <= hi), x0 = X(g.near), x1 = runs ? W - 4 : X(g.far), xd = X(g.d);
  const nearText = boundLy(g.near, g, lyOf), farText = runs && !Number.isFinite(g.far) ? lyOf(g.far) : `${boundLy(g.far, g, lyOf)} ly`;
  // the numbers sit just outside the band's ends, so a narrow band keeps them apart; kept inside the line's ends
  const wide = (s: string) => s.length * 6 + 2;
  const nx = Math.max(4 + wide(nearText), x0 - 4), fx = runs ? W - 4 : Math.min(W - 4 - wide(farText), x1 + 4);
  const id = `rg${++gid}`;
  const fill = runs ? `url(#${id})` : "rgba(255,255,255,0.3)";
  const fade = runs ? `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x0.toFixed(1)}" x2="${(W - 4).toFixed(1)}">
      <stop offset="0" stop-color="#fff" stop-opacity="0.3"/><stop offset="${Math.max(0, 1 - 40 / Math.max(1, W - 4 - x0)).toFixed(3)}" stop-color="#fff" stop-opacity="0.3"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>` : "";
  return `<svg class="${cls}" viewBox="0 0 ${W} 30" width="${W}" height="30">${fade}
    <rect x="4" y="8" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.18)"/>
    <rect x="${x0.toFixed(1)}" y="4" width="${Math.max(2, x1 - x0).toFixed(1)}" height="10" rx="3" fill="${fill}"/>
    <rect x="${(xd - 1).toFixed(1)}" y="2" width="2" height="14" fill="#fff"/>
    <text x="${nx.toFixed(1)}" y="27" fill="#8c8c8c" font-size="10" text-anchor="end">${nearText}</text>
    <text x="${fx.toFixed(1)}" y="27" fill="#8c8c8c" font-size="10" text-anchor="${runs ? "end" : "start"}">${farText}</text></svg>`;
}
