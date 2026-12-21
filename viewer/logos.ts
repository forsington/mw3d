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
const tint = () => { const r = rnd(); return r < 0.22 ? "#a9c4ff" : r < 0.42 ? "#ffd2a0" : "#ffffff"; };
function ray(id: string, k: string, th: number, r0: number, r1: number, w: number, op: number, hue = "#fff", off = 0) {
  // th: from straight down; off: sideways from the ray through the apex
  const dx = Math.sin(th), dy = Math.cos(th), ox = -dy * off, oy = dx * off;
  const x0 = APEX[0] + dx * r0 + ox, y0 = APEX[1] + dy * r0 + oy, x1 = APEX[0] + dx * r1 + ox, y1 = APEX[1] + dy * r1 + oy;
  return `<linearGradient id="${id}${k}" gradientUnits="userSpaceOnUse" x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}"><stop offset="0" stop-color="${hue}" stop-opacity="0"/><stop offset=".75" stop-color="${hue}" stop-opacity="${op}"/><stop offset="1" stop-color="${hue}" stop-opacity="0"/></linearGradient>` +
    `<line x1="${x0}" y1="${y0}" x2="${x1}" y2="${y1}" stroke="url(#${id}${k})" stroke-width="${w}" stroke-linecap="round"/>`;
}
const legness = (th: number) => Math.exp(-((Math.abs(th) - LEG) ** 2) / (2 * (4 * Math.PI / 180) ** 2));
const apexGlow = (id: string, r = 9) => `<circle cx="${APEX[0]}" cy="${APEX[1]}" r="${r}" fill="url(#${id}core)"/>`;
// E. A of light: a fan of streaks below the star, the legs the brightest of them
function aFan(id: string) {
  seed = 21; let s = defs(id);
  for (let i = 0; i < 46; i++) {
    const th = (rnd() * 2 - 1) * 40 * Math.PI / 180, L = legness(th), r0 = 8 + rnd() * 22, r1 = r0 + 14 + rnd() * 26 + 22 * L;
    s += ray(id, "f" + i, th, r0, Math.min(r1, 74), 0.7 + 2.6 * L, 0.35 + 0.6 * L, L > 0.5 ? "#ffffff" : tint());
  }
  s += ray(id, "l0", -LEG, 5, 72, 3.8, 1) + ray(id, "l1", LEG, 5, 72, 3.8, 1);
  return s + `<line x1="38" y1="62" x2="62" y2="62" stroke="#fff" stroke-opacity=".5" stroke-width="1.8" stroke-linecap="round"/>` + apexGlow(id);
}
// F. Jump A: the whole burst of A, round the star, with the A picked out in it
function aBurst(id: string) {
  seed = 11; let s = defs(id);
  for (let i = 0; i < 40; i++) {
    const th = (i / 40) * Math.PI * 2 + rnd() * 0.1 - Math.PI, r0 = 7 + rnd() * 10, up = Math.cos(th) < 0 ? (APEX[1] - 4) / -Math.cos(th) : 99, r1 = Math.min(r0 + 10 + rnd() * 18, up);   // inside the tile
    s += ray(id, "b" + i, th, r0, r1, 0.8 + rnd() * 0.8, 0.45, tint());
  }
  s += ray(id, "l0", -LEG, 4, 72, 3.8, 1) + ray(id, "l1", LEG, 4, 72, 3.8, 1);
  return s + `<line x1="38" y1="62" x2="62" y2="62" stroke="#fff" stroke-opacity=".5" stroke-width="1.8" stroke-linecap="round"/>` + apexGlow(id, 10);
}
// G. Streaked A: each leg a bundle of streaks of different lengths, the way stars stretch in the jump
function aBundle(id: string) {
  seed = 4; let s = defs(id);
  for (const side of [-1, 1]) for (let j = 0; j < 5; j++) {
    const off = (j - 2) * 2.3, r0 = 6 + rnd() * 16, r1 = 54 + rnd() * 20 - Math.abs(j - 2) * 6;
    s += ray(id, `g${side}${j}`, side * LEG, r0, r1, j === 2 ? 2.6 : 1.3, j === 2 ? 1 : 0.7, j === 2 ? "#fff" : tint(), off);
  }
  for (let i = 0; i < 14; i++) { const th = (rnd() * 2 - 1) * 15 * Math.PI / 180, r0 = 10 + rnd() * 20; s += ray(id, "i" + i, th, r0, r0 + 10 + rnd() * 16, 0.7, 0.3, tint()); }
  return s + `<line x1="38" y1="62" x2="62" y2="62" stroke="#fff" stroke-opacity=".5" stroke-width="1.8" stroke-linecap="round"/>` + apexGlow(id);
}

const TAKES: Take[] = [{ key: "A", name: "Jump", draw: jump }, { key: "B", name: "Streaks", draw: streak },
  { key: "C", name: "Galaxy at speed", draw: spiral }, { key: "D", name: "Atlas A", draw: monogram },
  { key: "E", name: "A of light", draw: aFan }, { key: "F", name: "Jump A", draw: aBurst }, { key: "G", name: "Streaked A", draw: aBundle }];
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
  let k = "A"; try { k = localStorage.getItem("milkywayatlas-logo") ?? "A"; } catch { /* private mode */ }
  show(k);
}
