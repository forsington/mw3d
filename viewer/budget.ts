// Issue #28: slower computers draw fewer stars. stars.bin is sorted brightest first, so drawing a shorter run from
// the start of the file leaves out the faintest stars first; every star drawn is still real.
//
// The signal is the GPU time of a frame when the browser has timestamp queries, else the time between frames. The
// browser's frame loop is capped at the display's rate (60 or 120 Hz), so frame intervals cannot show headroom on a
// 60 Hz display: there the count is raised on a probe, and a probe that fails waits twice as long before the next.
//
// Hysteresis: over budget, the count drops in proportion to a target of 85 % of the budget; it rises by a quarter
// only below 70 % of the budget. Costs grow about linearly with the count, so a rise lands at 70 % x 1.25 = 87.5 %,
// still under budget, and a drop lands above the rise threshold: the count settles instead of swinging.

export const FLOOR = 10_000;   // more than every star the eye can see (about 9,000 brighter than magnitude 6.5)

export function createDrawBudget(total: number, gpu: boolean, budgetMs?: number) {
  const budget = budgetMs ?? (gpu ? 12 : 1000 / 60);   // GPU: room left in a 60 fps frame for the rest; frames: 60 fps
  const over = gpu ? 1 : 1.2;   // frame intervals come in display steps, so allow a little before calling it slow
  let limit = total, samples: number[] = [], skip = 0, last = -1e9, probeWait = 3000, probing = false;

  function set(n: number, now: number) {
    limit = Math.max(FLOOR, Math.min(total, Math.round(n)));
    samples = []; skip = 6; last = now;   // timings already in flight belong to the old count
  }
  function push(ms: number) {
    if (skip > 0) { skip--; return; }
    samples.push(ms);
  }
  return {
    get limit() { return limit; },
    get budget() { return budget; },
    gpuSample(ms: number) { if (gpu) push(ms); },
    // once a frame: dt the time since the last frame, shown the stars from the file drawn this frame
    frame(now: number, dt: number, shown: number, loading: boolean): boolean {
      if (!gpu) {
        if (loading || dt > 250) return false;   // reading the file, or the tab was hidden
        push(dt);
      }
      if (samples.length < 24 || now - last < 500) return false;
      const s = samples.sort((a, b) => a - b), m = s[s.length >> 1];
      samples = [];
      const before = limit;
      if (m > budget * over) {
        if (shown > FLOOR) set(shown * Math.max(0.5, Math.min(0.9, 0.85 * budget / m)), now);
        if (probing) probeWait = Math.min(probeWait * 2, 60000);
        probing = false;
      } else {
        probing = false;
        if (limit < total && shown >= limit) {
          if (m < budget * 0.7) set(limit * 1.25, now);
          else if (!gpu && now - last > probeWait) { set(limit * 1.25, now); probing = true; }
        }
      }
      return limit !== before;
    },
  };
}
