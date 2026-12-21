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

const TAKES: Take[] = [{ key: "I", name: "A with a star", draw: starA },
  { key: "L", name: "Leap, all round", draw: ring }, { key: "O", name: "Leap, light inside", draw: inside }, { key: "P", name: "Leap with a star", draw: leapStar }];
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
  let k = "L"; try { k = localStorage.getItem("milkywayatlas-logo") ?? "L"; } catch { /* private mode */ }
  show(k);
}
