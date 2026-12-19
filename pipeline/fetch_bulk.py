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

The filters fetch more than the atlas draws (see WHERE below); build_stars.py applies
the final cut. Decisions and their reasons: tickets #2, #3, #8 and #15.
"""
import argparse
import ctypes
import json
import os
import random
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
GAIA_SOURCE_WHERE = """
    phot_g_mean_mag < 14.5 AND (
           (tentative_parallax_bias IS NOT NULL AND parallax - tentative_parallax_bias >= 10 * parallax_error)
        OR (tentative_parallax_bias IS NULL AND parallax >= 10 * parallax_error)
        OR (parallax IS NULL AND astrometry_origin LIKE 'nss%')
        OR phot_g_mean_mag < 8.5
    )
"""

# Every other row brighter than G = 14: the uncertain placements the certainty slider reaches
# (ticket #15), and the rows with no positive parallax, so the build can count what it leaves
# out. A second pass over the same files, so the first fetch stays as it was; no row is in both.
GAIA_SOURCE_UNCERTAIN_WHERE = f"phot_g_mean_mag < 14 AND NOT COALESCE(({GAIA_SOURCE_WHERE}), false)"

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

TABLES = {
    "gaia_source": dict(path="GaiaSource", columns=GAIA_SOURCE_COLUMNS, where=GAIA_SOURCE_WHERE),
    "gaia_source_uncertain": dict(path="GaiaSource", columns=GAIA_SOURCE_COLUMNS, where=GAIA_SOURCE_UNCERTAIN_WHERE),
    "all_source_astrometry": dict(path="All-source/AllSourceAstrometry", columns=ALL_SOURCE_COLUMNS,
                                  where=ALL_SOURCE_WHERE),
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
            con.execute(f"COPY (SELECT {spec['columns']} FROM read_parquet('{url}') WHERE {spec['where']}) "
                        f"TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)")
            rows_kept = con.execute(f"SELECT COUNT(*) FROM read_parquet('{tmp}')").fetchone()[0]
            tmp.rename(final)
            return dict(file=rel_path, rows_in=rows_in, rows_kept=rows_kept, bytes_read=int(bytes_read or 0),
                        seconds=round(time.time() - started, 2), attempts=attempt + 1,
                        fetched=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        except Exception as error:  # network trouble: wait and try again
            last = error
            time.sleep(5 * (attempt + 1))
    raise RuntimeError(f"{rel_path}: {last}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("table", choices=TABLES)
    parser.add_argument("--workers", type=int, default=12, help="files read at once")
    parser.add_argument("--limit", type=int, help="stop after this many files (for timing)")
    args = parser.parse_args()

    out_dir = DATA / args.table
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
    open_database(args.workers)
    started = time.time()
    seen_bytes = read_bytes = rows_in = rows_kept = failures = 0
    with ThreadPoolExecutor(args.workers) as pool, manifest_path.open("a") as manifest:
        futures = {pool.submit(fetch_one, args.table, path, out_dir): size for path, size in todo}
        for count, future in enumerate(as_completed(futures), 1):
            seen_bytes += futures[future]
            try:
                record = future.result()
            except Exception as error:
                failures += 1
                print(f"FAILED {error}", flush=True)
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
                      f"rows {rows_in:,} -> {rows_kept:,}  about {left / 60:.0f} min left", flush=True)
    print(f"finished: {len(todo) - failures} files, {failures} failed, {(time.time() - started) / 60:.1f} min",
          flush=True)
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
