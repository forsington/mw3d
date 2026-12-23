// #119: how many stars are in view, and how many there are in all at the distance error set now. The splat pass counts
// the stars in view on the GPU as it draws them (SPLAT in main.ts); main.ts reads the count back a few times a second.
// In all is the drawn run of the file at the distance error set, the menu's count. Where it sits is the owner's pick,
// shown three ways for now: ?count=a, b or c

const TIP = "Stars with their centre on the screen, of all the stars drawn at the distance error set in the menu. The faint ones count too: together they are the Milky Way's glow.";
// as the menu writes star counts: millions with two decimals, smaller counts in full
const split = (n: number): [string, string] => n >= 1e6 ? [(n / 1e6).toFixed(2), "million "] : [n.toLocaleString("en-US"), ""];

export function createCount(where: HTMLElement) {
  const at = ({ a: "a", b: "b", c: "c" } as Record<string, string>)[new URLSearchParams(location.search).get("count") ?? ""] ?? "a";
  const cell = (cls: string, text = "") => { const e = document.createElement("span"); e.className = cls; e.textContent = text; return e; };
  const put = (e: HTMLElement, t: string) => { if (e.textContent !== t) e.textContent = t; };
  let show: (inView: number, all: number) => void;
  if (at === "a") {
    // a: two more rows under the distance and the speed, the numbers in their column
    const vn = cell("sp-n ct"), vu = cell("sp-u ct"), an = cell("sp-n ct"), au = cell("sp-u ct");
    vn.classList.add("ct-top"); vu.classList.add("ct-top");
    for (const e of [vn, vu, an, au]) e.title = TIP;
    where.append(vn, vu, an, au);
    show = (v, a) => {
      const [n1, u1] = split(v), [n2, u2] = split(a);
      put(vn, n1); put(vu, `${u1}stars in view`); put(an, n2); put(au, `${u2}in all`);
    };
  } else {
    // b: at the bottom right, by the dock; c: at the top right
    const box = document.createElement("div"); box.id = "count"; box.className = `ui at-${at}`; box.title = TIP;
    const view = cell("ct-view"), all = cell("ct-all");
    box.append(view, all);
    document.body.append(box);
    show = (v, a) => {
      const [n1, u1] = split(v), [n2, u2] = split(a);
      put(view, `${n1} ${u1}stars in view`); put(all, `${n2} ${u2}in all`);
    };
  }
  return { show };
}
