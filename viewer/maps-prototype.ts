// PROTOTYPE (#66, throwaway, branch prototype/maps): the maps section, three takes switched by ?maps=A|B|C,
// the floating pill or the [ and ] keys.
//   A  a "Colour by" section inside the Menu, with the legend and the chart under the list
//   B  its own dock button, Maps, opening a panel of its own above it
//   C  a legend box in the top-left corner that is itself the control: pick a map from its title,
//      click a legend row to single that group out, open the chart under it
// Every take: five maps colour the same stars (one byte a star, data/look/maps/*.bin from maps_prototype.py),
// legend rows single a group out, and dragging a box on the colour-brightness chart lights those stars up.

export interface MapsHost {
  setMap(bytes: ArrayBuffer | null): void;
  setColours(t: Float32Array): void;
  closeOthers(): void;
}

type Cat = { label: string; rgb: string; v: number[] };
type MapDef = { key: string; name: string; kind: "cat"; cats: Cat[]; rest: string } |
  { key: string; name: string; kind: "num"; from: string; to: string; lo: string; hi: string; rgb: [string, string] };

// colours that are neither the star colours (blue to orange) nor the distance-error colours (green to red)
const VIOLET = "#8f5cff", TEAL = "#00d9c0", PINK = "#ff3d9e", GOLD = "#ffc81f";
const MAPS: MapDef[] = [
  { key: "type", name: "Star type", kind: "cat", rest: "", cats: [
    { label: "Main sequence", rgb: TEAL, v: [0] }, { label: "Subgiants", rgb: GOLD, v: [1] },
    { label: "Giants", rgb: PINK, v: [2] }, { label: "White dwarfs", rgb: VIOLET, v: [3] }] },
  { key: "distance", name: "Distance", kind: "num", from: "#7a4dff", to: "#ffffff", lo: "33 ly", hi: "33,000 ly", rgb: ["#5b3fd6", "#fff"] },
  { key: "speed", name: "Speed", kind: "num", from: "#00c2ad", to: "#ffffff", lo: "1 km/s", hi: "500 km/s", rgb: ["#0f8f86", "#fff"] },
  { key: "variable", name: "Variable stars", kind: "cat", rest: "Not variable", cats: [
    { label: "Variable", rgb: PINK, v: [0] }, { label: "Possibly variable", rgb: VIOLET, v: [1] }] },
  { key: "binary", name: "Binaries", kind: "cat", rest: "Single, as far as Gaia can tell", cats: [
    { label: "Orbit measured", rgb: TEAL, v: [0] }, { label: "Wobbles like a pair", rgb: GOLD, v: [1] }] },
];

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const norm = (c: number[], L = 1) => { const l = Math.max(lum(c), 1e-4); return c.map((x) => x / l * L); };

export function createMapsPrototype(host: MapsHost) {
  const params = new URLSearchParams(location.search);
  let take = (params.get("maps") ?? "A").toUpperCase();
  if (!"ABC".includes(take)) take = "A";
  const state = { mapMode: 0, mask: 0, selMode: 0, sel: [0, 0, 0, 0] as number[] };
  let current: MapDef | null = null;
  let only: number | null = null;   // a single-out legend row
  let box: [number, number, number, number] | null = null;   // c0, c1, M0, M1
  const cache = new Map<string, ArrayBuffer>();
  let hr: { nx: number; ny: number; c0: number; c1: number; m0: number; m1: number; d: number[] } | null = null;
  fetch("/maps/maps.json").then((r) => r.json()).then((j) => { hr = j.hr; render(); });

  function table(m: MapDef) {
    const t = new Float32Array(256 * 4);
    const set = (i: number, c: number[]) => t.set([c[0], c[1], c[2], 1], i * 4);
    for (let i = 0; i < 256; i++) set(i, norm([0.6, 0.6, 0.6], 0.1));   // the rest: grey, dim
    if (m.kind === "cat") m.cats.forEach((c) => c.v.forEach((v) => set(v, norm(hex(c.rgb)))));
    else {
      const a = hex(m.from), b = hex(m.to);
      for (let i = 0; i < 255; i++) { const k = Math.pow(i / 254, 2.2); set(i, norm(a.map((x, j) => x + (b[j] - x) * k))); }
    }
    return t;
  }
  async function pick(m: MapDef | null) {
    current = m; only = null;
    if (m) {
      host.setColours(table(m));
      let bytes = cache.get(m.key);
      if (!bytes) { bytes = await (await fetch(`/maps/${m.key}.bin`)).arrayBuffer(); cache.set(m.key, bytes); }
      if (current !== m) return;
      host.setMap(bytes);
    } else host.setMap(null);
    sync(); render();
  }
  function sync() {
    state.mapMode = current ? 1 : 0;
    state.selMode = box ? 1 : only !== null ? 2 : 0;
    state.mask = only !== null && current?.kind === "cat" ? current.cats[only].v.reduce((a, v) => a | (1 << v), 0) : 0;
    state.sel = box ? [...box] : [0, 0, 0, 0];
  }

  // ---------- the parts every take uses ----------
  function list(el: HTMLElement) {
    const row = (name: string, m: MapDef | null) => {
      const b = document.createElement("button");
      b.className = "mp-row" + (current === m ? " on" : "");
      b.innerHTML = `<span class="mp-radio"></span>${name}${m ? `<span class="mp-strip">${strip(m)}</span>` : ""}`;
      b.onclick = (e) => { e.stopPropagation(); void pick(m); };
      el.appendChild(b);
    };
    row("Temperature", null);
    MAPS.forEach((m) => row(m.name, m));
  }
  function strip(m: MapDef) {
    if (m.kind === "num") return `<i style="background:linear-gradient(90deg,${m.from},${m.to})"></i>`;
    return m.cats.map((c) => `<i style="background:${c.rgb}"></i>`).join("");
  }
  function legend(el: HTMLElement) {
    if (!current) return;
    const m = current;
    const wrap = document.createElement("div"); wrap.className = "mp-legend";
    if (m.kind === "num") {
      wrap.innerHTML = `<div class="mp-ramp" style="background:linear-gradient(90deg,${m.from},${m.to})"></div><div class="mp-ends"><span>${m.lo}</span><span>${m.hi}</span></div>`;
    } else {
      m.cats.forEach((c, i) => {
        const b = document.createElement("button");
        b.className = "mp-cat" + (only === i ? " on" : only !== null ? " off" : "");
        b.innerHTML = `<i style="background:${c.rgb}"></i>${c.label}`;
        b.title = only === i ? "Show all" : `Only ${c.label.toLowerCase()}`;
        b.onclick = (e) => { e.stopPropagation(); only = only === i ? null : i; box = null; sync(); render(); };
        wrap.appendChild(b);
      });
      if (m.rest) { const s = document.createElement("div"); s.className = "mp-cat rest"; s.innerHTML = `<i></i>${m.rest}`; wrap.appendChild(s); }
    }
    el.appendChild(wrap);
  }
  // the colour-brightness chart: every star by colour (left bluer) and absolute brightness (up brighter)
  function chart(el: HTMLElement) {
    const wrap = document.createElement("div"); wrap.className = "mp-chart";
    const cv = document.createElement("canvas");
    const W = 336, H = 250; cv.width = W * 2; cv.height = H * 2;
    wrap.appendChild(cv);
    const foot = document.createElement("div"); foot.className = "mp-foot";
    foot.innerHTML = `<span>bluer</span><span>${box ? `<button class="mp-clear">Clear</button>` : "Drag over a group"}</span><span>redder</span>`;
    wrap.appendChild(foot);
    foot.querySelector<HTMLButtonElement>(".mp-clear")?.addEventListener("click", (e) => { e.stopPropagation(); box = null; sync(); render(); });
    el.appendChild(wrap);
    const g = cv.getContext("2d")!; g.scale(2, 2);
    const X = (c: number) => hr ? (c - hr.c0) / (hr.c1 - hr.c0) * W : 0;
    const Y = (M: number) => hr ? (M - hr.m0) / (hr.m1 - hr.m0) * H : 0;
    const draw = (b: [number, number, number, number] | null) => {
      g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
      if (!hr) return;
      const cw = W / hr.nx, ch = H / hr.ny;
      for (let y = 0; y < hr.ny; y++) for (let x = 0; x < hr.nx; x++) {
        const v = hr.d[y * hr.nx + x]; if (!v) continue;
        const k = Math.pow(v / 255, 1.4);
        g.fillStyle = `rgba(255,255,255,${(0.08 + 0.92 * k).toFixed(3)})`;
        g.fillRect(x * cw, y * ch, cw + 0.4, ch + 0.4);
      }
      g.font = "10.5px Oxanium, sans-serif"; g.fillStyle = "#8c8c8c";
      g.fillText("Main sequence", X(1.9), Y(7.4)); g.fillText("Giants", X(1.75), Y(-1.6)); g.fillText("White dwarfs", X(-0.45), Y(14.6));
      g.fillText("brighter", 6, 13); g.fillText("fainter", 6, H - 6);
      if (b) {
        g.strokeStyle = "#fff"; g.lineWidth = 1.2; g.setLineDash([4, 3]);
        g.strokeRect(X(b[0]), Y(b[2]), X(b[1]) - X(b[0]), Y(b[3]) - Y(b[2])); g.setLineDash([]);
      }
    };
    draw(box);
    const at = (e: PointerEvent): [number, number] => {
      const r = cv.getBoundingClientRect();
      const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
      return [hr!.c0 + fx * (hr!.c1 - hr!.c0), hr!.m0 + fy * (hr!.m1 - hr!.m0)];
    };
    let start: [number, number] | null = null;
    cv.style.touchAction = "none";
    cv.onpointerdown = (e) => { if (!hr) return; e.stopPropagation(); cv.setPointerCapture(e.pointerId); start = at(e); };
    cv.onpointermove = (e) => {
      if (!start) return;
      const p = at(e);
      box = [Math.min(start[0], p[0]), Math.max(start[0], p[0]), Math.min(start[1], p[1]), Math.max(start[1], p[1])];
      only = null; sync(); draw(box);
    };
    cv.onpointerup = () => {
      if (!start) return; start = null;
      if (box && (box[1] - box[0] < 0.03 || box[3] - box[2] < 0.15)) box = null;   // a tap clears
      sync(); render();
    };
  }

  // ---------- the takes ----------
  const css = document.createElement("style");
  css.textContent = `
  .mp-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 2px; background: none; border: none; color: var(--ink); text-align: left; border-radius: 6px; }
  .mp-row:hover { background: rgba(255,255,255,0.05); }
  .mp-radio { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid rgba(255,255,255,0.45); flex: none; }
  .mp-row.on .mp-radio { border-color: #fff; background: radial-gradient(circle, #fff 0 3px, transparent 3.5px); }
  .mp-strip { margin-left: auto; display: flex; gap: 2px; }
  .mp-strip i { display: block; height: 6px; width: 10px; border-radius: 2px; }
  .mp-strip i:only-child { width: 44px; }
  .mp-legend { margin: 8px 0 2px; display: flex; flex-direction: column; gap: 2px; font-size: 12px; }
  .mp-cat { display: flex; align-items: center; gap: 8px; padding: 3px 2px; background: none; border: none; color: var(--ink); text-align: left; border-radius: 6px; }
  .mp-cat:hover { background: rgba(255,255,255,0.05); }
  .mp-cat i { width: 9px; height: 9px; border-radius: 50%; flex: none; }
  .mp-cat.off { color: var(--dim); } .mp-cat.off i { opacity: 0.35; }
  .mp-cat.rest { color: var(--dim); } .mp-cat.rest i { background: rgba(255,255,255,0.25); }
  .mp-ramp { height: 6px; border-radius: 3px; }
  .mp-ends { display: flex; justify-content: space-between; color: var(--dim); font-size: 11px; margin-top: 3px; }
  .mp-chart { margin-top: 10px; }
  .mp-chart canvas { display: block; width: 100%; height: auto; inset: auto; aspect-ratio: 336 / 250; border-radius: 8px; border: 1px solid var(--line); cursor: crosshair; position: static; }
  .mp-foot { display: flex; justify-content: space-between; color: var(--dim); font-size: 11px; margin-top: 3px; }
  .mp-clear { padding: 0 8px; font-size: 11px; }
  #mpA h4 { margin: 0 0 4px; }
  #mapspanel { padding: 12px 14px; width: 368px; }
  #mapspanel h3, #mpC h3 { margin: 0 0 6px; font-size: 13px; font-weight: 600; }
  #mpC { left: 14px; top: 44px; width: 300px; background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 10px 12px; z-index: 5; max-height: calc(100vh - 170px); overflow-y: auto; }
  #mpC .mp-title { display: flex; align-items: center; gap: 8px; width: 100%; padding: 2px 0; background: none; border: none; color: #fff; font-size: 13px; font-weight: 600; text-align: left; }
  #mpC .mp-title svg { margin-left: auto; color: var(--dim); }
  #mpC .mp-more { margin-top: 6px; padding: 0; background: none; border: none; color: var(--dim); font-size: 12px; }
  #mpC .mp-more:hover { color: #fff; }
  #mpC.closed { width: auto; padding: 6px 10px; }
  #mppill { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 20; display: flex; gap: 2px; padding: 3px; background: rgba(6,6,6,0.9); border: 1px dashed rgba(255,255,255,0.35); border-radius: 999px; font-size: 12px; }
  #mppill span { padding: 3px 8px; color: var(--dim); }
  #mppill button { padding: 3px 10px; border-radius: 999px; background: none; border: none; color: var(--dim); }
  #mppill button.on { color: #000; background: #fff; }
  @media (max-width: 700px) {
    #mpC { left: 8px; right: 8px; width: auto; top: 40px; max-height: 46vh; }
    #mapspanel { width: auto; }
    #mppill { top: 8px; right: 8px; left: auto; transform: none; }
    #mapsbtn { order: 3; }
    .mp-chart canvas { max-height: 30vh; }
  }`;
  document.head.appendChild(css);

  const menu = document.getElementById("menu")!;
  const dock = document.getElementById("dock")!, menuBtn = document.getElementById("menubtn")!;
  const secA = document.createElement("section"); secA.id = "mpA";
  menu.insertBefore(secA, menu.children[2]);   // after Show and Stars
  const btnB = document.createElement("button"); btnB.id = "mapsbtn"; btnB.className = "dbtn"; btnB.title = "Maps";
  btnB.innerHTML = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M3.5 6.5l5.5-2 6 2 5.5-2v13l-5.5 2-6-2-5.5 2z"/><path d="M9 4.5v13M15 6.5v13"/></svg><span>Maps</span>`;
  dock.insertBefore(btnB, menuBtn);
  const panelB = document.createElement("div"); panelB.id = "mapspanel"; panelB.className = "ui panel hidden";
  document.body.appendChild(panelB);
  const boxC = document.createElement("div"); boxC.id = "mpC"; boxC.className = "ui";
  document.body.appendChild(boxC);
  let cOpen = false, cChart = false;

  btnB.onclick = (e) => {
    e.stopPropagation();
    const open = panelB.classList.contains("hidden");
    host.closeOthers();
    panelB.classList.toggle("hidden", !open); btnB.classList.toggle("on", open);
    if (open && !matchMedia("(max-width: 700px)").matches) {
      const r = btnB.getBoundingClientRect(), w = panelB.offsetWidth;
      panelB.style.left = `${Math.max(12, Math.min(innerWidth - 12 - w, r.left + r.width / 2 - w / 2))}px`;
    }
    render();
  };
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (!panelB.contains(t) && !btnB.contains(t)) { panelB.classList.add("hidden"); btnB.classList.remove("on"); }
    if (!boxC.contains(t) && cOpen) { cOpen = false; render(); }
  });
  for (const id of ["menubtn", "placesbtn"]) document.getElementById(id)!.addEventListener("click", () => { panelB.classList.add("hidden"); btnB.classList.remove("on"); });

  function render() {
    secA.style.display = take === "A" ? "" : "none";
    btnB.style.display = take === "B" ? "" : "none";
    if (take !== "B") { panelB.classList.add("hidden"); btnB.classList.remove("on"); }
    boxC.style.display = take === "C" ? "" : "none";
    secA.innerHTML = ""; panelB.innerHTML = ""; boxC.innerHTML = "";
    if (take === "A") {
      secA.innerHTML = `<h4>Colour by</h4>`;
      list(secA); legend(secA); if (current || box) chart(secA);
      else { const d = document.createElement("details"); d.innerHTML = `<summary>Colour and brightness chart</summary>`; d.ontoggle = () => { if (d.open) chart(d); }; secA.appendChild(d); }
    } else if (take === "B") {
      panelB.innerHTML = `<h3>Maps</h3>`;
      list(panelB); legend(panelB); chart(panelB);
    } else {
      boxC.classList.toggle("closed", !cOpen && !current && !box);
      const t = document.createElement("button"); t.className = "mp-title";
      t.innerHTML = `${current ? current.name : "Temperature"}<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M3 4.5l3 3 3-3"/></svg>`;
      t.onclick = (e) => { e.stopPropagation(); cOpen = !cOpen; render(); };
      boxC.appendChild(t);
      if (cOpen) list(boxC);
      legend(boxC);
      if (current || box || cOpen) {
        const more = document.createElement("button"); more.className = "mp-more";
        more.textContent = cChart ? "Hide the chart" : "Colour and brightness chart";
        more.onclick = (e) => { e.stopPropagation(); cChart = !cChart; render(); };
        boxC.appendChild(more);
        if (cChart) chart(boxC);
      }
    }
  }

  // the switcher pill
  const pill = document.createElement("div"); pill.id = "mppill";
  const setTake = (t: string) => {
    take = t; const u = new URL(location.href); u.searchParams.set("maps", t); history.replaceState(null, "", u);
    pill.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.textContent === t)); render();
  };
  pill.innerHTML = `<span>Maps</span>` + "ABC".split("").map((t) => `<button>${t}</button>`).join("");
  pill.querySelectorAll("button").forEach((b) => b.onclick = (e) => { e.stopPropagation(); setTake(b.textContent!); });
  document.body.appendChild(pill);
  addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "[" || e.key === "]") { const i = "ABC".indexOf(take); setTake("ABC"[(i + (e.key === "]" ? 1 : 2)) % 3]); }
  });
  setTake(take);
  // for the screenshots
  (window as unknown as { mapsProto: unknown }).mapsProto = {
    pick: (k: string | null) => pick(MAPS.find((m) => m.key === k) ?? null),
    select: (b: [number, number, number, number] | null) => { box = b; only = null; sync(); render(); },
    only: (i: number | null) => { only = i; box = null; sync(); render(); },
    openC: () => { cOpen = false; cChart = true; render(); },
  };
  return { state };
}
