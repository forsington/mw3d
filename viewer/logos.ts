// PROTOTYPE (owner, 2026-12-21): four takes on a logo around the jump to lightspeed, drawn on the landing page as
// options to pick from, and as the tab's icon. Once one is picked, it stays and the rest of this file goes.
type Take = { key: string; name: string; draw: (id: string) => string };

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const defs = (id: string) => `<defs>
 <radialGradient id="${id}bg" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#14110c"/><stop offset="1" stop-color="#000"/></radialGradient>
 <radialGradient id="${id}core" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="#ffd9a0"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient>
</defs><rect width="100" height="100" fill="url(#${id}bg)"/>`;

// A. Jump: streaks rushing out of one bright point
function jump(id: string) {
  seed = 11; let s = defs(id);
  const n = 34;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + rnd() * 0.12, r0 = 9 + rnd() * 14, r1 = r0 + 16 + rnd() * 26;
    const x0 = 50 + Math.cos(a) * r0, y0 = 50 + Math.sin(a) * r0, x1 = 50 + Math.cos(a) * r1, y1 = 50 + Math.sin(a) * r1;
    const hue = rnd() < 0.25 ? "#a9c4ff" : rnd() < 0.3 ? "#ffd2a0" : "#ffffff";
    s += `<linearGradient id="${id}g${i}" gradientUnits="userSpaceOnUse" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"><stop offset="0" stop-color="${hue}" stop-opacity="0"/><stop offset=".7" stop-color="${hue}" stop-opacity=".95"/><stop offset="1" stop-color="${hue}" stop-opacity="0"/></linearGradient>`;
    s += `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="url(#${id}g${i})" stroke-width="${1.1 + rnd() * 1.6}" stroke-linecap="round"/>`;
  }
  return s + `<circle cx="50" cy="50" r="9" fill="url(#${id}core)"/>`;
}
// B. Streaks: the speedometer's glyph grown up, the lead streak still a star
function streak(id: string) {
  seed = 5; let s = defs(id) + `<g transform="rotate(-32 50 50)">`;
  const rows = [[-26, 34, 1.6], [-15, 52, 2.2], [-5, 40, 1.8], [5, 66, 3.0], [15, 44, 2.0], [25, 30, 1.5]];
  rows.forEach(([y, L, w], i) => {
    const x1 = 50 + L / 2 + (i === 3 ? 4 : rnd() * 8 - 4), x0 = x1 - L;
    s += `<linearGradient id="${id}s${i}" gradientUnits="userSpaceOnUse" x1="${x0}" y1="0" x2="${x1}" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient>`;
    s += `<line x1="${x0}" y1="${50 + y}" x2="${x1}" y2="${50 + y}" stroke="url(#${id}s${i})" stroke-width="${w}" stroke-linecap="round"/>`;
  });
  return s + `<circle cx="87" cy="55" r="7" fill="url(#${id}core)"/></g>`;
}
// C. Galaxy at speed: two spiral arms drawn as streaks
function spiral(id: string) {
  seed = 3; let s = defs(id);
  for (let arm = 0; arm < 2; arm++) for (let k = 0; k < 15; k++) {
    const t = 0.35 + k * 0.19, r = 6 * Math.exp(0.42 * t * 1.4), a = t * 1.25 + arm * Math.PI + rnd() * 0.1, da = 0.12 + k * 0.022;
    const p = (q: number) => [50 + Math.cos(q) * r, 50 + Math.sin(q) * r * 0.92];
    const [x0, y0] = p(a), [x1, y1] = p(a + da);
    s += `<path d="M${x0} ${y0} A${r} ${r * 0.92} 0 0 1 ${x1} ${y1}" fill="none" stroke="#fff" stroke-opacity="${0.95 - k * 0.045}" stroke-width="${2.4 - k * 0.1}" stroke-linecap="round"/>`;
  }
  return s + `<circle cx="50" cy="50" r="11" fill="url(#${id}core)"/>`;
}
// D. Atlas A: two streaks meet at a star
function monogram(id: string) {
  let s = defs(id);
  const leg = (x0: number, y0: number, w: number, k: number) => `<linearGradient id="${id}m${k}" gradientUnits="userSpaceOnUse" x1="${x0}" y1="${y0}" x2="50" y2="22"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient><line x1="${x0}" y1="${y0}" x2="50" y2="24" stroke="url(#${id}m${k})" stroke-width="${w}" stroke-linecap="round"/>`;
  s += leg(20, 86, 4.2, 0) + leg(80, 86, 4.2, 1) + leg(10, 70, 1.6, 2) + leg(90, 70, 1.6, 3);
  s += `<line x1="37" y1="61" x2="63" y2="61" stroke="#fff" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>`;
  return s + `<circle cx="50" cy="22" r="10" fill="url(#${id}core)"/>`;
}

// E to G (owner: "combine A and D, an A with the jump-to-lightspeed look"): streaks rushing out of a star at the top,
// those along the A's two legs the longest and brightest
const LEG = 21 * Math.PI / 180, APEX = [50, 19];
// the speedometer's streak (speed.ts): white, one width, no hard ends, brightest toward the head
function ray(id: string, k: string, th: number, r0: number, r1: number, w: number, op = 1, off = 0) {
  // th: from straight down; off: sideways from the ray through the apex
  const dx = Math.sin(th), dy = Math.cos(th), ox = -dy * off, oy = dx * off;
  const x0 = APEX[0] + dx * r0 + ox, y0 = APEX[1] + dy * r0 + oy, x1 = APEX[0] + dx * r1 + ox, y1 = APEX[1] + dy * r1 + oy;
  const stops = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => `<stop offset="${t}" stop-color="#fff" stop-opacity="${(op * Math.sin(Math.PI * Math.pow(t, 1.4))).toFixed(3)}"/>`).join("");
  return `<linearGradient id="${id}${k}" gradientUnits="userSpaceOnUse" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}">${stops}</linearGradient>` +
    `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="url(#${id}${k})" stroke-width="${w}" stroke-linecap="round"/>`;
}
const apexGlow = (id: string, r = 9) => `<circle cx="${APEX[0]}" cy="${APEX[1]}" r="${r}" fill="url(#${id}core)"/>`;
const deg = Math.PI / 180;
const legs = (id: string, r0 = 4, r1 = 76, w = 3.4) => ray(id, "l0", -LEG, r0, r1, w) + ray(id, "l1", LEG, r0, r1, w);
// E. A of light: a few streaks fanned out below the star, the legs the longest
function aFan(id: string) {
  let s = defs(id);
  [-36, -29, -14, -7, 0, 7, 14, 29, 36].forEach((a, i) => { const far = Math.abs(a) > 25; s += ray(id, "f" + i, a * deg, far ? 14 : 22, far ? 52 : 50, 1.2, 0.55); });
  return s + legs(id) + apexGlow(id);
}
// F. Jump A: a ring of short streaks round the star, and the A's legs out of it
function aBurst(id: string) {
  let s = defs(id);
  for (let i = 0; i < 18; i++) {
    const th = (i / 18) * Math.PI * 2; if (Math.abs(Math.abs(th - Math.PI) - (Math.PI - LEG)) < 0.2) continue;   // the legs are there
    const up = Math.cos(th) < 0 ? (APEX[1] - 4) / -Math.cos(th) : 99;
    s += ray(id, "b" + i, th, 9, Math.min(24, up), 1.2, 0.6);
  }
  return s + legs(id, 6) + apexGlow(id, 9);
}
// G. Streaked A: each leg three streaks side by side, of different lengths
function aBundle(id: string) {
  let s = defs(id);
  for (const side of [-1, 1]) [[-2.6, 14, 60, 1.2, 0.6], [0, 4, 76, 2.6, 1], [2.6, 20, 68, 1.2, 0.6]].forEach(([off, r0, r1, w, op], j) => {
    s += ray(id, `g${side}${j}`, side * LEG, r0, r1, w, op, off);
  });
  return s + apexGlow(id);
}

// H to K (owner: "amateurish and cluttered"): flat, solid, one colour, a few shapes. The streak is a wedge: a point at
// one end, wide at the other, the way a star stretches in the jump
const BLACK = (_: string) => `<rect width="100" height="100" fill="#000"/>`;
const wedge = (ax: number, ay: number, bx: number, by: number, w: number, level = false) => {
  // level: the wide end cut along the baseline, like a letter's foot; else square to the streak
  if (level) return `<path d="M${ax} ${ay} L${bx - w / 2} ${by} L${bx + w / 2} ${by} Z" fill="#fff"/>`;
  const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy), nx = -dy / l * w / 2, ny = dx / l * w / 2;
  return `<path d="M${ax} ${ay} L${bx + nx} ${by + ny} L${bx - nx} ${by - ny} Z" fill="#fff"/>`;
};
// H. Wedge A: two streaks meeting at a point
const wedgeA = (id: string) => BLACK(id) + wedge(50, 14, 25, 86, 13, true) + wedge(50, 14, 75, 86, 13, true);
// I. A with a star: the same A, a star in its arch
const starA = (id: string) => wedgeA(id) + `<circle cx="50" cy="68" r="5.5" fill="#fff"/>`;
// J. Lightspeed: the jump, flat: streaks out of a dark centre
function burst(id: string) {
  let s = BLACK(id);
  for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2 + Math.PI / 12, r0 = i % 2 ? 22 : 16, r1 = i % 2 ? 40 : 46;
    s += wedge(50 + Math.cos(a) * r0, 50 + Math.sin(a) * r0, 50 + Math.cos(a) * r1, 50 + Math.sin(a) * r1, i % 2 ? 4.5 : 6.5); }
  return s;
}
// K. The A, one leg a streak: the right leg runs on past the A, as if it is jumping
const jumpA = (id: string) => BLACK(id) + wedge(50, 14, 27, 86, 12, true) + wedge(50, 14, 100, 100, 15);

// L to N (owner: combine I with J and K): the A's legs are two streaks of the burst, the right one leaping past the
// corner; the other streaks short, round the star at the top
function leapBurst(id: string, o: { star: boolean; from: number; to: number; n: number; skip?: number; long?: number }) {
  const cx = 50, cy = 30, gap = 9;
  let s = BLACK(id);
  const legL = Math.atan2(88 - cy, 26 - cx), legR = Math.atan2(100 - cy, 92 - cx);
  for (let i = 0; i < o.n; i++) {
    const a = o.from + (o.to - o.from) * (o.n === 1 ? 0.5 : i / (o.n - 1));
    if (Math.abs(a - legL) < (o.skip ?? 0.42) || Math.abs(a - legR) < (o.skip ?? 0.42)) continue;   // the legs are there
    const r1 = (i % 2 ? 21 : 26) + (o.long ?? 0);
    s += wedge(cx + Math.cos(a) * gap, cy + Math.sin(a) * gap, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, i % 2 ? 4 : 5.5);
  }
  s += wedge(cx + Math.cos(legL) * gap, cy + Math.sin(legL) * gap, 26, 88, 13, true);
  s += wedge(cx + Math.cos(legR) * gap, cy + Math.sin(legR) * gap, 100, 108, 17);
  return s + (o.star ? `<circle cx="${cx}" cy="${cy}" r="5" fill="#fff"/>` : "");
}
const ring = (id: string) => leapBurst(id, { star: true, from: -Math.PI, to: Math.PI, n: 13 });
// O: the burst only inside the A, falling between the legs; P: no burst, the star at the top of the leaping A
const inside = (id: string) => leapBurst(id, { star: true, from: 74 * Math.PI / 180, to: 98 * Math.PI / 180, n: 3, skip: 0.1, long: 14 });
const leapStar = (id: string) => leapBurst(id, { star: true, from: 0, to: 0, n: 0 });

// O1 to O6 (owner: variations on O in black and white, science fiction that fits the atlas): the same marks, drawn as
// the dock's line icons, an emblem, a scanned display, an orbit, hairlines
const O = (() => {
  const cx = 50, cy = 30, gap = 9, deg = Math.PI / 180;
  const poly = (pts: number[][]) => "M" + pts.map((q) => q.map((v) => +v.toFixed(2)).join(" ")).join(" L") + " Z";
  const spoke = (ax: number, ay: number, bx: number, by: number, w: number) => {
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy), nx = -dy / l * w / 2, ny = dx / l * w / 2;
    return poly([[ax, ay], [bx + nx, by + ny], [bx - nx, by - ny]]);
  };
  const at = (a: number, r: number) => [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  const legL = Math.atan2(88 - cy, 26 - cx), legR = Math.atan2(100 - cy, 92 - cx);
  const [lx, ly] = at(legL, gap), [rx, ry] = at(legR, gap);
  const rays = [74, 86, 98].map((a, i) => { const [x0, y0] = at(a * deg, gap), [x1, y1] = at(a * deg, i % 2 ? 35 : 40); return { d: spoke(x0, y0, x1, y1, i % 2 ? 4 : 5.5), x0, y0, x1, y1 }; });
  return { cx, cy, rays, left: poly([[lx, ly], [26 - 6.5, 88], [26 + 6.5, 88]]), right: spoke(rx, ry, 100, 108, 17), rightIn: spoke(rx, ry, 84, 88, 14.5) };
})();
const solidO = (id: string) => BLACK(id) + `<g fill="#fff"><path d="${O.left}"/><path d="${O.right}"/>${O.rays.map((r) => `<path d="${r.d}"/>`).join("")}<circle cx="${O.cx}" cy="${O.cy}" r="5"/></g>`;
// the dock's icons: 1.3 px lines at 24 px, about 5.5 here
const lineO = (id: string) => BLACK(id) + `<g fill="none" stroke="#fff" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"><path d="${O.left}"/><path d="${O.rightIn}"/>${O.rays.map((r) => `<line x1="${r.x0}" y1="${r.y0}" x2="${r.x1}" y2="${r.y1}"/>`).join("")}<circle cx="${O.cx}" cy="${O.cy}" r="5"/></g>`;
// a mission patch: the mark in a ring, the leaping leg through it
const emblemO = (id: string) => BLACK(id) + `<circle cx="50" cy="54" r="41" fill="none" stroke="#fff" stroke-width="3"/><path d="${O.right}" fill="none" stroke="#000" stroke-width="7"/>` +
  `<g fill="#fff"><path d="${O.left}"/><path d="${O.right}"/>${O.rays.map((r) => `<path d="${r.d}"/>`).join("")}<circle cx="${O.cx}" cy="${O.cy}" r="5"/></g>`;
// a scanned display: the mark in lines, like a picture on an old screen
const scanO = (id: string) => BLACK(id) + `<defs><mask id="${id}scan"><rect width="100" height="100" fill="#000"/>${Array.from({ length: 34 }, (_, i) => `<rect x="0" y="${i * 3}" width="100" height="2" fill="#fff"/>`).join("")}</mask></defs>` +
  `<g fill="#fff" mask="url(#${id}scan)"><path d="${O.left}"/><path d="${O.right}"/>${O.rays.map((r) => `<path d="${r.d}"/>`).join("")}</g><circle cx="${O.cx}" cy="${O.cy}" r="5" fill="#fff"/>`;
// an orbit: a dashed ring round the star, like the Neighbourhood icon, and the star as the Sky icon
const orbitO = (id: string) => BLACK(id) + `<circle cx="${O.cx}" cy="${O.cy}" r="15" fill="none" stroke="#fff" stroke-width="1.6" stroke-dasharray="3 3.4"/>` +
  `<g fill="#fff"><path d="${O.left}"/><path d="${O.right}"/>${O.rays.map((r) => `<path d="${r.d}"/>`).join("")}<circle cx="${O.cx}" cy="${O.cy}" r="4"/></g>`;
// hairlines: solid legs, the light as the speedometer's thin streaks, the star a ring with a dot
const hairO = (id: string) => BLACK(id) + `<g fill="#fff"><path d="${O.left}"/><path d="${O.right}"/><circle cx="${O.cx}" cy="${O.cy}" r="2.6"/></g>` +
  `<circle cx="${O.cx}" cy="${O.cy}" r="7.5" fill="none" stroke="#fff" stroke-width="1.4"/>` +
  [72, 79, 86, 93, 100].map((a, i) => { const t = a * Math.PI / 180, r0 = 13, r1 = i % 2 ? 36 : 44; return `<line x1="${O.cx + Math.cos(t) * r0}" y1="${O.cy + Math.sin(t) * r0}" x2="${O.cx + Math.cos(t) * r1}" y2="${O.cy + Math.sin(t) * r1}" stroke="#fff" stroke-width="1.3" stroke-linecap="round"/>`; }).join("");

// Q1 to Q6 (owner: "vary the mark around a bit"): the same idea, a star and its light making an A, composed
// differently. Flat white on black
const V = (() => {
  const P = (pts: number[][]) => `<path d="M${pts.map((q) => q.map((v) => +v.toFixed(2)).join(" ")).join(" L")} Z" fill="#fff"/>`;
  // a streak from (ax, ay) to (bx, by), a point at the start, w wide at the end; level: the end cut flat along y
  const st = (ax: number, ay: number, bx: number, by: number, w: number, level = false) => {
    if (level) return P([[ax, ay], [bx - w / 2, by], [bx + w / 2, by]]);
    const dx = bx - ax, dy = by - ay, l = Math.hypot(dx, dy), nx = -dy / l * w / 2, ny = dx / l * w / 2;
    return P([[ax, ay], [bx + nx, by + ny], [bx - nx, by - ny]]);
  };
  // streaks out of a point at angles (degrees from straight down, right positive), from r0 to r1
  const fan = (cx: number, cy: number, angles: number[], r0: number, r1: (i: number) => number, w: (i: number) => number) =>
    angles.map((a, i) => { const t = a * Math.PI / 180, dx = Math.sin(t), dy = Math.cos(t); return st(cx + dx * r0, cy + dy * r0, cx + dx * r1(i), cy + dy * r1(i), w(i)); }).join("");
  const dot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff"/>`;
  const ring = (x: number, y: number, r: number, w: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#fff" stroke-width="${w}"/>`;
  return { P, st, fan, dot, ring };
})();
// Q1. Balanced: a still A, the star at its top, light between the legs
const q1 = (id: string) => BLACK(id) + V.st(50, 24, 24, 88, 13, true) + V.st(50, 24, 76, 88, 13, true) + V.fan(50, 24, [-8, 0, 8], 10, (i) => (i === 1 ? 44 : 38), () => 4.5) + V.dot(50, 17, 5);
// Q2. Tunnel: both legs rush out past the bottom corners, the jump seen head on
const q2 = (id: string) => BLACK(id) + V.fan(50, 30, [-34, -17, 0, 17, 34], 9, (i) => [100, 60, 52, 60, 100][i], (i) => [20, 6, 5, 6, 20][i]) + V.dot(50, 30, 5);
// Q3. Vanishing point: the star a ring, every streak out of it, the outer two the A's legs
const q3 = (id: string) => BLACK(id) + V.fan(50, 26, [-24, -12, -4, 4, 12, 24], 11, (i) => [68, 44, 52, 52, 44, 68][i], (i) => [13, 4, 3.5, 3.5, 4, 13][i]) + V.ring(50, 26, 6.5, 3);
// Q4. Leaning: the A tips forward, its streaks parallel to the leading leg
const q4 = (id: string) => BLACK(id) + V.st(40, 18, 20, 88, 12, true) + V.st(40, 18, 92, 96, 16) + V.st(41, 32, 70, 78, 5) + V.st(38, 48, 58, 80, 3.6) + V.dot(40, 18, 5.5);
// Q5. Cut out: one wide beam of light from the star, the A's inside cut out of it
const q5 = (id: string) => BLACK(id) + V.P([[50, 22], [18, 90], [86, 90]]) + `<path d="M50 40 L37 90 L69 90 Z" fill="#000"/>` + V.fan(50, 40, [-4, 4], 4, () => 52, () => 3.5) + V.dot(50, 14, 5.5);
// Q6. Many: seven streaks, widening from the middle out, the widest the legs
const q6 = (id: string) => BLACK(id) + V.fan(50, 22, [-27, -18, -9, 0, 9, 18, 27], 9, (i) => [72, 52, 46, 42, 46, 52, 72][i], (i) => [12, 5, 3.5, 2.8, 3.5, 5, 12][i]) + V.dot(50, 22, 4.5);

const TAKES: Take[] = [{ key: "O", name: "O as it was", draw: solidO }, { key: "Q1", name: "Balanced", draw: q1 }, { key: "Q2", name: "Tunnel", draw: q2 },
  { key: "Q3", name: "Vanishing point", draw: q3 }, { key: "Q4", name: "Leaning", draw: q4 }, { key: "Q5", name: "Cut out", draw: q5 }, { key: "Q6", name: "Many", draw: q6 }];
let n = 0;
const svg = (t: Take) => `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">${t.draw("lg" + n++)}</svg>`;

function show(key: string) {
  const t = TAKES.find((x) => x.key === key) ?? TAKES[0];
  const mark = document.querySelector("#landing .logo");
  if (mark) mark.innerHTML = svg(t);
  document.querySelectorAll<HTMLButtonElement>("#landing .logos button").forEach((b) => b.classList.toggle("on", b.dataset.k === t.key));
  let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!icon) { icon = document.createElement("link"); icon.rel = "icon"; document.head.append(icon); }
  icon.href = "data:image/svg+xml," + encodeURIComponent(svg(t));
  try { localStorage.setItem("milkywayatlas-logo", t.key); } catch { /* private mode */ }
}

const door = document.querySelector("#landing .door"), land = document.getElementById("landing");
if (door && land) {
  door.insertAdjacentHTML("afterbegin", `<div class="logo"></div>`);
  land.insertAdjacentHTML("beforeend", `<div class="logos">${TAKES.map((t) => `<button data-k="${t.key}" title="${t.key}. ${t.name}">${svg(t)}<span>${t.key}. ${t.name}</span></button>`).join("")}</div>`);
  land.querySelectorAll<HTMLButtonElement>(".logos button").forEach((b) => (b.onclick = () => show(b.dataset.k!)));
  let k = "Q1"; try { k = localStorage.getItem("milkywayatlas-logo") ?? "Q1"; } catch { /* private mode */ }
  show(k);
}
