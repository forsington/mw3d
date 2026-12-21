// The large files (stars.bin, star-types.bin, the landing page's film) can come from a CDN, which serves a launch-day
// crowd that one server cannot. The build is given the CDN's address (VITE_DATA_URL) and each file's name there
// (VITE_DATA_FILES, JSON): the name carries a hash of the content, so a copy kept anywhere is never stale and needs no
// revalidating. Without them (dev, or a server that serves its own) every file comes from this site, as before.
// If the CDN fails, the loaders fall back to this site's copy (local()).
const BASE: string = (import.meta.env.VITE_DATA_URL ?? "").replace(/\/$/, "");
const NAMES: Record<string, string> = JSON.parse(import.meta.env.VITE_DATA_FILES || "{}");

/** Where to fetch a data file from: the CDN if this build has it there, else this site. */
export const dataUrl = (name: string) => (BASE && NAMES[name] ? `${BASE}/${NAMES[name]}` : `/${name}`);
/** This site's copy of the file, the fallback when the CDN fails. */
export const local = (name: string) => `/${name}`;
/** The URL names one fixed content (a CDN copy, named by its hash): a kept copy of it is good as it is. */
export const fixed = (url: string) => !url.startsWith("/");
