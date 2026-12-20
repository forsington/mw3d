// #60: the speedometer next to "N light-years from the Sun": the speed as a multiple of the speed of light, and a
// glyph of a few stars. Still, they are points; moving, they stream outward as streaks, longer and faster with speed.

const LY_PER_PC = 3.26156;
const SEC_PER_YEAR = 365.25 * 86400;          // light covers 1 ly per year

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
  // #where becomes: the distance text, then the speed, then the glyph
  where.textContent = "";
  const text = document.createElement("span");
  const speed = document.createElement("span"); speed.className = "sp-speed";
  const cv = document.createElement("canvas"); cv.className = "sp-glyph";
  where.append(text, speed, cv);

  const W = 30, H = 22;
  const g = cv.getContext("2d")!;
  const dpr = Math.min(3, devicePixelRatio || 1);
  cv.style.width = `${W}px`; cv.style.height = `${H}px`;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.lineCap = "round";
  // drawn straight on the sky like the text beside it, so a dark halo keeps it readable over bright stars
  g.shadowColor = "rgba(0,0,0,0.95)"; g.shadowBlur = 3;
  g.strokeStyle = g.fillStyle = "#fff";

  const still = matchMedia("(prefers-reduced-motion: reduce)");
  // a few stars at fixed angles, flowing outward at a rate set by the speed
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const N = 22, ang = new Float64Array(N), rad = new Float64Array(N);
  for (let i = 0; i < N; i++) { ang[i] = rnd() * Math.PI * 2; rad[i] = 2 + rnd() * 13; }

  let smooth = 0, shown = -1, frames = 0, have = false, drawn = -1;
  const last = [0, 0, 0];
  // log position of a speed: 0 at 0.01 × c, 1 at 10^12 × c
  const level = (x: number) => Math.max(0, Math.min(1, (Math.log10(Math.max(x, 1e-9)) + 2) / 14));

  function draw(dt: number) {
    const u = smooth ? level(smooth) : 0, flowing = u > 0 && !still.matches;
    // still and nothing moving: the glyph is already drawn
    if (!flowing && drawn === u) return;
    drawn = u;
    const cx = W / 2, cy = H / 2, R = Math.hypot(cx, cy);
    const flow = flowing ? 3 + u * u * 60 : 0;      // px a second outward; still, the stars hold
    const len = u ? 1.5 + u * 9 : 0;                // streak length
    g.clearRect(0, 0, W, H);
    g.lineWidth = 0.9 + u * 0.5;
    for (let i = 0; i < N; i++) {
      rad[i] += flow * dt;
      if (rad[i] > R) { rad[i] = 1 + rnd() * 3; ang[i] = rnd() * Math.PI * 2; }
      const r = rad[i], ca = Math.cos(ang[i]), sa = Math.sin(ang[i]);
      g.globalAlpha = Math.min(1, 0.35 + r / 8) * (u ? 0.7 + 0.3 * u : 0.9);
      g.beginPath();
      if (len < 0.6) { g.arc(cx + ca * r, cy + sa * r, 1, 0, Math.PI * 2); g.fill(); }
      else {
        const r0 = Math.max(0.5, r - len * (0.4 + r / R));
        g.moveTo(cx + ca * r0, cy + sa * r0); g.lineTo(cx + ca * r, cy + sa * r); g.stroke();
      }
    }
    g.globalAlpha = 1;
  }
  draw(0);

  return {
    // the distance text, set whenever it changes
    setText(t: string) { if (text.textContent !== t) text.textContent = t; },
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
      if (++frames % 6 === 0 && smooth !== shown) { shown = smooth; speed.textContent = smooth ? formatC(smooth) : ""; }
      draw(dt);
    },
  };
}
