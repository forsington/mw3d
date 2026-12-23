// &netlog (dev only, no UI): what a visit asks of the tile host, to price a real visitor on R2. Every request for tile data
// (.t .c .m .a .p, index.bin, rows.json, maps.json and the value maps under /values/) is counted per 10 s, split into the
// ones that went to the network and the ones the browser answered from its cache, with their bytes. Moves are marked: a
// flight to a star or a hole, a preset view, flying by hand. Every 10 s and on pagehide the changed buckets and the new
// marks go to /__netlog, which the dev server (vite.config.ts) appends to ~/.cache/mw-netlog/<session>.jsonl.
// viewer/scripts/netlog-summary.mjs reads the file.
//
// So a freeze can be told apart without DevTools (#100, the owner's "the stars are frozen", 2026-12-23), the same log
// carries the page's errors (window error, unhandled rejections; main.ts adds a lost GPU device and the first 20 GPU
// errors) and, once a second, the star pass's heartbeat (main.ts's beat(): frames drawn and submitted, how long the GPU
// has left its queue's last check unanswered, the GPU memory held, the pool's state, the kept picture). A gap in the
// beats is a page that stopped running; a check unanswered for seconds is a GPU that stopped answering.
const TILE_DATA = /\/(tiles\/stars-[0-9a-f]{16}\/(?:[a-z]\/(?:index\.bin|r[0-7]*\.(?:bin|t|c|m|a|p))|rows\.json|maps\.json)|values\/[a-z]+\.bin)$/;
const BUCKET_MS = 10_000, HAND_STILL_MS = 500;
type Kind = "fly" | "view" | "hand";
type Bucket = { t: number; net: number; netBytes: number; cache: number; cacheBytes: number; ext: Record<string, number> };
// a segment: one move and the loading after it, up to the next move's start; segment 0 is the opening, before any move.
// A request belongs to the segment it started in
type Segment = { n: number; kind: Kind | "open"; view?: string; start: number; end?: number; net: number; netBytes: number; cache: number; cacheBytes: number };

export function startNetlog() {
  const t0 = performance.now();
  const session = new Date().toISOString().slice(0, 19).replace(/:/g, "-");
  const buckets = new Map<number, Bucket>(), dirty = new Set<number>();
  const segments: Segment[] = [{ n: 0, kind: "open", start: 0, net: 0, netBytes: 0, cache: 0, cacheBytes: 0 }], dirtySeg = new Set<number>([0]);
  let pendingView: string | undefined;
  let lines: object[] = [{ type: "start", session, at: new Date().toISOString(), url: location.href, ua: navigator.userAgent,
    width: innerWidth, height: innerHeight, dpr: devicePixelRatio }];
  const now = () => Math.round(performance.now() - t0);

  const observer = new PerformanceObserver((list) => {
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      const path = new URL(e.name, location.href).pathname, m = TILE_DATA.exec(path);
      if (!m) continue;
      const i = Math.floor((e.responseEnd - t0) / BUCKET_MS);
      let b = buckets.get(i);
      if (!b) buckets.set(i, b = { t: i * 10, net: 0, netBytes: 0, cache: 0, cacheBytes: 0, ext: {} });
      // transferSize is 0 for an answer from the browser's cache (memory or disk); headers alone (a 304) still count as
      // a request to the host
      let k = segments.length - 1;
      while (k > 0 && segments[k].start > e.startTime - t0) k--;
      const g = segments[k];
      if (e.transferSize > 0) { b.net++; b.netBytes += e.transferSize; g.net++; g.netBytes += e.transferSize; }
      else { b.cache++; b.cacheBytes += e.encodedBodySize; g.cache++; g.cacheBytes += e.encodedBodySize; }
      dirtySeg.add(k);
      const ext = path.endsWith(".json") ? "json" : path.slice(path.lastIndexOf(".") + 1);
      if (e.transferSize > 0) b.ext[ext] = (b.ext[ext] ?? 0) + 1;
      dirty.add(i);
    }
  });
  observer.observe({ type: "resource", buffered: true });
  performance.setResourceTimingBufferSize?.(100_000);

  const send = () => {
    for (const i of dirty) lines.push({ type: "bucket", ...buckets.get(i)! });
    dirty.clear();
    for (const k of dirtySeg) lines.push({ type: "segment", ...segments[k] });
    dirtySeg.clear();
    if (!lines.length) return;
    const body = lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
    if (navigator.sendBeacon(`/__netlog?session=${session}`, new Blob([body], { type: "text/plain" }))) lines = [];
  };
  setInterval(send, BUCKET_MS);
  addEventListener("pagehide", send);

  const mark = (event: string, info: Record<string, unknown> = {}) => {
    lines.push({ type: "mark", ms: now(), event, ...info });
    if (event === "view") pendingView = String(info.view);
  };
  let errors = 0;
  const error = (kind: string, info: Record<string, unknown>) => { if (errors++ < 50) lines.push({ type: "error", ms: now(), kind, ...info }); };
  addEventListener("error", (e) => error("window", { message: String(e.message).slice(0, 300), at: `${e.filename}:${e.lineno}:${e.colno}`, stack: String(e.error?.stack ?? "").slice(0, 600) }));
  addEventListener("unhandledrejection", (e) => error("rejection", { message: String(e.reason?.message ?? e.reason).slice(0, 300), stack: String(e.reason?.stack ?? "").slice(0, 600) }));
  let beatOf: (() => Record<string, unknown>) | null = null;
  setInterval(() => { if (beatOf) { try { lines.push({ type: "beat", ms: now(), ...beatOf() }); } catch (e) { error("beat", { message: String(e).slice(0, 300) }); } } }, 1000);

  // a move starts when the camera starts moving and ends when it stops: a flight or a view when its animation ends,
  // flying by hand once the camera has held still for half a second
  // flying by hand needs a hand: the camera placed at load, before any input, is not a move
  let kind: Kind | null = null, last = [NaN, NaN, NaN], stillSince = 0, touched = false;
  for (const ev of ["pointerdown", "wheel", "keydown", "touchstart"]) addEventListener(ev, () => { touched = true; }, { capture: true, passive: true });
  return {
    session,
    mark,
    error,
    /** What the heartbeat says, once a second (main.ts). */
    beat(f: () => Record<string, unknown>) { beatOf = f; },
    motion(animated: Kind | null, pos: ArrayLike<number>) {
      const t = performance.now(), moved = pos[0] !== last[0] || pos[1] !== last[1] || pos[2] !== last[2];
      const first = Number.isNaN(last[0]);
      last = [pos[0], pos[1], pos[2]];
      if (first) return;
      if (moved) stillSince = t;
      // the frame a flight or a view ends in moves the camera too: that is its end, not flying by hand
      const next: Kind | null = animated ?? (kind === "fly" || kind === "view" ? null
        : touched && (moved || (kind === "hand" && t - stillSince < HAND_STILL_MS)) ? "hand" : null);
      if (next === kind) return;
      if (kind) { mark("end", { kind }); segments[segments.length - 1].end = now(); dirtySeg.add(segments.length - 1); }
      if (next) {
        mark("start", { kind: next });
        segments.push({ n: segments.length, kind: next, start: now(), net: 0, netBytes: 0, cache: 0, cacheBytes: 0,
          ...(next === "view" && pendingView ? { view: pendingView } : {}) });
        dirtySeg.add(segments.length - 1);
        pendingView = undefined;
      }
      kind = next;
    },
  };
}
