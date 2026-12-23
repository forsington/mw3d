#!/usr/bin/env node
// What one visit asked of the tile host, from a &netlog file (netlog.ts; the dev server writes ~/.cache/mw-netlog/*.jsonl):
// totals, requests and MB per minute, per move, the busiest minute, and what R2 charges for it.
// Usage: node viewer/scripts/netlog-summary.mjs <file.jsonl>   (no file: the newest in ~/.cache/mw-netlog)
import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// R2 Class B (reads): $0.36 a million, the first 10 million a month free; egress is free
const PER_MILLION = 0.36, FREE = 10_000_000, VISITORS = 10_000;

let file = process.argv[2];
if (!file) {
  const dir = join(homedir(), ".cache/mw-netlog");
  file = readdirSync(dir).filter((f) => f.endsWith(".jsonl")).map((f) => join(dir, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  if (!file) { console.error("no netlog files in " + dir); process.exit(1); }
}
const lines = readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
// buckets and segments are sent again whenever they change: the last copy of each counts
const buckets = new Map(), segments = new Map();
let start = null, lastMs = 0;
for (const l of lines) {
  if (l.type === "start") start = l;
  else if (l.type === "bucket") { buckets.set(l.t, l); lastMs = Math.max(lastMs, l.t * 1000 + 10_000); }
  else if (l.type === "segment") segments.set(l.n, l);
  else if (l.type === "mark") lastMs = Math.max(lastMs, l.ms);
}
const B = [...buckets.values()].sort((a, b) => a.t - b.t);
const sum = (xs, k) => xs.reduce((a, x) => a + (x[k] ?? 0), 0);
const mb = (b) => (b / 1e6).toFixed(1);
const minutes = Math.max(lastMs / 60_000, 1 / 6);

const net = sum(B, "net"), netBytes = sum(B, "netBytes"), cache = sum(B, "cache"), cacheBytes = sum(B, "cacheBytes");
const ext = {};
for (const b of B) for (const [k, v] of Object.entries(b.ext ?? {})) ext[k] = (ext[k] ?? 0) + v;
console.log(`${file}`);
if (start) console.log(`session ${start.session}, ${start.width}x${start.height} @${start.dpr}x, ${start.url}`);
console.log(`length ${minutes.toFixed(1)} min\n`);
console.log(`to the host:      ${net} requests, ${mb(netBytes)} MB  (${Object.entries(ext).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(", ")})`);
console.log(`from the cache:   ${cache} requests, ${mb(cacheBytes)} MB`);
console.log(`per minute:       ${(net / minutes).toFixed(0)} requests, ${mb(netBytes / minutes)} MB to the host\n`);

console.log("minute  requests      MB  cached");
const perMin = new Map();
for (const b of B) {
  const m = Math.floor(b.t / 60), p = perMin.get(m) ?? { net: 0, netBytes: 0, cache: 0 };
  p.net += b.net; p.netBytes += b.netBytes; p.cache += b.cache; perMin.set(m, p);
}
let peak = null;
for (const [m, p] of [...perMin].sort((a, b) => a[0] - b[0])) {
  console.log(`${String(m).padStart(6)}  ${String(p.net).padStart(8)}  ${mb(p.netBytes).padStart(6)}  ${String(p.cache).padStart(6)}`);
  if (!peak || p.net > peak[1].net) peak = [m, p];
}
if (peak) console.log(`peak: minute ${peak[0]}, ${peak[1].net} requests, ${mb(peak[1].netBytes)} MB\n`);

console.log("move              start   length  requests      MB  cached   (a move counts until the next one starts)");
for (const g of [...segments.values()].sort((a, b) => a.n - b.n)) {
  const name = g.kind === "view" && g.view ? `view ${g.view}` : g.kind === "open" ? "opening" : g.kind === "fly" ? "flight" : "by hand";
  const len = g.end != null ? `${((g.end - g.start) / 1000).toFixed(1)} s` : "";
  console.log(`${name.padEnd(16)} ${`${(g.start / 1000).toFixed(0)} s`.padStart(6)}  ${len.padStart(7)}  ${String(g.net).padStart(8)}  ${mb(g.netBytes).padStart(6)}  ${String(g.cache).padStart(6)}`);
}

const usd = (x) => `$${x.toFixed(x < 0.01 ? 5 : 2)}`;
const all = net * VISITORS;
console.log(`\nR2 (Class B, $${PER_MILLION} a million, ${FREE / 1e6}M a month free; every request to the host counted as one R2 read):`);
console.log(`  one visitor like this:   ${net} requests, ${usd(net * PER_MILLION / 1e6)} past the free tier`);
console.log(`  ${VISITORS.toLocaleString("en")} of them:        ${(all / 1e6).toFixed(1)}M requests, ${usd(Math.max(0, all - FREE) * PER_MILLION / 1e6)} in a month (after the free 10M)`);
