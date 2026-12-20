// PROTOTYPE, throwaway (#60): the speedometer next to "N light-years from the Sun", with three takes on a glyph.
// ?speed=A|B|C, the pill at the top right, or [ and ] to switch. Lives on branch prototype/speed only.
//   A  star streaks: still, points; moving, the points stretch into streaks from the centre, longer with speed
//   B  a race with light: a photon and you on a short track; past 1 × c you pull ahead
//   C  an arc gauge on a log scale, with a mark at 1 × c

const LY_PER_PC = 3.26156;
const SEC_PER_YEAR = 365.25 * 86400;          // light covers 1 ly per year
const TAKES = ["A", "B", "C"] as const;
type Take = typeof TAKES[number];
const NAMES: Record<Take, string> = { A: "Streaks", B: "Race with light", C: "Gauge" };

// "0.3 × c", "12,000 × c", "51 million × c"; tiny speeds keep two significant digits
export function formatC(x: number): string {
  if (x >= 1e9) return `${trim(x / 1e9)} billion × c`;
  if (x >= 1e6) return `${trim(x / 1e6)} million × c`;
  if (x >= 100) return `${Math.round(x).toLocaleString("en")} × c`;
  if (x >= 1) return `${x.toPrecision(2).replace(/\.0$/, "")} × c`;
  const d = Math.min(12, Math.ceil(-Math.log10(x)) + 1);
  return `${x.toFixed(d).replace(/0+$/, "")} × c`;
}
const trim = (v: number) => (v >= 100 ? Math.round(v).toString() : v.toPrecision(2).replace(/\.0$/, ""));

export function createSpeed(where: HTMLElement) {
  const params = new URLSearchParams(location.search);
  let take: Take = (TAKES as readonly string[]).includes(params.get("speed") ?? "") ? params.get("speed") as Take : "A";

  // #where becomes: the distance text, then the speed, then the glyph
  where.textContent = "";
  where.classList.add("sp-where");
  const text = document.createElement("span");
  const speed = document.createElement("span"); speed.className = "sp-speed";
  const cv = document.createElement("canvas"); cv.className = "sp-glyph";
  where.append(text, speed, cv);

  const style = document.createElement("style");
  style.textContent = `
    #where.sp-where { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; pointer-events: none; }
    #where .sp-speed { color: #cfcfcf; min-width: 0; }
    #where .sp-speed:empty { display: none; }
    #where .sp-glyph { display: block; position: static; inset: auto; height: 22px; cursor: default; pointer-events: none; }
    #sp-pill { position: fixed; top: max(14px, env(safe-area-inset-top)); right: 14px; z-index: 30; display: flex; gap: 4px;
      background: rgba(6,6,6,0.92); border: 1px solid rgba(255,255,255,0.2); border-radius: 999px; padding: 4px; font-size: 12px; }
    #sp-pill button { white-space: nowrap; border: none; background: none; border-radius: 999px; padding: 3px 10px; color: #aaa; }
    #sp-pill button.on { background: #fff; color: #000; }
    @media (max-width: 700px) { #sp-pill { top: auto; bottom: calc(max(8px, env(safe-area-inset-bottom)) + 104px); right: 50%; transform: translateX(50%); } }
  `;
  document.head.append(style);

  const pill = document.createElement("div"); pill.id = "sp-pill";
  const btns = TAKES.map((t) => { const b = document.createElement("button"); b.textContent = `${t} ${NAMES[t]}`; b.onclick = () => set(t); pill.append(b); return b; });
  document.body.append(pill);
  function set(t: Take) {
    take = t;
    btns.forEach((b, i) => b.classList.toggle("on", TAKES[i] === t));
    const p = new URLSearchParams(location.search); p.set("speed", t);
    history.replaceState(null, "", `${location.pathname}?${p.toString().replace(/=(&|$)/g, "$1")}`);
    sizeCanvas();
  }
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "[" || e.key === "]") set(TAKES[(TAKES.indexOf(take) + (e.key === "]" ? 1 : TAKES.length - 1)) % TAKES.length]);
  });

  const W = { A: 30, B: 56, C: 34 } as Record<Take, number>, H = 22;
  const g = cv.getContext("2d")!;
  function sizeCanvas() {
    const dpr = Math.min(3, devicePixelRatio || 1);
    cv.style.width = `${W[take]}px`; cv.style.height = `${H}px`;
    cv.width = Math.round(W[take] * dpr); cv.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  set(take);

  // A: a few stars at fixed angles, flowing outward at a rate set by the speed
  const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const stars = Array.from({ length: 22 }, () => ({ a: rnd() * Math.PI * 2, r: 2 + rnd() * 13 }));
  let photon = 0;                               // B: the photon's place on the track, 0..1, loops

  let smooth = 0, last: number[] | null = null, shown = -1, frames = 0;
  // log position of a speed: 0 at 0.01 × c, 1 at 10^12 × c
  const level = (x: number) => Math.max(0, Math.min(1, (Math.log10(Math.max(x, 1e-9)) + 2) / 14));

  return {
    // called once per frame with the camera position in parsecs and the frame time in seconds
    tick(pos: number[], dt: number, distanceText: string) {
      if (text.textContent !== distanceText) text.textContent = distanceText;
      if (last && dt > 0) {
        const d = Math.hypot(pos[0] - last[0], pos[1] - last[1], pos[2] - last[2]);
        const x = d * LY_PER_PC / dt * SEC_PER_YEAR;     // light-years a second over light's 1 ly a year
        // smooth over about a quarter second; drop fast to zero when the camera stops
        const k = x < smooth * 0.02 ? 0.5 : 1 - Math.exp(-dt / 0.25);
        smooth += (x - smooth) * k;
        if (smooth < 1e-7) smooth = 0;
      }
      last = [pos[0], pos[1], pos[2]];
      if (++frames % 6 === 0 && smooth !== shown) { shown = smooth; speed.textContent = smooth ? formatC(smooth) : ""; }
      draw(dt);
    },
  };

  function draw(dt: number) {
    const w = W[take], h = H, u = smooth ? level(smooth) : 0;
    g.clearRect(0, 0, w, h);
    g.lineCap = "round";
    // drawn straight on the sky like the text beside it, so a dark halo keeps it readable over bright stars
    g.shadowColor = "rgba(0,0,0,0.95)"; g.shadowBlur = 3;
    if (take === "A") {
      const cx = w / 2, cy = h / 2, R = Math.hypot(cx, cy);
      const flow = u ? 3 + u * u * 60 : 0;            // px a second outward; still, the stars hold
      const len = u ? 1.5 + u * 9 : 0;                // streak length
      for (const s of stars) {
        s.r += flow * dt;
        if (s.r > R) { s.r = 1 + rnd() * 3; s.a = rnd() * Math.PI * 2; }
        const ca = Math.cos(s.a), sa = Math.sin(s.a);
        const fade = Math.min(1, 0.35 + s.r / 8) * (u ? 0.7 + 0.3 * u : 0.9);
        g.strokeStyle = `rgba(255,255,255,${fade.toFixed(3)})`;
        if (len < 0.6) {
          g.fillStyle = g.strokeStyle; g.beginPath(); g.arc(cx + ca * s.r, cy + sa * s.r, 0.8, 0, Math.PI * 2); g.fill();
        } else {
          g.lineWidth = 0.9 + u * 0.5;
          const r0 = Math.max(0.5, s.r - len * (0.4 + s.r / R));
          g.beginPath(); g.moveTo(cx + ca * r0, cy + sa * r0); g.lineTo(cx + ca * s.r, cy + sa * s.r); g.stroke();
        }
      }
    } else if (take === "B") {
      // the track; the photon laps it every 2 s; you sit behind or ahead of it by the log of your speed against c
      const y = h / 2, x0 = 4, x1 = w - 4, L = x1 - x0;
      g.strokeStyle = "rgba(255,255,255,0.45)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
      photon = (photon + dt / 2) % 1;
      const px = x0 + photon * L;
      const lead = smooth ? Math.max(-1, Math.min(1, Math.log10(smooth) / 9)) : -1;
      // you: still sits at the start; slower than light trails, faster runs ahead (wrapping round the track)
      const yx = smooth ? x0 + (((photon + lead * 0.45) % 1) + 1) % 1 * L : x0;
      g.strokeStyle = "#fff"; g.lineWidth = 1.2;
      g.beginPath(); g.arc(px, y, 2.6, 0, Math.PI * 2); g.stroke();                 // the photon, open
      g.fillStyle = "#fff"; g.beginPath(); g.arc(yx, y, 2.8, 0, Math.PI * 2); g.fill(); // you, filled
    } else {
      // a 240° arc from 10^-4 × c to 10^12 × c; the tick at 1 × c; the needle and a filled arc to it
      const cx = w / 2, cy = h / 2 + 3, r = 10, a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
      const at = (x: number) => a0 + (a1 - a0) * Math.max(0, Math.min(1, (Math.log10(Math.max(x, 1e-9)) + 4) / 16));
      g.lineWidth = 2;
      g.strokeStyle = "rgba(255,255,255,0.3)"; g.beginPath(); g.arc(cx, cy, r, a0, a1); g.stroke();
      const an = smooth ? at(smooth) : a0;
      if (smooth) { g.strokeStyle = "#fff"; g.beginPath(); g.arc(cx, cy, r, a0, an); g.stroke(); }
      const ac = at(1);
      g.lineWidth = 1; g.strokeStyle = "rgba(255,255,255,0.8)";
      g.beginPath(); g.moveTo(cx + Math.cos(ac) * (r - 4), cy + Math.sin(ac) * (r - 4)); g.lineTo(cx + Math.cos(ac) * (r + 3), cy + Math.sin(ac) * (r + 3)); g.stroke();
      g.lineWidth = 1.4; g.strokeStyle = "#fff";
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(an) * (r - 2), cy + Math.sin(an) * (r - 2)); g.stroke();
    }
  }
}
