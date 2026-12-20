// prototype/sheet: three takes on the star sheet and the structure panel. Throwaway.
// ?sheet=A|B|C, the pill at the top or [ and ] switch. Dev only.
import type { InfoData } from "./structures";

type Rec = Record<string, any>;
type Facts = {
  names: Rec[]; gaia: boolean; id: string; title: string; plx: number; allowed: number; rel: number; d: number; near: number; far: number;
  others: string[]; links: [string, string][];
};
export type Ctx = {
  facts: (r: Rec) => Facts;
  published: (r: Rec) => [string, string, string, string][];
  provenance: (r: Rec, f: any) => [string, string][];
  derived: (r: Rec, f: any) => [string, string, string][];
  esc: (s: unknown) => string; num: (v: number, d?: number) => string; sig: (v: number, n?: number) => string;
  lyOf: (pc: number) => string; pctStr: (r: number) => string; swatch: (r: Rec) => string;
  T_of: (ci: number) => number; lumOf: (absV: number) => number; lumStr: (L: number) => string; radiusPc: (r: Rec) => number;
  R0: number; ZSUN: number;
  rerender: () => void;
};
export type SheetProto = { key: () => string; sheet: (r: Rec) => string; wire: (el: HTMLElement, r: Rec) => void };

const TAKES = [
  { key: "A", name: "One column" },
  { key: "B", name: "Summary first" },
  { key: "C", name: "Tabs, next to the Sun" },
];

const FLY = `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.6" fill="currentColor"/><path d="M8 0v3M8 13v3M0 8h3M13 8h3"/></svg>`;
const CERT = ["#8cbfff", "#fff0c0", "#ffb040", "#ff4020"];

export function initSheetPrototype(ctx: Ctx, hook: { render?: (d: InfoData) => string; rerender?: () => void }): SheetProto {
  const { esc, num, sig, lyOf, swatch, T_of, lumOf, lumStr } = ctx;
  const pctStr = (r: number) => r < 0.01 ? `${sig(r * 100, 1)}%` : ctx.pctStr(r);
  // light-years with enough digits to tell the ends of a tight range apart
  const lyFine = (pc: number, rel: number) => rel >= 0.002 ? lyOf(pc) : (pc * 3.2615637771674333).toLocaleString("en", { maximumSignificantDigits: Math.min(10, Math.ceil(-Math.log10(rel)) + 3) });
  const params = new URLSearchParams(location.search);
  let key = TAKES.some((t) => t.key === params.get("sheet")) ? params.get("sheet")! : "A";
  let tab = "overview";                 // C
  let tall = false;                     // C on a phone: the sheet pulled up
  const openFolds = new Set<string>();  // B
  const tip = (t: string) => t ? ` data-tip="${esc(t)}"` : "";
  const sunCol = swatch({ colour_index: 0.82 });
  let gid = 0;

  // ---------- one chart kit: every strip is W wide, the track on y 12, its labels on y 32 ----------
  const W = 340;
  type Strip = {
    lo: number; hi: number; log?: boolean; value: number; dot?: string;
    band?: [number, number]; band2?: [number, number]; grad?: string[]; shade?: [number, number];
    refs?: { v: number; label: string; colour?: string }[]; ends: [string, string]; mid?: string; tipText?: string;
  };
  function strip(s: Strip) {
    const f = (v: number) => s.log ? Math.log10(v) : v;
    const X = (v: number) => 4 + (Math.min(f(s.hi), Math.max(f(s.lo), f(v))) - f(s.lo)) / (f(s.hi) - f(s.lo)) * (W - 8);
    const id = `g${++gid}`;
    const grad = s.grad ? `<defs><linearGradient id="${id}">${s.grad.map((c, i) => `<stop offset="${(i / (s.grad!.length - 1)) * 100}%" stop-color="${c}"/>`).join("")}</linearGradient></defs>` : "";
    const track = s.grad ? `<rect x="4" y="10" width="${W - 8}" height="4" rx="2" fill="url(#${id})"/>` : `<rect x="4" y="11" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.18)"/>`;
    const shade = s.shade ? `<rect x="${X(s.shade[0])}" y="11" width="${X(s.shade[1]) - X(s.shade[0])}" height="2" fill="rgba(255,255,255,0.5)"/>` : "";
    const band = s.band ? `<rect x="${X(s.band[0])}" y="6" width="${Math.max(2, X(s.band[1]) - X(s.band[0]))}" height="12" rx="3" fill="rgba(255,255,255,0.16)"/>` : "";
    const band2 = s.band2 ? `<rect x="${X(s.band2[0])}" y="9" width="${Math.max(2, X(s.band2[1]) - X(s.band2[0]))}" height="6" rx="2" fill="rgba(255,255,255,0.4)"/>` : "";
    const refs = (s.refs ?? []).map((r) => `<line x1="${X(r.v)}" y1="4" x2="${X(r.v)}" y2="20" stroke="${r.colour ?? "#8c8c8c"}" stroke-width="1"/>
      <text x="${X(r.v) + 3}" y="4" fill="#8c8c8c" font-size="9.5">${r.label}</text>`).join("");
    const mark = s.dot ? `<circle cx="${X(s.value)}" cy="12" r="4.5" fill="${s.dot}" stroke="#fff" stroke-width="1"/>`
      : `<rect x="${X(s.value) - 1}" y="3" width="2" height="18" fill="#fff"/>`;
    return `<svg class="viz" viewBox="0 -8 ${W} 44"${tip(s.tipText ?? "")}>${grad}${track}${shade}${band}${band2}${refs}${mark}
      <text x="4" y="33" fill="#8c8c8c" font-size="10">${s.ends[0]}</text>
      ${s.mid ? `<text x="${W / 2}" y="33" fill="#8c8c8c" font-size="10" text-anchor="middle">${s.mid}</text>` : ""}
      <text x="${W - 4}" y="33" fill="#8c8c8c" font-size="10" text-anchor="end">${s.ends[1]}</text></svg>`;
  }

  // what every take reads off a record
  function read(r: Rec) {
    const f = ctx.facts(r);
    const how: Record<string, string> = {};
    for (const [l, , h] of ctx.derived(r, f)) how[l] = h.replace(/<[^>]+>/g, "");
    const L = lumOf(r.abs_mag_v), T = r.temperature_k ?? T_of(r.colour_index ?? 0.82);
    const R = ctx.radiusPc(r) / ctx.radiusPc({ sun: true });
    const eye = r.v_mag < 6.5 ? "seen by eye" : r.v_mag < 9 ? "binoculars" : "telescope";
    const l = Math.atan2(r.y, r.x), b = Math.atan2(r.z, Math.hypot(r.x, r.y));
    const fromCentre = Math.hypot(r.x - ctx.R0, r.y, r.z);
    return { f, how, L, T, R, eye, l, b, fromCentre, col: swatch(r) };
  }
  type Read = ReturnType<typeof read>;

  const distStrip = (r: Rec, k: Read) => {
    const { f } = k;
    const far = Number.isFinite(f.far) ? f.far : f.d * 4;
    const lo = f.near - (far - f.near) * 0.04, hi = far + (far - f.near) * 0.04;
    return strip({ lo, hi, value: f.d, band: [f.near, far], band2: r.distance_near_pc ? [r.distance_near_pc, r.distance_far_pc ?? hi] : undefined,
      ends: [lyFine(f.near, f.rel), Number.isFinite(f.far) ? `${lyFine(f.far, f.rel)} ly` : "no far limit"], mid: `${lyFine(f.d, f.rel)} ly`,
      tipText: `${k.how["Distance range the atlas vouches for"] ?? ""} ${k.how["Range from the stated error alone"] ? "The darker band: " + k.how["Range from the stated error alone"] : ""}` });
  };
  const certStrip = (k: Read) => strip({ lo: 0.001, hi: 3.16, log: true, value: k.f.rel, grad: CERT, refs: [{ v: 0.1, label: "10%, the default" }],
    ends: ["0.1%", "300%"], tipText: k.how["How sure"] });
  const tempStrip = (r: Rec, k: Read) => {
    const stops: string[] = []; for (let i = 0; i <= 16; i++) stops.push(swatch({ colour_index: -0.6 + (i / 16) * 5.6 }));
    // hot on the left: plotted on the colour index
    return strip({ lo: -0.6, hi: 5, value: r.colour_index ?? 0.82, grad: stops, dot: k.col, refs: [{ v: 0.82, label: "Sun", colour: sunCol }],
      ends: [`${Math.round(T_of(-0.6) / 1000)},000 K`, `${(Math.round(T_of(5) / 100) * 100).toLocaleString("en")} K`], tipText: k.how["Temperature"] });
  };
  const seenStrip = (r: Rec, k: Read) => strip({ lo: -2, hi: 14, value: r.v_mag, shade: [-2, 6.5], dot: k.col, refs: [{ v: 6.5, label: "eye limit" }],
    ends: ["V −2, brighter", "V 14, fainter"], tipText: k.how["Brightness seen from the Sun"] });
  const lumStrip = (r: Rec, k: Read) => strip({ lo: 1e-4, hi: 1e6, log: true, value: k.L, dot: k.col, refs: [{ v: 1, label: "Sun", colour: sunCol }],
    ends: ["1/10,000", "1,000,000 × Sun"], tipText: `${k.how["Brightness at 10 pc"] ?? ""} Compared with the Sun's 4.83.` });

  function plxChart(r: Rec, k: Read) {
    const { f } = k;
    const pub = r.parallax ?? r.hip_plx ?? f.plx, perr = r.parallax_error ?? r.hip_e_plx ?? 0;
    const lo = Math.min(pub - perr, f.plx - f.allowed), hi = Math.max(pub + perr, f.plx + f.allowed);
    const pad = (hi - lo) * 0.12 || 0.1;
    const X = (v: number) => 4 + (v - (lo - pad)) / (hi - lo + 2 * pad) * (W - 8);
    return `<svg class="viz" viewBox="0 -8 ${W} 54">
      <rect x="4" y="5" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.12)"/><rect x="4" y="19" width="${W - 8}" height="2" rx="1" fill="rgba(255,255,255,0.12)"/>
      <g${tip(`Published parallax ${num(pub, 4)} ± ${num(perr, 4)} mas, one standard deviation.`)}><rect x="${X(pub - perr)}" y="4" width="${X(pub + perr) - X(pub - perr)}" height="4" rx="2" fill="#8c8c8c"/>
      <circle cx="${X(pub)}" cy="6" r="3.5" fill="#8c8c8c"/><text x="4" y="-1" fill="#8c8c8c" font-size="9.5">published</text></g>
      <g${tip(`${k.how["Corrected parallax"] ?? k.how["Parallax used"] ?? ""} ${k.how["Allowed parallax error"] ?? ""}`)}><rect x="${X(f.plx - f.allowed)}" y="15" width="${X(f.plx + f.allowed) - X(f.plx - f.allowed)}" height="10" rx="3" fill="rgba(255,255,255,0.22)"/>
      <rect x="${X(f.plx) - 1}" y="12" width="2" height="16" fill="#fff"/><text x="4" y="32" fill="#8c8c8c" font-size="9.5"></text></g>
      <text x="4" y="43" fill="#8c8c8c" font-size="10">${num(lo, 3)}</text>
      <text x="${W / 2}" y="43" fill="#8c8c8c" font-size="10" text-anchor="middle">used, with the allowed error</text>
      <text x="${W - 4}" y="43" fill="#8c8c8c" font-size="10" text-anchor="end">${num(hi, 3)} mas</text></svg>`;
  }
  function skyChart(r: Rec, k: Read, w = W) {
    const rx = w / 2 - 6, ry = rx / 2, cx = w / 2, cy = ry + 2, H = 2 * ry + 6;
    const lam = ((k.l + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    const ham = (lm: number, bb: number) => { const d = Math.sqrt(1 + Math.cos(bb) * Math.cos(lm / 2)); return [-Math.cos(bb) * Math.sin(lm / 2) / d, Math.sin(bb) / d]; };
    const [hx, hy] = ham(lam, k.b);
    const grid = [-Math.PI / 2, Math.PI / 2].map((m) => {
      const pts: string[] = []; for (let i = 0; i <= 24; i++) { const bb = -Math.PI / 2 + (i / 24) * Math.PI; const [a, c] = ham(m, bb); pts.push(`${cx + a * rx},${cy - c * ry}`); }
      return `<polyline points="${pts.join(" ")}" fill="none" stroke="rgba(255,255,255,0.1)"/>`;
    }).join("");
    return `<svg class="viz" viewBox="0 0 ${w} ${H + 14}"${tip(`In the sky, in galactic coordinates: longitude ${num((k.l * 180 / Math.PI + 360) % 360, 1)}°, latitude ${num(k.b * 180 / Math.PI, 1)}°. The line is the Milky Way's plane; the galaxy's centre is in the middle.`)}>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.2)"/>${grid}
      <line x1="${cx - rx}" y1="${cy}" x2="${cx + rx}" y2="${cy}" stroke="rgba(255,255,255,0.3)" stroke-dasharray="2 3"/>
      <circle cx="${cx}" cy="${cy}" r="1.8" fill="#8c8c8c"/>
      <circle cx="${cx + hx * rx}" cy="${cy - hy * ry}" r="4.5" fill="${k.col}" stroke="#fff" stroke-width="1"/>
      <text x="4" y="${H + 12}" fill="#8c8c8c" font-size="10">the Milky Way's plane</text>
      <text x="${cx}" y="${H + 12}" fill="#8c8c8c" font-size="10" text-anchor="middle">centre</text>
      <text x="${w - 4}" y="${H + 12}" fill="#8c8c8c" font-size="10" text-anchor="end">l ${num((k.l * 180 / Math.PI + 360) % 360, 0)}°, b ${num(k.b * 180 / Math.PI, 0)}°</text></svg>`;
  }
  function galaxyChart(r: Rec, k: Read, w = W) {
    const H = w / 2, d = Math.hypot(r.x, r.y), local = d < 1500;
    const ext = local ? Math.max(50, d * 1.6) : 16000;      // half the height, pc
    const cx0 = local ? 0 : ctx.R0, s = (H / 2 - 4) / ext;
    const P = (x: number, y: number) => [w / 2 - y * s, H / 2 + 2 - (x - cx0) * s];  // toward the centre is up
    const [ux, uy] = P(0, 0), [gx, gy] = P(ctx.R0, 0), [sx, sy] = P(r.x, r.y);
    return `<svg class="viz" viewBox="0 0 ${w} ${H + 14}"${tip(local
      ? `Seen from above the galaxy, the Sun in the middle and the galaxy's centre straight up.`
      : `Seen from above the galaxy, its centre in the middle. The star is ${lyOf(k.fromCentre)} light-years from the centre.`)}>
      <rect x="0.5" y="2.5" width="${w - 1}" height="${H - 1}" rx="8" fill="rgba(255,255,255,0.025)" stroke="rgba(255,255,255,0.12)"/>
      ${local ? `<line x1="${ux}" y1="${uy}" x2="${ux}" y2="8" stroke="rgba(255,255,255,0.3)" stroke-dasharray="2 3"/><text x="${ux + 5}" y="14" fill="#8c8c8c" font-size="9.5">to the centre</text>`
              : `<circle cx="${gx}" cy="${gy}" r="${15000 * s}" fill="none" stroke="rgba(255,255,255,0.14)"/><circle cx="${gx}" cy="${gy}" r="2" fill="#8c8c8c"/>`}
      <circle cx="${ux}" cy="${uy}" r="3" fill="none" stroke="${sunCol}" stroke-width="1.2"/>
      <circle cx="${sx}" cy="${sy}" r="4.5" fill="${k.col}" stroke="#fff" stroke-width="1"/>
      <text x="4" y="${H + 12}" fill="#8c8c8c" font-size="10">${local ? "the Sun in the middle" : "the centre in the middle"}</text>
      <text x="${w - 4}" y="${H + 12}" fill="#8c8c8c" font-size="10" text-anchor="end">${lyOf(ext * 2)} ly top to bottom</text></svg>`;
  }

  const head = (r: Rec, k: Read) => `<div class="sp-head"><span class="dot" style="background:${k.col}"></span><div><h2>${esc(k.f.title)}</h2>
    ${k.f.others.length ? `<div class="sp-sub">${k.f.others.map(esc).join(", ")}</div>` : ""}</div></div>`;
  const pubTable = (r: Rec) => `<table class="sp-pub">${ctx.published(r).map(([l, v, e, u]) => `<tr><td>${l}</td><td class="n">${v}</td><td class="n e">${e ? "± " + e : ""}</td><td class="u">${u}</td></tr>`).join("")}</table>`;
  const srcTable = (r: Rec, k: Read) => `<table class="sp-src">${ctx.provenance(r, k.f).map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table>`;
  const links = (k: Read) => `<div class="sp-links">${k.f.links.map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(t)} ↗</a>`).join("")}</div>`;
  const derivedRows = (r: Rec, k: Read) => `<div class="sp-rows">${ctx.derived(r, k.f).map(([l, v, h]) => `<div class="sp-row"${tip(h.replace(/<[^>]+>/g, ""))}><span>${l}</span><b>${v}</b></div>`).join("")}</div>`;
  const tempWord = (T: number) => T < 3700 ? "red" : T < 5200 ? "orange" : T < 6000 ? "yellow" : T < 7500 ? "yellow-white" : T < 10000 ? "white" : "blue-white";
  const Kfmt = (T: number) => `${Math.round(T).toLocaleString("en")} K`;
  const xSun = (v: number) => v >= 100 ? `${sig(v, 2)}` : v >= 1 ? v.toFixed(1) : v >= 0.01 ? sig(v, 2) : sig(v, 1);

  // ---------- A: one column; label left, value in one right-hand column, the chart under it at full width ----------
  function sheetA(r: Rec) {
    const k = read(r), { f } = k;
    const row = (label: string, value: string, chart: string, t = "") => `<section class="sp-a"><div class="sp-row"${tip(t)}><span>${label}</span><b>${value}</b></div>${chart}</section>`;
    return `<button class="x" title="Close (Esc)">×</button>${head(r, k)}
      ${row("Distance", `${lyOf(f.d)} ly <i>${sig(f.d, 4)} pc</i>`, distStrip(r, k), k.how["Distance"])}
      ${row("How sure", `within ${pctStr(f.rel)}`, certStrip(k))}
      ${row("Temperature", Kfmt(k.T), tempStrip(r, k))}
      ${row("Brightness seen from here", `V ${num(r.v_mag, 2)} <i>${k.eye}</i>`, seenStrip(r, k))}
      ${row("Light it gives out", lumStr(k.L), lumStrip(r, k), k.how["Brightness at 10 pc"])}
      ${row("Parallax", `${num(f.plx, 3)} mas <i>± ${num(f.allowed, 3)}</i>`, plxChart(r, k))}
      ${row("In the sky", `l ${num((k.l * 180 / Math.PI + 360) % 360, 1)}°, b ${num(k.b * 180 / Math.PI, 1)}°`, skyChart(r, k))}
      ${row("In the galaxy", `${lyOf(k.fromCentre)} ly from the centre`, galaxyChart(r, k))}
      <h3>How the atlas got these</h3>${derivedRows(r, k)}
      <h3>Published values</h3>${pubTable(r)}
      <h3>Source</h3>${srcTable(r, k)}${links(k)}`;
  }

  // ---------- B: three big numbers and one sentence; everything else folded under ----------
  function fold(id: string, title: string, value: string, body: string) {
    return `<details class="sp-fold" data-id="${id}"${openFolds.has(id) ? " open" : ""}><summary><span class="car"></span><span>${title}</span><b>${value}</b></summary><div class="sp-fb">${body}</div></details>`;
  }
  function sheetB(r: Rec) {
    const k = read(r), { f } = k;
    const seen = r.v_mag < 6.5 ? "bright enough to see by eye" : r.v_mag < 9 ? "a star for binoculars" : "a star for a telescope";
    return `<button class="x" title="Close (Esc)">×</button>${head(r, k)}
      <div class="sp-big">
        <div${tip(k.how["Distance"] ?? "")}><b>${lyOf(f.d)}</b><span>light-years away</span></div>
        <div${tip(k.how["Temperature"] ?? "")}><b>${Kfmt(k.T)}</b><span>${tempWord(k.T)}, at the surface</span></div>
        <div${tip(k.how["Brightness at 10 pc"] ?? "")}><b>${xSun(k.L)}×</b><span>the Sun's light</span></div>
      </div>
      <div class="sp-cert"${tip(k.how["How sure"] ?? "")}><span class="track"><span class="mark" style="left:${(Math.max(0, Math.min(1, (Math.log10(f.rel) + 3) / 3.5)) * 100).toFixed(1)}%"></span></span>sure within ${pctStr(f.rel)}</div>
      <p class="sp-lead">${esc(f.title)} is ${lyOf(f.d)} light-years away, give or take ${pctStr(f.rel)}. From here it is ${seen}, at V ${num(r.v_mag, 2)}.</p>
      ${fold("where", "Where it is", `${lyFine(f.near, f.rel)} to ${Number.isFinite(f.far) ? lyFine(f.far, f.rel) : "no far limit"} ly`, `${distStrip(r, k)}<h4>In the sky</h4>${skyChart(r, k)}<h4>In the galaxy</h4>${galaxyChart(r, k)}`)}
      ${fold("light", "Colour and brightness", `V ${num(r.v_mag, 2)}`, `<h4>Temperature</h4>${tempStrip(r, k)}<h4>Seen from here</h4>${seenStrip(r, k)}<h4>Light it gives out, ${lumStr(k.L)}</h4>${lumStrip(r, k)}`)}
      ${fold("plx", "Parallax", `${num(f.plx, 3)} mas`, `${plxChart(r, k)}${derivedRows(r, k)}`)}
      ${fold("pub", "Published values", `${ctx.published(r).length}`, pubTable(r))}
      ${fold("src", "Source", esc(r.catalogue), srcTable(r, k))}
      ${links(k)}`;
  }

  // ---------- C: a card with tabs; the first tab sets the star beside the Sun ----------
  function sunCompare(r: Rec, k: Read) {
    // the two discs to scale, the bigger one 120 across
    const big = Math.max(1, k.R), D = 120;
    const ds = Math.max(1.5, D * (k.R / big)), dsun = Math.max(1.5, D * (1 / big));
    const discs = `<svg class="viz" viewBox="0 0 ${W} ${D + 26}"${tip(`Sizes as the atlas draws them, from the light the star gives out and its temperature: ${xSun(k.R)} times the Sun's radius.`)}>
      <circle cx="${W * 0.3}" cy="${D / 2 + 2}" r="${dsun / 2}" fill="${sunCol}"/>
      <circle cx="${W * 0.7}" cy="${D / 2 + 2}" r="${ds / 2}" fill="${k.col}"/>
      <text x="${W * 0.3}" y="${D + 20}" fill="#8c8c8c" font-size="11" text-anchor="middle">Sun</text>
      <text x="${W * 0.7}" y="${D + 20}" fill="#d0d0d0" font-size="11" text-anchor="middle">${esc(k.f.title)}</text></svg>`;
    // one shared axis, × Sun, for the three things a star can be next to the Sun
    const lo = -4, hi = 6, X = (v: number) => 92 + (Math.min(hi, Math.max(lo, Math.log10(v))) - lo) / (hi - lo) * (W - 170);
    const rows: [string, number, string][] = [["Size", k.R, `${xSun(k.R)}×`], ["Temperature", k.T / 5772, `${xSun(k.T / 5772)}×`], ["Light", k.L, `${xSun(k.L)}×`]];
    const ticks = [-4, -2, 0, 2, 4, 6].map((e) => `<line x1="${X(10 ** e)}" y1="4" x2="${X(10 ** e)}" y2="${rows.length * 22 + 2}" stroke="rgba(255,255,255,${e === 0 ? 0 : 0.07})"/>
      <text x="${X(10 ** e)}" y="${rows.length * 22 + 16}" fill="#8c8c8c" font-size="9.5" text-anchor="middle">${({ [-4]: "1/10k", [-2]: "1/100", 0: "Sun", 2: "100", 4: "10k", 6: "1M" } as Record<number, string>)[e]}</text>`).join("");
    const axis = `<svg class="viz" viewBox="0 0 ${W} ${rows.length * 22 + 20}">${ticks}
      <line x1="${X(1)}" y1="2" x2="${X(1)}" y2="${rows.length * 22 + 4}" stroke="${sunCol}" stroke-width="1.2"/>
      ${rows.map(([l, v, t], i) => `<g><text x="0" y="${i * 22 + 16}" fill="#d0d0d0" font-size="11">${l}</text>
        <line x1="${X(1)}" y1="${i * 22 + 12}" x2="${X(v)}" y2="${i * 22 + 12}" stroke="rgba(255,255,255,0.45)" stroke-width="2"/>
        <circle cx="${X(v)}" cy="${i * 22 + 12}" r="4.5" fill="${k.col}" stroke="#fff" stroke-width="1"/>
        <text x="${W}" y="${i * 22 + 16}" fill="#fff" font-size="11" text-anchor="end">${t}</text></g>`).join("")}</svg>`;
    return discs + axis;
  }
  function sheetC(r: Rec) {
    const k = read(r), { f } = k;
    const tabs: [string, string][] = [["overview", "Next to the Sun"], ["where", "Where"], ["measured", "Measured"], ["source", "Source"]];
    let body = "";
    if (tab === "overview") body = `${sunCompare(r, k)}
      <div class="sp-rows">
        <div class="sp-row"${tip(k.how["Distance"] ?? "")}><span>Distance</span><b>${lyOf(f.d)} ly</b></div>
        <div class="sp-row"${tip(k.how["How sure"] ?? "")}><span>How sure</span><b><span class="sp-mini"><span class="mark" style="left:${(Math.max(0, Math.min(1, (Math.log10(f.rel) + 3) / 3.5)) * 100).toFixed(1)}%"></span></span>within ${pctStr(f.rel)}</b></div>
        <div class="sp-row"><span>Temperature</span><b>${Kfmt(k.T)}</b></div>
        <div class="sp-row"${tip(k.how["Brightness seen from the Sun"] ?? "")}><span>Seen from here</span><b>V ${num(r.v_mag, 2)}, ${k.eye}</b></div>
        <div class="sp-row"><span>Light it gives out</span><b>${lumStr(k.L)}</b></div>
      </div>`;
    else if (tab === "where") body = `<h4>Distance, ${lyOf(f.d)} light-years</h4>${distStrip(r, k)}<h4>How sure, within ${pctStr(f.rel)}</h4>${certStrip(k)}
      <h4>In the sky</h4>${skyChart(r, k)}<h4>In the galaxy</h4>${galaxyChart(r, k)}`;
    else if (tab === "measured") body = `<h4>Parallax</h4>${plxChart(r, k)}<h4>Temperature</h4>${tempStrip(r, k)}<h4>Seen from here</h4>${seenStrip(r, k)}
      <h4>How the atlas got these</h4>${derivedRows(r, k)}<h4>Published values</h4>${pubTable(r)}`;
    else body = `${srcTable(r, k)}${links(k)}`;
    return `<div class="sp-grab" title="Pull up"></div><button class="x" title="Close (Esc)">×</button>${head(r, k)}
      <div class="sp-tabs">${tabs.map(([id, t]) => `<button data-tab="${id}" class="${tab === id ? "on" : ""}">${t}</button>`).join("")}</div>
      <div class="sp-body">${body}</div>`;
  }

  // ---------- the structure panel, per take ----------
  function infoA(d: InfoData) {
    return `<button class="x" title="Close (Esc)">×</button>
      <div class="sp-head"><span class="dot" style="background:rgb(${d.colour})"></span><div><h2>${esc(d.name)}</h2><div class="sp-sub">${esc(d.kind)}${d.also ? `, ${esc(d.also)}` : ""}</div></div></div>
      ${d.notes.map((n) => `<p>${esc(n)}</p>`).join("")}
      <div class="sp-rows">${d.facts.map(([l, v]) => `<div class="sp-row"><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join("")}</div>
      ${d.how ? `<h3>How it is drawn</h3><p class="dim">${esc(d.how)}</p>` : ""}<h3>Source</h3><p class="dim">${esc(d.source)}</p>
      ${d.canFly ? `<div class="btns"><button class="fly" title="Fly to it (or double-click it)">${FLY}<span>Fly there</span></button></div>` : ""}`;
  }
  function infoB(d: InfoData) {
    const dist = d.facts.find(([l]) => l === "Distance");
    const rest = d.facts.filter((x) => x !== dist);
    return `<button class="x" title="Close (Esc)">×</button>
      <div class="sp-head"><span class="dot" style="background:rgb(${d.colour})"></span><div><h2>${esc(d.name)}</h2><div class="sp-sub">${esc(d.kind)}${d.also ? `, ${esc(d.also)}` : ""}</div></div></div>
      ${dist ? `<div class="sp-big one"><div><b>${esc(dist[1].replace(/ light-years?$/, ""))}</b><span>light-years away</span></div></div>` : ""}
      ${d.notes.map((n) => `<p class="sp-lead">${esc(n)}</p>`).join("")}
      ${rest.length ? `<div class="sp-rows">${rest.map(([l, v]) => `<div class="sp-row"><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join("")}</div>` : ""}
      ${d.how ? fold("s-how", "How it is drawn", "", `<p class="dim">${esc(d.how)}</p>`) : ""}${fold("s-src", "Source", "", `<p class="dim">${esc(d.source)}</p>`)}
      ${d.canFly ? `<div class="btns"><button class="fly" title="Fly to it (or double-click it)">${FLY}<span>Fly there</span></button></div>` : ""}`;
  }
  function infoC(d: InfoData) {
    const t = tab === "source" ? "source" : "about";
    return `<button class="x" title="Close (Esc)">×</button>
      <div class="sp-head"><span class="dot" style="background:rgb(${d.colour})"></span><div><h2>${esc(d.name)}</h2><div class="sp-sub">${esc(d.kind)}${d.also ? `, ${esc(d.also)}` : ""}</div></div>
      ${d.canFly ? `<button class="fly" title="Fly to it (or double-click it)">${FLY}</button>` : ""}</div>
      <div class="sp-tabs"><button data-tab="about" class="${t === "about" ? "on" : ""}">About</button><button data-tab="source" class="${t === "source" ? "on" : ""}">How it is drawn</button></div>
      <div class="sp-body">${t === "about"
        ? `${d.notes.map((n) => `<p>${esc(n)}</p>`).join("")}<div class="sp-rows">${d.facts.map(([l, v]) => `<div class="sp-row"><span>${esc(l)}</span><b>${esc(v)}</b></div>`).join("")}</div>`
        : `${d.how ? `<p>${esc(d.how)}</p>` : ""}<p class="dim">${esc(d.source)}</p>`}</div>`;
  }
  hook.render = (d) => key === "A" ? infoA(d) : key === "B" ? infoB(d) : infoC(d);

  // ---------- the switcher, the styles, the wiring ----------
  const style = document.createElement("style"); style.textContent = CSS; document.head.append(style);
  const sw = document.createElement("div"); sw.id = "spsw"; document.body.append(sw);
  function setKey(k: string) {
    key = k; tab = "overview";
    const u = new URL(location.href); u.searchParams.set("sheet", k); history.replaceState(null, "", u);
    document.body.classList.remove("spA", "spB", "spC"); document.body.classList.add(`sp${k}`);
    const t = TAKES.find((x) => x.key === k)!;
    sw.innerHTML = `<button data-d="-1" title="Previous ([)">‹</button><span>Sheet ${t.key}: ${t.name}</span><button data-d="1" title="Next (])">›</button>`;
    ctx.rerender();
  }
  const step = (d: number) => setKey(TAKES[(TAKES.findIndex((t) => t.key === key) + d + TAKES.length) % TAKES.length].key);
  sw.addEventListener("click", (e) => { const d = (e.target as HTMLElement).closest("button")?.dataset.d; if (d) step(Number(d)); });
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "[") step(-1); else if (e.key === "]") step(1);
  });
  // C: the tabs of the structure panel
  const sinfo = document.getElementById("sinfo")!;
  sinfo.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-tab]"); if (!b) return;
    tab = b.dataset.tab!; hook.rerender?.();
  });
  sinfo.addEventListener("toggle", (e) => { const d = e.target as HTMLDetailsElement; if (d.dataset.id) d.open ? openFolds.add(d.dataset.id) : openFolds.delete(d.dataset.id); }, true);
  queueMicrotask(() => setKey(key));

  return {
    key: () => key,
    sheet: (r) => key === "A" ? sheetA(r) : key === "B" ? sheetB(r) : sheetC(r),
    wire(el) {
      el.classList.toggle("tall", tall);
      el.querySelectorAll<HTMLDetailsElement>("details[data-id]").forEach((d) => d.addEventListener("toggle", () => { d.open ? openFolds.add(d.dataset.id!) : openFolds.delete(d.dataset.id!); }));
      el.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((b) => b.addEventListener("click", () => { tab = b.dataset.tab!; ctx.rerender(); }));
      // C on a phone: tap or drag the grab bar to pull the sheet up or let it down
      const grab = el.querySelector<HTMLElement>(".sp-grab");
      if (grab) {
        let y0 = NaN;
        grab.addEventListener("pointerdown", (e) => { y0 = e.clientY; grab.setPointerCapture(e.pointerId); });
        grab.addEventListener("pointerup", (e) => {
          const dy = e.clientY - y0; y0 = NaN;
          tall = Math.abs(dy) < 6 ? !tall : dy < 0; el.classList.toggle("tall", tall);
        });
      }
    },
  };
}

const CSS = `
#spsw { position: fixed; z-index: 40; left: 50%; top: 8px; transform: translateX(-50%); display: flex; align-items: center; gap: 2px;
  background: #f4f4f4; color: #111; border-radius: 999px; padding: 2px 6px; font-size: 12px; box-shadow: 0 2px 10px rgba(0,0,0,0.5); white-space: nowrap; }
#spsw button { background: none; border: none; color: #111; font-size: 15px; padding: 0 8px; cursor: pointer; }

/* ---------- shared by the takes ---------- */
#card.sp, body.spA #sinfo, body.spB #sinfo, body.spC #sinfo { color: #d8d8d8; }
#card.sp .sp-head, #sinfo .sp-head { display: flex; gap: 10px; align-items: flex-start; padding-right: 28px; }
#card.sp .sp-head .dot, #sinfo .sp-head .dot { margin-top: 5px; }
#card.sp h2, #sinfo h2 { margin: 0; font-size: 20px; font-weight: 600; color: #fff; line-height: 1.25; }
#sinfo h2 { font-size: 17px; }
#card.sp .sp-sub, #sinfo .sp-sub { color: #8c8c8c; font-size: 12px; margin-top: 2px; }
#card.sp h3, #sinfo h3 { margin: 22px 0 6px; font-size: 13px; font-weight: 600; color: #fff; }
#card.sp h4 { margin: 16px 0 4px; font-size: 12px; font-weight: 500; color: #b0b0b0; }
#card.sp svg.viz, #sinfo svg.viz { display: block; width: 100%; height: auto; overflow: visible; font-family: Oxanium, sans-serif; }
#card.sp .sp-row, #sinfo .sp-row { display: grid; grid-template-columns: 1fr auto; gap: 12px; align-items: baseline; padding: 3px 0; }
#card.sp .sp-row span, #sinfo .sp-row span { color: #b0b0b0; }
#card.sp .sp-row b, #sinfo .sp-row b { font-weight: 500; color: #fff; text-align: right; font-variant-numeric: tabular-nums; }
#card.sp .sp-row b i { font-style: normal; color: #8c8c8c; margin-left: 4px; }
#card.sp .sp-rows .sp-row { border-top: 1px solid rgba(255,255,255,0.07); }
#card.sp .sp-rows .sp-row b { font-size: 12px; }
#card.sp table { border-collapse: collapse; width: 100%; font-size: 12px; }
#card.sp td { padding: 3px 0; vertical-align: top; border-top: 1px solid rgba(255,255,255,0.07); }
#card.sp .sp-pub td.n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; padding-left: 8px; color: #fff; }
#card.sp .sp-pub td.e { color: #b0b0b0; }
#card.sp .sp-pub td.u { color: #8c8c8c; padding-left: 8px; }
#card.sp .sp-src td:first-child { color: #b0b0b0; padding-right: 12px; white-space: nowrap; }
#card.sp .sp-links { display: flex; flex-direction: column; gap: 4px; margin: 16px 0 8px; }
#card.sp a { color: #fff; text-decoration: underline; text-decoration-color: rgba(255,255,255,0.35); }
#sinfo p { margin: 6px 0; } #sinfo p.dim { color: #8c8c8c; font-size: 12px; }
#sinfo .btns { margin-top: 12px; }
#sinfo .fly { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 8px; }

/* ---------- A: one column ---------- */
#card.spA section.sp-a { margin-top: 18px; }
#card.spA section.sp-a .sp-row { padding: 0 0 2px; }
#card.spA section.sp-a .sp-row span { color: #fff; font-weight: 500; }
#card.spA section.sp-a:first-of-type { margin-top: 20px; }
body.spA #sinfo { width: 300px; padding: 14px 16px; border-radius: 14px; }
body.spA #sinfo .sp-rows { margin-top: 10px; }
body.spA #sinfo .sp-rows .sp-row { border-top: 1px solid rgba(255,255,255,0.07); }

/* ---------- B: summary first ---------- */
#card.sp .sp-big, #sinfo .sp-big { display: flex; gap: 22px; margin: 22px 0 6px; }
#card.sp .sp-big div, #sinfo .sp-big div { display: flex; flex-direction: column; }
#card.sp .sp-big b, #sinfo .sp-big b { font-size: 28px; font-weight: 500; color: #fff; font-variant-numeric: tabular-nums; line-height: 1.1; }
#card.sp .sp-big span, #sinfo .sp-big span { color: #8c8c8c; font-size: 12px; margin-top: 3px; }
#card.sp .sp-cert { display: flex; align-items: center; gap: 10px; color: #b0b0b0; margin-top: 10px; }
#card.sp .sp-cert .track, #card.sp .sp-mini { position: relative; display: inline-block; height: 4px; width: 110px; border-radius: 2px;
  background: linear-gradient(90deg,#8cbfff,#fff0c0,#ffb040,#ff4020); }
#card.sp .sp-mini { width: 60px; margin-right: 8px; vertical-align: middle; }
#card.sp .sp-cert .mark, #card.sp .sp-mini .mark { position: absolute; top: -4px; width: 2px; height: 12px; background: #fff; }
#card.sp .sp-lead, #sinfo .sp-lead { font-size: 15px; line-height: 1.45; color: #e0e0e0; margin: 16px 0 14px; }
#card.sp details.sp-fold, #sinfo details.sp-fold { border-top: 1px solid rgba(255,255,255,0.1); }
#card.sp details.sp-fold:last-of-type { border-bottom: 1px solid rgba(255,255,255,0.1); }
#card.sp summary, #sinfo summary { list-style: none; cursor: pointer; display: grid; grid-template-columns: 14px 1fr auto; align-items: baseline; gap: 6px; padding: 10px 0; color: #fff; }
#card.sp summary::-webkit-details-marker, #sinfo summary::-webkit-details-marker { display: none; }
#card.sp summary b, #sinfo summary b { font-weight: 400; color: #8c8c8c; font-variant-numeric: tabular-nums; }
#card.sp summary .car, #sinfo summary .car { width: 0; height: 0; border-left: 5px solid #8c8c8c; border-top: 4px solid transparent; border-bottom: 4px solid transparent; transition: transform 0.15s; }
#card.sp details[open] summary .car, #sinfo details[open] summary .car { transform: rotate(90deg); }
#card.sp .sp-fb { padding: 0 0 14px; }
#card.sp .sp-fb h4:first-child { margin-top: 0; }
body.spB #sinfo { width: 300px; padding: 14px 16px; border-radius: 14px; }
body.spB #sinfo .sp-big { margin: 14px 0 2px; }
body.spB #sinfo .sp-rows { margin: 8px 0 10px; }
body.spB #sinfo .sp-fb { padding-bottom: 8px; }

/* ---------- C: a floating card with tabs ---------- */
#card.spC { top: 14px; right: 14px; bottom: auto; max-height: calc(100dvh - 120px); width: 392px; box-sizing: border-box;
  border: 1px solid var(--line) !important; border-radius: 14px; padding: 16px 18px 6px; display: flex; flex-direction: column; overflow: hidden; }
body.sheet-open:has(#card.spC) #sinfo { right: 420px; }
#card.spC .sp-body, #sinfo .sp-body { overflow-y: auto; min-height: 0; padding-bottom: 12px; }
#card.sp .sp-tabs, #sinfo .sp-tabs { display: flex; gap: 2px; margin: 14px -4px 10px; border-bottom: 1px solid rgba(255,255,255,0.1); flex: none; }
#card.sp .sp-tabs button, #sinfo .sp-tabs button { background: none; border: none; border-radius: 0; padding: 6px 8px 8px; color: #8c8c8c; position: relative; }
#card.sp .sp-tabs button:hover, #sinfo .sp-tabs button:hover { color: #fff; background: none; }
#card.sp .sp-tabs button.on, #sinfo .sp-tabs button.on { color: #fff; }
#card.sp .sp-tabs button.on::after, #sinfo .sp-tabs button.on::after { content: ""; position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; background: #fff; border-radius: 1px; }
#card.spC .sp-rows { margin-top: 12px; }
#card.spC .sp-grab { display: none; }
body.spC #sinfo { width: 320px; padding: 14px 16px 4px; border-radius: 14px; }
body.spC #sinfo .sp-head .fly { margin-left: auto; padding: 4px 7px; display: grid; place-items: center; }
body.spC #sinfo .sp-head { padding-right: 24px; }
body.spC #sinfo .sp-head > div { flex: 1; }

@media (max-width: 700px) {
  #spsw { top: auto; bottom: max(8px, env(safe-area-inset-bottom)); }
  body.spA #sinfo, body.spB #sinfo { width: auto; }
  /* C: a bottom sheet, half the screen; the grab bar pulls it to full height */
  #card.spC { left: 0 !important; right: 0; top: auto; bottom: 0; width: auto; max-height: none; height: 52dvh; border-radius: 16px 16px 0 0;
    border-width: 1px 0 0 0 !important; padding: 6px 18px 0; transition: height 0.2s ease; z-index: 8; }
  #card.spC.tall { height: calc(100dvh - max(44px, env(safe-area-inset-top) + 34px)); }
  #card.spC .sp-grab { display: block; flex: none; width: 100%; height: 22px; margin-bottom: 4px; cursor: grab; touch-action: none; position: relative; }
  #card.spC .sp-grab::after { content: ""; position: absolute; left: 50%; top: 8px; width: 40px; height: 4px; margin-left: -20px; border-radius: 2px; background: rgba(255,255,255,0.35); }
  #card.spC .x { top: 18px; }
  #card.spC .sp-body { padding-bottom: max(16px, env(safe-area-inset-bottom)); }
  body.spC #sinfo { left: 0; right: 0; top: auto; bottom: 0; width: auto; border-radius: 16px 16px 0 0; border-width: 1px 0 0 0;
    padding-bottom: max(14px, env(safe-area-inset-bottom)); z-index: 8; }
}
`;
