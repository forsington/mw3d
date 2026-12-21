// #60: the speedometer under "N light-years from the Sun": the speed as a multiple of the speed of light, and a glyph
// of a few stars. Still, they are points; moving, they stream outward as streaks, longer and faster with speed.

const LY_PER_PC = 3.26156;
const SEC_PER_YEAR = 365.25 * 86400;          // light covers 1 ly per year
const STILL = 5e-5;                           // below this it reads 0

// the number and its unit: "0.3" and "× c", "12,000" and "× c", "51" and "million × c"
export function formatC(x: number): [string, string] {
  if (x >= 999.5e9) return [trim(x / 1e12), "trillion × c"];
  if (x >= 999.5e6) return [trim(x / 1e9), "billion × c"];
  if (x >= 999999.5) return [trim(x / 1e6), "million × c"];
  if (x >= 100) return [Math.round(x).toLocaleString("en"), "× c"];
  if (x >= 1) return [x.toFixed(x < 9.95 ? 1 : 0), "× c"];
  if (x < STILL) return ["0", "× c"];
  return [x.toFixed(Math.min(4, Math.ceil(-Math.log10(x)) + 1)), "× c"];
}
const trim = (v: number) => v.toFixed(v < 9.95 ? 1 : 0);

export function createSpeed(where: HTMLElement) {
  // #where becomes a small table: the glyph, then the distance over the speed, each a number and its unit
  where.textContent = "";
  const cell = (cls: string) => { const e = document.createElement("span"); e.className = cls; return e; };
  const cv = document.createElement("canvas"); cv.className = "sp-glyph";
  const dn = cell("sp-n"), du = cell("sp-u"), sn = cell("sp-n"), su = cell("sp-u");
  where.append(cv, dn, du, sn, su);
  const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
  const putSpeed = (x: number) => { const [n, u] = formatC(x); put(sn, n); put(su, u); };
  putSpeed(0);

  const W = 38, H = 38;
  const g = cv.getContext("2d")!;
  const dpr = Math.min(3, devicePixelRatio || 1);
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.lineCap = "round";
  // drawn straight on the sky like the text beside it, so a dark halo keeps it readable over bright stars
  g.shadowColor = "rgba(0,0,0,0.95)"; g.shadowBlur = 3;

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  // a few stars at fixed angles, flowing outward at a rate set by the speed
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const N = 22, ang = new Float64Array(N), rad = new Float64Array(N);
  for (let i = 0; i < N; i++) { ang[i] = i * 2.4 + rnd() * 0.5; rad[i] = 3 + 13 * (((i * 7) % N + rnd()) / N); }
  // each at its own pace, so they never pulse together
  const pace = Float64Array.from({ length: N }, () => 0.65 + rnd() * 0.7);

  // how bright the glyph is this far from its middle: nothing at R, which keeps the halo's blur inside the canvas too
  const R = W / 2 - 2;
  const light = (r: number) => { const t = Math.max(0, Math.min(1, (R - r) / (R * 0.4))); return t * t * (3 - 2 * t) * Math.min(1, 0.3 + r / 7); };

  let smooth = 0, shown = -1, frames = 0, have = false, drawn = -1;
  const last = [0, 0, 0];
  // log position of a speed: 0 at 0.01 × c, 1 at 10^12 × c
  const level = (x: number) => Math.max(0, Math.min(1, (Math.log10(Math.max(x, 1e-9)) + 2) / 14));

  function draw(dt: number) {
    const u = smooth ? level(smooth) : 0, flowing = u > 0 && !still.matches;
    // still and nothing moving: the glyph is already drawn
    if (!flowing && drawn === u) return;
    drawn = u;
    const cx = W / 2, cy = H / 2;
    const flow = flowing ? 3 + u * u * 60 : 0;      // px a second outward; still, the stars hold
    const len = u ? 1.5 + u * 13 : 0;               // streak length
    g.clearRect(0, 0, W, H);
    g.lineWidth = 0.9 + u * 0.5;
    const strength = u ? 0.75 + 0.25 * u : 0.95;
    for (let i = 0; i < N; i++) {
      rad[i] += flow * pace[i] * dt;
      const l = len * (0.4 + Math.min(rad[i], R) / R);
      if (rad[i] - l > R) { rad[i] = 3 + rnd() * 4; ang[i] += 2.4; }
      const r = rad[i], ca = Math.cos(ang[i]), sa = Math.sin(ang[i]);
      g.beginPath();
      if (l < 2.5) {
        g.fillStyle = `rgba(255,255,255,${(strength * light(r)).toFixed(3)})`;
        g.arc(cx + ca * r, cy + sa * r, 1, 0, Math.PI * 2); g.fill();
      } else {
        // a streak has no hard end: it fades in from the middle of the glyph and out before the glyph's edge
        const r0 = Math.max(2.5, r - l), gr = g.createLinearGradient(cx + ca * r0, cy + sa * r0, cx + ca * r, cy + sa * r);
        for (const t of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
          const along = Math.sin(Math.PI * Math.pow(t, 1.4));   // brightest toward the head
          gr.addColorStop(t, `rgba(255,255,255,${(strength * along * light(r0 + (r - r0) * t)).toFixed(3)})`);
        }
        g.strokeStyle = gr;
        g.moveTo(cx + ca * r0, cy + sa * r0); g.lineTo(cx + ca * r, cy + sa * r); g.stroke();
      }
    }
  }
  draw(0);

  return {
    // the distance: its number and what follows it
    setDistance(n: string, unit: string) { put(dn, n); put(du, unit); },
    // once per frame, after the camera has moved: its position in parsecs and the frame time in seconds
    tick(pos: readonly number[], dt: number) {
      if (have && dt > 0) {
        const d = Math.hypot(pos[0] - last[0], pos[1] - last[1], pos[2] - last[2]);
        const x = d * LY_PER_PC / dt * SEC_PER_YEAR;     // light-years a second over light's 1 ly a year
        // smooth over about a quarter second; drop fast to zero when the camera stops
        const k = x < smooth * 0.02 ? 0.5 : 1 - Math.exp(-dt / 0.25);
        smooth += (x - smooth) * k;
        if (smooth < 1e-7) smooth = 0;
      }
      last[0] = pos[0]; last[1] = pos[1]; last[2] = pos[2]; have = true;
      if (++frames % 6 === 0 && smooth !== shown) { shown = smooth; putSpeed(smooth); }
      draw(dt);
    },
  };
}
