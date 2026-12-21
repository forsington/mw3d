// stars.bin for a returning visitor (#29). Browsers' HTTP caches do not keep a 255 MB file (Chromium keeps
// entries up to an eighth of its cache, Firefox up to 50 MB), so the file is kept in Cache Storage and
// revalidated with its ETag: unchanged, the server answers 304 and nothing is downloaded again.
// Any failure (no Cache Storage, quota, private mode) falls back to a plain fetch.
// From a CDN (data.ts) the file's URL names its content, so a kept copy from the same URL is used without asking.
// One entry, whatever the URL: a new file replaces the old copy, and which URL it came from is kept with it.
import { fixed } from "./data";
const NAME = "milkywayatlas-stars", URL_ = "/stars.bin", FROM = "X-Atlas-From";

export async function openStars(url: string): Promise<Response> {
  let cache: Cache | null = null, kept: Response | undefined;
  try {
    caches.delete("mw3d-stars").catch(() => {}); // the site's old name: drop its 255 MB copy
    cache = await caches.open(NAME);
    kept = await cache.match(URL_);
  } catch { cache = null; }
  const from = kept?.headers.get(FROM) ?? URL_;
  if (kept && from === url && fixed(url)) return kept;
  const etag = from === url ? kept?.headers.get("ETag") : null;
  const res = await fetch(url, etag ? { headers: { "If-None-Match": etag } } : undefined);
  if (res.status === 304 && kept) return kept;
  if (!res.ok || !res.body || !cache) return res;
  // keep a copy while the viewer reads the other
  const [mine, theirs] = res.body.tee();
  const headers = new Headers(res.headers);
  headers.set(FROM, url);
  cache.put(URL_, new Response(theirs, { headers })).catch(() => cache!.delete(URL_).catch(() => {}));
  return new Response(mine, { status: res.status, headers: res.headers });
}
