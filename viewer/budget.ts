// Issue #28: slower computers draw fewer stars. stars.bin is sorted brightest first, so drawing a shorter run from
// the start of the file leaves out the faintest stars first; every star drawn is still real.
//
// The signal is the GPU time of a frame when the browser has timestamp queries, else the time between frames. The
// browser's frame loop is capped at the display's rate (60 or 120 Hz), so frame intervals cannot show headroom on a
// 60 Hz display: there the count is raised on a probe now and then.
//
// Hysteresis: over budget, the count drops in proportion to a target of 85 % of the budget; it rises by a quarter
// only below 60 % of the budget. Costs grow about linearly with the count, so a rise lands at 60 % x 1.25 = 75 %,
// still under budget, and a drop lands above the rise threshold. Costs are not quite linear (a fixed part per frame,
// and noise), so a rise needs two calm measurements in a row, and a rise the next measurement finds over budget goes
// back to the count before it and doubles the wait before the next rise, up to a minute (a rise that holds halves it again): the count settles instead
// of swinging.

export const FLOOR = 10_000;   // more than every star the eye can see (about 9,000 brighter than magnitude 6.5)

// #100, with the tiles (opts.screen): without a GPU clock, frames that come at the screen's own pace are not late. A
// screen, or a phone saving power, that shows 30 a second gives 33 ms between frames however few stars are drawn, so
// late is a median slower than 50 a second and a quarter slower than the quickest median seen since the page opened,
// as the black holes' governor tells it (blackhole.ts, #87)
export function createDrawBudget(total: number, gpu: boolean, budgetMs?: number, opts: { screen?: boolean } = {}) {
  const budget = budgetMs ?? (gpu ? 12 : 1000 / 60);   // GPU: room left in a 60 fps frame for the rest; frames: 60 fps
  const over = gpu ? 1 : 1.2;   // frame intervals come in display steps, so allow a little before calling it slow
  let limit = total, samples: number[] = [], skip = 0, last = -1e9, raiseWait = gpu ? 1000 : 3000, rose = 0, calm = 0, quickest = Infinity;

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
      quickest = Math.min(quickest, m);
      if (m > budget * over && !(opts.screen && !gpu && m <= quickest * 1.25)) {
        calm = 0;
        if (rose && m < budget * 1.5) set(rose, now);   // the last rise was one too many: undo it
        else if (shown > FLOOR) set(shown * Math.max(0.5, Math.min(0.9, 0.85 * budget / m)), now);
        if (rose) raiseWait = Math.min(raiseWait * 2, 60000);
        rose = 0;
      } else {
        if (rose) raiseWait = Math.max(gpu ? 1000 : 3000, raiseWait / 2);
        rose = 0;
        calm = m < budget * 0.6 || !gpu ? calm + 1 : 0;
        if (limit < total && shown >= limit && now - last > raiseWait && calm >= 2) {
          rose = limit; calm = 0; set(limit * 1.25, now);
        }
      }
      return limit !== before;
    },
  };
}
