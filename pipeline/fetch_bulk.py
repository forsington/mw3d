"""Read a Gaia DR4 table from ESA's bulk files without downloading it.

Each bulk file is Parquet, so DuckDB fetches only the columns named here, over HTTPS,
keeps the rows that pass the table's filter and writes them to one local Parquet file.
A file that is already on disk is skipped, so a stopped run resumes where it left off.

    uv run fetch_bulk.py gaia_source                 # the long one
    uv run fetch_bulk.py gaia_source_uncertain       # the rest of G < 14; as long again
    uv run fetch_bulk.py nss_acceleration_astro
    uv run fetch_bulk.py nss_two_body_orbit
    uv run fetch_bulk.py all_source_astrometry       # after `build_stars.py prepare`
    uv run fetch_bulk.py all_source_astrometry_uncertain   # only to top up an earlier fetch
    uv run fetch_bulk.py gaia_source --limit 24      # time the first files
    uv run fetch_bulk.py gaia_source_all --max-output-gb 250 --min-free-gb 150   # 1.4: every brightness
    uv run fetch_bulk.py ap_xp --max-output-gb 60 --min-free-gb 150   # 1.4: the estimate's bounds, and ages
    uv run fetch_bulk.py sample_lmc_smc_members      # the thinned sample's three small tables,
    uv run fetch_bulk.py sample_dr3_neighbourhood    # see build_sample.py
    uv run fetch_bulk.py sample_all_source_astrometry
    uv run fetch_bulk.py lmc_smc_members             # 1.4's layers, every star: see build_layers.py
    uv run fetch_bulk.py layers_all_source_astrometry

The filters fetch more than the atlas draws (see WHERE below); build_stars.py applies
the final cut. Decisions and their reasons: tickets #2, #3, #8, #15, #95 and #99.
"""
import argparse
import ctypes
import json
import os
import random
import shutil
import signal
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.request import urlopen

import duckdb

CDN = "https://cdn.gea.esac.esa.int/Gaia/gdr4"
DATA = Path(__file__).resolve().parent.parent / "data"

GAIA_SOURCE_COLUMNS = """
    source_id, ra, dec, ra_error, dec_error,
    parallax, parallax_error, pmra, pmdec, pmra_error, pmdec_error,
    tentative_parallax_bias, astrometry_origin, astrometric_params, unreliable_astrometry, ruwe,
    pseudocolour,
    phot_g_mean_mag, phot_bp_mean_mag, phot_rp_mean_mag, bp_rp,
    phot_g_mean_flux_over_error, phot_bp_mean_flux_over_error, phot_rp_mean_flux_over_error,
    unreliable_g_photometry, g_photometry_origin, colour_origin, phot_variable_flag,
    radial_velocity, radial_velocity_error,
    teff, ag, ebpminrp
"""

# A superset of ticket #3's cut, so that moving the cut needs no second pass:
#   - parallax (bias-corrected where Gaia gives the bias) at least 10 times its error, G < 14.5
#   - binaries that DR4's known bug left without a parallax; their parallax is in the binary tables
#   - every star brighter than G = 8.5 whatever its parallax, so the Hipparcos merge sees every
#     naked-eye star's Gaia record and ticket #13 can be answered either way
GAIA_SOURCE_ANY_BRIGHTNESS = """
           (tentative_parallax_bias IS NOT NULL AND parallax - tentative_parallax_bias >= 10 * parallax_error)
        OR (tentative_parallax_bias IS NULL AND parallax >= 10 * parallax_error)
        OR (parallax IS NULL AND astrometry_origin LIKE 'nss%')
        OR phot_g_mean_mag < 8.5
"""
GAIA_SOURCE_WHERE = f"""
    phot_g_mean_mag < 14.5 AND ({GAIA_SOURCE_ANY_BRIGHTNESS})
"""

# Every other row brighter than G = 14: the uncertain placements the certainty slider reaches
# (ticket #15), and the rows with no positive parallax, so the build can count what it leaves
# out. A second pass over the same files, so the first fetch stays as it was; no row is in both.
GAIA_SOURCE_UNCERTAIN_WHERE = f"phot_g_mean_mag < 14 AND NOT COALESCE(({GAIA_SOURCE_WHERE}), false)"

# Every brightness, for 1.4 (ticket #95): the stars with a measured placement and the stars a
# distance estimate can place. One pass, in a folder of its own, so the tables above stay as
# they are. A superset again. A row is kept if any of these holds:
#   - it passes the first cut above with the brightness limit taken off
#   - its parallax is positive, before or after the bias is removed
#   - it has a parallax and its bias is in another table (see NEEDS_BIAS below), so the sign of
#     its corrected parallax is not known here
#   - it has DR4's distance estimate, whatever its parallax
# Left out: rows with no parallax and no estimate, and rows whose parallax is not positive and
# that have no estimate. The atlas draws neither.
GAIA_SOURCE_ALL_WHERE = f"""
           ({GAIA_SOURCE_ANY_BRIGHTNESS})
        OR parallax > 0
        OR parallax - tentative_parallax_bias > 0
        OR (tentative_parallax_bias IS NULL AND parallax IS NOT NULL)
        OR distance_gspphot IS NOT NULL
"""

# What 1.4 adds to the columns: DR4's distance estimate, and metallicity with the name of the
# table it was taken from (teff comes from the same one). GaiaSource has neither the
# estimate's lower and upper bounds nor an age: those are in Astrophysical_parameters/ApXp, which
# the table ap_xp below reads.
GAIA_SOURCE_ALL_COLUMNS = GAIA_SOURCE_COLUMNS + ", distance_gspphot, mh, ap_origin"

# The distance estimate's bounds and the ages, for 1.4 (ticket #95), to be joined to
# gaia_source_all on source_id. A row of ApXp is kept if it has any of the values below; about
# one row in a thousand has none. The estimate the bounds belong to is not read again: it is the
# distance_gspphot of gaia_source_all, and lies inside them in every row. A lower and an upper
# bound are the 16 and 84 percent levels; ages are in gigayears. flags_flame is FLAME's flag for
# quality and processing, needed to read its age right. Seven rows in a thousand have no row in
# gaia_source_all; the join leaves those out.
AP_XP_VALUES = """
    distance_gspphot_lower, distance_gspphot_upper,
    age_gspphot, age_gspphot_lower, age_gspphot_upper,
    age_flame, age_flame_lower, age_flame_upper
"""
AP_XP_COLUMNS = f"source_id, {AP_XP_VALUES}, flags_flame"
AP_XP_WHERE = " OR ".join(f"{column.strip()} IS NOT NULL" for column in AP_XP_VALUES.split(","))

NSS_COLUMNS = """
    source_id, solution_type, ra, dec, ra_error, dec_error,
    parallax, parallax_error, pmra, pmdec, pmra_error, pmdec_error
"""

# Rows of gaia_source whose astrometry came from the source-environment or crowded-field
# pipeline have no bias value there. The same star's main single-star solution, in
# all_source_astrometry under the same source_id, has one (ticket #4). build_stars.py lists
# the stars that need it; only their rows are kept.
NEEDS_BIAS = DATA / "build" / "needs_bias.parquet"
ALL_SOURCE_WHERE = f"source_id IN (SELECT source_id FROM read_parquet('{NEEDS_BIAS}'))"
# The same for stars that need a bias value and are not in data/all_source_astrometry yet: the
# rows gaia_source_uncertain added after the first fetch (ticket #15).
NEEDS_BIAS_UNCERTAIN = DATA / "build" / "needs_bias_uncertain.parquet"
ALL_SOURCE_UNCERTAIN_WHERE = f"source_id IN (SELECT source_id FROM read_parquet('{NEEDS_BIAS_UNCERTAIN}'))"
ALL_SOURCE_COLUMNS = "source_id, tentative_parallax_bias, parallax, parallax_error"

# The thinned sample (ticket #99, build_sample.py) keeps the stars whose source_id is a multiple of
# this prime: one star in 53, about 16 million. ESA's archive can apply the same rule, as
# MOD(source_id, 53) = 0. Its tables go under the sample's own folder:
#   - who is a member of the Magellanic Clouds, by Gaia's own list
#   - which DR3 star each DR4 star is, to look it up in catalogues made from DR3
#   - the bias of the stars that have none in gaia_source, as ALL_SOURCE_WHERE above; build_sample.py lists them
THIN = 53
SAMPLE = "sample-1.4"
SAMPLE_NEEDS_BIAS = DATA / SAMPLE / "work" / "needs_bias.parquet"
THINNED = f"source_id % {THIN} = 0"

# The full build of 1.4's two layers (build_layers.py) needs the same two small tables for every
# star, not one in 53:
#   - Gaia's whole list of Magellanic Cloud members (about 24 million rows, 4 GB read)
#   - the bias of every star that has none in gaia_source_all. build_layers.py lists them, sorted;
#     the list is about 90 million stars, too many to look up whole for every file, so each file
#     is matched against the part of the list between its own smallest and largest source_id
#     (ID_RANGE: the file's statistics give them)
LAYERS = "layers-1.4"
LAYERS_NEEDS_BIAS = DATA / LAYERS / "inputs" / "needs_bias.parquet"
ID_RANGE = "{lo} AND {hi}"

TABLES = {
    "gaia_source": dict(path="GaiaSource", columns=GAIA_SOURCE_COLUMNS, where=GAIA_SOURCE_WHERE),
    "gaia_source_uncertain": dict(path="GaiaSource", columns=GAIA_SOURCE_COLUMNS, where=GAIA_SOURCE_UNCERTAIN_WHERE),
    "gaia_source_all": dict(path="GaiaSource", columns=GAIA_SOURCE_ALL_COLUMNS, where=GAIA_SOURCE_ALL_WHERE),
    "ap_xp": dict(path="Astrophysical_parameters/ApXp", columns=AP_XP_COLUMNS, where=AP_XP_WHERE),
    "sample_lmc_smc_members": dict(path="Performance_verification/LmcSmcMembers", folder=f"{SAMPLE}/fetched/lmc_smc_members",
                                   columns="source_id, probability_lmc, probability_smc", where=THINNED),
    "sample_dr3_neighbourhood": dict(path="Cross_match/Dr3Neighbourhood", folder=f"{SAMPLE}/fetched/dr3_neighbourhood",
                                     columns="source_id, dr3_source_id, angular_distance, magnitude_difference, "
                                             "proper_motion_propagation, probable_match", where=THINNED),
    "sample_all_source_astrometry": dict(path="All-source/AllSourceAstrometry", folder=f"{SAMPLE}/fetched/all_source_astrometry",
                                         columns=ALL_SOURCE_COLUMNS,
                                         where=f"source_id IN (SELECT source_id FROM read_parquet('{SAMPLE_NEEDS_BIAS}'))"),
    "all_source_astrometry": dict(path="All-source/AllSourceAstrometry", columns=ALL_SOURCE_COLUMNS,
                                  where=ALL_SOURCE_WHERE),
    "lmc_smc_members": dict(path="Performance_verification/LmcSmcMembers", columns="source_id, probability_lmc, probability_smc",
                            where="true"),
    "layers_all_source_astrometry": dict(
        path="All-source/AllSourceAstrometry", folder=f"{LAYERS}/inputs/all_source_astrometry", columns=ALL_SOURCE_COLUMNS,
        where=f"""tentative_parallax_bias IS NOT NULL AND source_id BETWEEN {ID_RANGE}
                  AND source_id IN (SELECT source_id FROM read_parquet('{LAYERS_NEEDS_BIAS}') WHERE source_id BETWEEN {ID_RANGE})""",
        id_range=True),
    "all_source_astrometry_uncertain": dict(path="All-source/AllSourceAstrometry", columns=ALL_SOURCE_COLUMNS,
                                            where=ALL_SOURCE_UNCERTAIN_WHERE),
    "nss_acceleration_astro": dict(path="Non-single_stars/NssAccelerationAstro", columns=NSS_COLUMNS,
                                   where="parallax IS NOT NULL"),
    "nss_two_body_orbit": dict(path="Non-single_stars/NssTwoBodyOrbit", columns=NSS_COLUMNS,
                               where="parallax IS NOT NULL"),
}

MEMORY_LIMIT = "4GB"            # DuckDB's own working memory, all readers together
FOOTPRINT_CAP = 8 * 1024 ** 3   # the run stops itself if the process holds more than this

local = threading.local()
database = None


def open_database(workers):
    """One DuckDB instance for all readers, so one memory limit covers them all.

    DuckDB keeps every byte it reads from a remote file in memory by default (its external
    file cache), up to 80 percent of the machine's RAM per instance. This run reads each
    file once, so the cache buys nothing and is switched off. Left on, the first run of
    this script held 41 GB after 40 GB read and pushed the Mac out of memory.
    """
    global database
    database = duckdb.connect()
    database.execute("INSTALL httpfs")
    database.execute("LOAD httpfs")
    database.execute("SET enable_external_file_cache = false")
    database.execute(f"SET memory_limit = '{MEMORY_LIMIT}'")
    database.execute(f"SET threads = {max(4, workers)}")
    database.execute("SET http_retries = 8")
    database.execute("SET http_retry_wait_ms = 1000")
    database.execute("SET http_timeout = 300")
    database.execute("SET enable_progress_bar = false")


def connection():
    """One cursor per worker thread, on the shared instance."""
    if not hasattr(local, "con"):
        local.con = database.cursor()
    return local.con


def footprint_bytes():
    """Memory this process holds, counting what macOS has compressed or swapped out.

    Resident size misses exactly the memory that caused trouble: at 41 GB held, the
    resident size was 1.4 GB. macOS only; elsewhere returns 0 and the check is off.
    """
    try:
        info = (ctypes.c_uint8 * 1024)()
        if ctypes.CDLL("/usr/lib/libproc.dylib").proc_pid_rusage(os.getpid(), 2, ctypes.byref(info)) != 0:
            return 0
        return int.from_bytes(bytes(info[72:80]), "little")    # rusage_info_v2.ri_phys_footprint
    except OSError:
        return 0


class DiskGuard:
    """Stops the run before the table's folder passes a size or the disk runs low.

    Asked each time a reader is about to start a file. What a file adds is some of its columns
    and rows, so never more than the file's own size: a file being read counts at its full size
    until it is done. That makes the stop a few GB early at most, and never late.
    """

    def __init__(self, out_dir, max_output=None, min_free=None):
        self.out_dir, self.max_output, self.min_free = out_dir, max_output, min_free
        self.lock = threading.Lock()
        self.being_read = 0     # bytes: the bulk files the readers are on now
        self.reason = None      # why the run is stopping; once set, no file starts

    def on_disk(self):
        """Bytes the table's folder takes on disk now, half-written files included.

        Counted in allocated blocks, not file lengths: on APFS a file DuckDB has just written
        takes up to a tenth more than its length for a while.
        """
        total = 0
        for entry in os.scandir(self.out_dir):
            try:
                found = entry.stat()
            except FileNotFoundError:   # a reader renamed it meanwhile; it still counts in being_read
                continue
            total += max(found.st_size, found.st_blocks * 512)
        return total

    def free(self):
        return shutil.disk_usage(self.out_dir).free

    def stop(self, reason):
        if self.reason is None:
            self.reason = reason

    def start(self, size):
        """True if a reader may start a bulk file of this size."""
        with self.lock:
            if self.reason is None:
                could_add = self.being_read + size
                on_disk, free = self.on_disk(), self.free()
                if self.max_output is not None and on_disk + could_add > self.max_output:
                    self.stop(f"{self.out_dir.name} holds {on_disk / 1e9:.2f} GB, and the files being read with the "
                              f"next one could add {could_add / 1e9:.2f} GB: past the limit of "
                              f"{self.max_output / 1e9:.2f} GB")
                elif self.min_free is not None and free - could_add < self.min_free:
                    self.stop(f"the disk has {free / 1e9:.2f} GB free, and the files being read with the next one "
                              f"could take {could_add / 1e9:.2f} GB: under the floor of {self.min_free / 1e9:.2f} GB")
            if self.reason is not None:
                return False
            self.being_read += size
            return True

    def done(self, size):
        with self.lock:
            self.being_read -= size


def file_list(table):
    """ESA's own list of the table's files: (relative path, size in bytes)."""
    text = urlopen(f"{CDN}/{TABLES[table]['path']}/_data_file_sizes.txt", timeout=120).read().decode()
    files = []
    for line in text.splitlines():
        if line.strip():
            path, size = line.split()
            files.append((path.removeprefix("./"), int(size)))
    return text, files


def fetch_one(table, rel_path, out_dir):
    """Read one bulk file, write the kept rows. Returns a manifest record."""
    spec = TABLES[table]
    url = f"{CDN}/{spec['path']}/{rel_path}"
    stem = Path(rel_path).stem
    final, tmp = out_dir / f"{stem}.parquet", out_dir / f"{stem}.parquet.tmp"
    columns = [c.strip() for c in spec["columns"].split(",")]
    con = connection()
    started = time.time()
    for attempt in range(5):
        try:
            rows_in = con.execute(f"SELECT num_rows FROM parquet_file_metadata('{url}')").fetchone()[0]
            wanted = ", ".join(f"'{c}'" for c in columns)
            bytes_read = con.execute(
                f"SELECT SUM(total_compressed_size) FROM parquet_metadata('{url}') "
                f"WHERE path_in_schema IN ({wanted})").fetchone()[0]
            where = spec["where"]
            if spec.get("id_range"):     # the file's own smallest and largest source_id, from its statistics
                lo, hi = con.execute(f"SELECT MIN(CAST(stats_min AS BIGINT)), MAX(CAST(stats_max AS BIGINT)) "
                                     f"FROM parquet_metadata('{url}') WHERE path_in_schema = 'source_id'").fetchone()
                where = where.format(lo=int(lo), hi=int(hi))
            con.execute(f"COPY (SELECT {spec['columns']} FROM read_parquet('{url}') WHERE {where}) "
                        f"TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)")
            rows_kept = con.execute(f"SELECT COUNT(*) FROM read_parquet('{tmp}')").fetchone()[0]
            tmp.rename(final)
            return dict(file=rel_path, rows_in=rows_in, rows_kept=rows_kept, bytes_read=int(bytes_read or 0),
                        bytes_kept=final.stat().st_size,
                        seconds=round(time.time() - started, 2), attempts=attempt + 1,
                        fetched=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        except Exception as error:  # network trouble: wait and try again
            last = error
            time.sleep(5 * (attempt + 1))
    tmp.unlink(missing_ok=True)
    raise RuntimeError(f"{rel_path}: {last}")


def fetch_if_room(guard, table, rel_path, size, out_dir):
    """fetch_one, unless the run is stopping: then the file is not started and this returns None."""
    if not guard.start(size):
        return None
    try:
        return fetch_one(table, rel_path, out_dir)
    finally:
        guard.done(size)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("table", choices=TABLES)
    parser.add_argument("--workers", type=int, default=12, help="files read at once")
    parser.add_argument("--limit", type=int, help="stop after this many files (for timing)")
    parser.add_argument("--max-output-gb", type=float, help="stop before the table's folder holds more than this")
    parser.add_argument("--min-free-gb", type=float, help="stop before the disk has less than this free")
    args = parser.parse_args()

    out_dir = DATA / TABLES[args.table].get("folder", args.table)    # a table's own folder, unless it names another
    out_dir.mkdir(parents=True, exist_ok=True)
    listing, files = file_list(args.table)
    (out_dir / "_data_file_sizes.txt").write_text(listing)
    total_bytes = sum(size for _, size in files)

    manifest_path = out_dir / "_manifest.jsonl"
    done = set()
    if manifest_path.exists():
        for line in manifest_path.read_text().splitlines():
            record = json.loads(line)
            if (out_dir / f"{Path(record['file']).stem}.parquet").exists():
                done.add(record["file"])
    todo = [(path, size) for path, size in files if path not in done]
    random.Random(4).shuffle(todo)          # mixed sizes, so the projection is honest from the start
    if args.limit:
        todo = todo[:args.limit]
    todo_bytes = sum(size for _, size in todo)
    print(f"{args.table}: {len(files)} files, {total_bytes / 1e9:.1f} GB in the repository; "
          f"{len(done)} done, {len(todo)} to read ({todo_bytes / 1e9:.1f} GB)", flush=True)

    for leftover in out_dir.glob("*.parquet.tmp"):     # half-written files from a stopped run
        leftover.unlink()
    guard = DiskGuard(out_dir, None if args.max_output_gb is None else args.max_output_gb * 1e9,
                      None if args.min_free_gb is None else args.min_free_gb * 1e9)
    limit = "no limit" if args.max_output_gb is None else f"limit {args.max_output_gb:g} GB"
    floor = "no floor" if args.min_free_gb is None else f"floor {args.min_free_gb:g} GB"
    print(f"{out_dir.name} holds {guard.on_disk() / 1e9:.2f} GB ({limit}); "
          f"the disk has {guard.free() / 1e9:.2f} GB free ({floor})", flush=True)
    for asked in (signal.SIGTERM, signal.SIGINT):       # `kill`, or Ctrl-C: the files being read are finished first
        signal.signal(asked, lambda *_: guard.stop("it was asked to stop"))
    open_database(args.workers)
    started = time.time()
    seen_bytes = read_bytes = rows_in = rows_kept = failures = count = 0
    with ThreadPoolExecutor(args.workers) as pool, manifest_path.open("a") as manifest:
        futures = {pool.submit(fetch_if_room, guard, args.table, path, size, out_dir): size for path, size in todo}
        for future in as_completed(futures):
            try:
                record = future.result()
            except Exception as error:
                record = error
            if record is None:      # not started: the run is stopping
                continue
            count += 1
            seen_bytes += futures[future]
            if isinstance(record, Exception):
                failures += 1
                print(f"FAILED {record}", flush=True)
                continue
            manifest.write(json.dumps(record) + "\n")
            manifest.flush()
            read_bytes += record["bytes_read"]
            rows_in += record["rows_in"]
            rows_kept += record["rows_kept"]
            held = footprint_bytes()
            if held > FOOTPRINT_CAP:
                print(f"STOPPED: this process holds {held / 1e9:.1f} GB, over the cap of "
                      f"{FOOTPRINT_CAP / 1e9:.1f} GB. Finished files are kept; rerun to resume.", flush=True)
                os._exit(2)
            if count % 10 == 0 or count == len(todo):
                elapsed = time.time() - started
                left = (todo_bytes - seen_bytes) / (seen_bytes / elapsed) if seen_bytes else 0
                print(f"{count}/{len(todo)} files  {elapsed / 60:6.1f} min  read {read_bytes / 1e9:7.2f} GB "
                      f"at {read_bytes / 1e6 / elapsed:5.1f} MB/s  holding {held / 1e9:4.1f} GB  "
                      f"rows {rows_in:,} -> {rows_kept:,}  on disk {guard.on_disk() / 1e9:.2f} GB, "
                      f"{guard.free() / 1e9:.1f} GB free  about {left / 60:.0f} min left", flush=True)
    minutes = (time.time() - started) / 60
    if guard.reason:
        print(f"STOPPED: {guard.reason}. {count - failures} files done in {minutes:.1f} min, {failures} failed, "
              f"{len(todo) - count} not started. Finished files are kept; run it again to resume.", flush=True)
        sys.exit(3)
    print(f"finished: {len(todo) - failures} files, {failures} failed, {minutes:.1f} min; "
          f"{out_dir.name} holds {guard.on_disk() / 1e9:.2f} GB", flush=True)
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
