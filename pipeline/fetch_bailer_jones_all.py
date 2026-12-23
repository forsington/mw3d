"""Every photogeometric distance of Bailer-Jones et al. 2021, keyed by the atlas's Gaia DR4 stars
(ticket #105; the choice of catalogue is ticket #99).

    caffeinate -i uv run fetch_bailer_jones_all.py                   # every step; a rerun resumes
    uv run fetch_bailer_jones_all.py --limit-parts 1                 # time and size the first part, then stop
    uv run fetch_bailer_jones_all.py check                           # the checks again, on what is there

Writes only inside data/bailer_jones/. Stops itself before that folder holds more than 28 GB or the
disk has less than 150 GB free (fetch_bulk.DiskGuard), and when the first part of the dump projects
past 28 GB. Ctrl-C or `kill` finishes the piece at hand and stops; run it again to go on.

Where the catalogue comes from. GAVO publishes it (gedr3dist.main) and offers the whole table as
one gzipped CSV, 53.5 GB, for uses that need most of its rows: the "full table dump" of
https://dc.g-vo.org/tableinfo/gedr3dist.main, whose download page suggests `curl -C -` to resume.
That file is read here as a stream, in HTTP ranges, and never kept: only the columns the atlas uses
are written. ESA's bulk download server has no copy, and its archive caps a query without an
account at 50,000 rows; drawing 1.35 billion rows through TAP is what the dump exists to avoid.
The catalogue is CC BY 4.0.

What is kept: the rows with a photogeometric distance (r_med_photogeo), with its 16 and 84
percent levels (r_lo_photogeo, r_hi_photogeo) and the catalogue's flag. The geometric distances
are not kept, and a star without a photogeometric distance is left out.

From DR3 to DR4. The catalogue was made from Gaia EDR3 and is keyed by DR3 numbers. A DR4 star
takes the row of its probable match in DR4's own table of DR3 neighbours (Cross_match/
Dr3Neighbourhood, probable_match), of which a DR4 star has one or none, as in the sample
(fetch_bailer_jones.py). Most matches keep their number, so only the exceptions are kept: the atlas
stars whose probable match is another DR3 star, or none. Two DR4 stars with the same probable match
both take its row.

The steps, each resumable, in data/bailer_jones/_work/ while they run:
1. match   For each sky region, DR4's Dr3Neighbourhood file is read from ESA's bulk server as a
           stream (three of its columns), held against the atlas's stars of the region
           (data/gaia_source_all), and the exceptions are written: _work/match/<region>.parquet,
           (source_id, dr3_source_id), dr3_source_id empty where there is no probable match.
2. dump    The dump, part by part (4 GiB of CSV each). Each row with a photogeometric distance
           goes to the bucket of the sky its number falls in, and, if that DR3 star is the probable
           match of an atlas star with another number, once more under that star's number.
           _work/dump/b<bucket>/p<part>.parquet. A part done is in _manifest_dump.jsonl; the
           gzip stream's index (indexed_gzip, every 256 MB) lets a rerun start at the next part
           without reading the file from the start.
3. key     For each bucket: the rows of atlas stars, the DR3 rows of stars whose probable match
           is another dropped, written one file per file of gaia_source_all. The bucket's step-2
           files are deleted as it is done, so the folder never holds both steps whole.
4. check   The counts against the catalogue's published ones, every sample star against
           data/sample-1.4/work/bailer_jones.parquet, the share of atlas stars with a distance by G,
           leftovers, size and free disk: _check.json. If it passes, _work/ is removed.

The layout, and why. data/bailer_jones/<name>.parquet holds the rows of the atlas stars in
data/gaia_source_all/<name>.parquet, under the same name, sorted by source_id:

    source_id        BIGINT   the DR4 star's
    r_med_photogeo   FLOAT    photogeometric distance, pc: the median of the posterior
    r_lo_photogeo    FLOAT    its 16 percent level, pc
    r_hi_photogeo    FLOAT    its 84 percent level, pc
    flag             VARCHAR  the catalogue's flag, as published

gaia_source_all is split by sky region into files whose ranges of source_id do not overlap, so a
join of the two is a join of two small sorted files at a time, one pair after another, and a
build that reads one file of stars finds its distances by name, without an index or a scan.
Every file of gaia_source_all has one here, empty where no star of it has a distance.
"""
import argparse
import io
import json
import os
import re
import shutil
import signal
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import duckdb
import indexed_gzip
import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.csv
import pyarrow.parquet as pq

import fetch_bulk
from fetch_bailer_jones import CLIENT
from fetch_bulk import CDN, DATA, THIN, DiskGuard

DUMP = "http://vo.ari.uni-heidelberg.de/gedr3dist/gedr3dist.dump.gz"
NEIGHBOURHOOD = f"{CDN}/Cross_match/Dr3Neighbourhood"
OUT = DATA / "bailer_jones"
WORK = OUT / "_work"
TMP = OUT / "_tmp"            # DuckDB's spill, removed at the end of a run
STARS = DATA / "gaia_source_all"
SAMPLE_ROWS = DATA / "sample-1.4" / "work" / "bailer_jones.parquet"

# The catalogue's own counts (Bailer-Jones et al. 2021, AJ 161, 147, and the authors' page):
# every EDR3 source with a parallax has a geometric distance; these many also a photogeometric one.
PUBLISHED_GEO = 1_467_744_818
PUBLISHED_PHOTOGEO = 1_346_621_631

HEADER = b"source_id,r_med_geo,r_lo_geo,r_hi_geo,r_med_photogeo,r_lo_photogeo,r_hi_photogeo,flag"
KEPT = ["source_id", "r_med_photogeo", "r_lo_photogeo", "r_hi_photogeo", "flag"]
VALUES = KEPT[1:4]
CSV_READ = pa.csv.ReadOptions(column_names=HEADER.decode().split(","), block_size=16 << 20)
CSV_CONVERT = pa.csv.ConvertOptions(column_types={"source_id": pa.int64(), "flag": pa.string()}
                                    | {name: pa.float32() for name in VALUES},
                                    include_columns=KEPT)
PART_BYTES = 4 << 30          # CSV bytes a part of the dump: about 40 million lines
BLOCK = 64 << 20              # CSV bytes read at a time
INDEX_SPACING = 256 << 20     # the gzip index: a point every this many CSV bytes
BUCKETS = 64                  # buckets of the sky in step 2, about 24 million atlas stars each
LIMIT_GB, FLOOR_GB = 28, 150


def say(text):
    print(f"{time.strftime('%H:%M:%S')}  {text}", flush=True)


class FolderGuard(DiskGuard):
    """fetch_bulk's guard, counting the whole folder: this one has subfolders."""

    def on_disk(self):
        total = 0
        for root, _, files in os.walk(self.out_dir):
            for name in files:
                try:
                    found = os.stat(os.path.join(root, name))
                except FileNotFoundError:
                    continue
                total += max(found.st_size, found.st_blocks * 512)
        return total


def write_atomic(table, file, **options):
    """Written beside the file and moved, so a file that is there is whole."""
    tmp = file.with_name(file.name + ".tmp")
    pq.write_table(table, tmp, compression="zstd", **options)
    tmp.rename(file)


def read_manifest(path):
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def append_manifest(path, record):
    with path.open("a") as manifest:
        manifest.write(json.dumps(record) + "\n")


# --- the atlas's stars and the buckets ---

def star_files():
    """The files of gaia_source_all, in order of source_id: name, region, lowest and highest source_id, rows."""
    con = duckdb.connect()
    rows = con.execute(f"""
        SELECT file_name, MIN(stats_min_value::BIGINT), MAX(stats_max_value::BIGINT)
        FROM parquet_metadata('{STARS}/*.parquet') WHERE path_in_schema = 'source_id' GROUP BY 1 ORDER BY 2""").fetchall()
    counts = dict(con.execute(f"SELECT file_name, SUM(row_group_num_rows) FROM (SELECT DISTINCT file_name, row_group_id, "
                              f"row_group_num_rows FROM parquet_metadata('{STARS}/*.parquet')) GROUP BY 1").fetchall())
    files = [dict(name=Path(f).name, region=region_of(Path(f).name), lo=lo, hi=hi, rows=int(counts[f])) for f, lo, hi in rows]
    for a, b in zip(files, files[1:]):
        assert a["hi"] < b["lo"], f"{a['name']} and {b['name']} overlap"
    return files


def region_of(name):
    """GaiaSource_A10211_001_002.parquet -> A10211"""
    return re.match(r"[A-Za-z0-9]+?_([0-9A-F]+)_\d+_\d+\.parquet$", name).group(1)


def make_buckets(files, n=BUCKETS):
    """Runs of whole files with about the same number of stars. Returns, for each bucket, its files,
    and the lowest source_id of each bucket but the first (the first starts at 0)."""
    total, buckets, held = sum(f["rows"] for f in files), [[]], 0
    for f in files:
        if held >= total * len(buckets) / n:
            buckets.append([])
        buckets[-1].append(f)
        held += f["rows"]
    return buckets, np.array([b[0]["lo"] for b in buckets[1:]], dtype=np.int64)


def bucket_of(ids, starts):
    """The bucket each source_id falls in: below the second bucket's start is bucket 0."""
    return np.searchsorted(starts, ids, side="right")


# --- step 1: the exceptions to "a DR4 star's probable match has its own number" ---

def match_region(con, neighbourhood, stars, out):
    """One region: neighbourhood is the Dr3Neighbourhood file (a URL, or a path in the tests), stars
    the region's files of gaia_source_all. Writes the exceptions and returns the counts."""
    star_list = ", ".join(f"'{s}'" for s in stars)
    tag = out.stem.replace("-", "_")
    con.execute(f"""CREATE OR REPLACE TEMP TABLE m_{tag} AS
        SELECT s.source_id, pm.dr3_source_id, pm.n
        FROM read_parquet([{star_list}]) AS s
        LEFT JOIN (SELECT source_id, ANY_VALUE(dr3_source_id) AS dr3_source_id, COUNT(*) AS n
                   FROM read_parquet('{neighbourhood}') WHERE probable_match GROUP BY source_id) AS pm
          USING (source_id)""")
    stars_n, matched, same, several = con.execute(f"""SELECT COUNT(*), COUNT(dr3_source_id),
        COUNT(*) FILTER (dr3_source_id = source_id), COUNT(*) FILTER (n > 1) FROM m_{tag}""").fetchone()
    assert several == 0, f"{out.stem}: {several} stars with more than one probable match"
    tmp = out.with_name(out.name + ".tmp")
    con.execute(f"""COPY (SELECT source_id, dr3_source_id FROM m_{tag}
                          WHERE dr3_source_id IS DISTINCT FROM source_id ORDER BY source_id)
                    TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)""")
    con.execute(f"DROP TABLE m_{tag}")
    tmp.rename(out)
    return dict(stars=stars_n, matched=matched, same=same, other=matched - same, none=stars_n - matched)


def step_match(files, guard, workers):
    folder = WORK / "match"
    folder.mkdir(parents=True, exist_ok=True)
    manifest = OUT / "_manifest_match.jsonl"
    regions = {}
    for f in files:
        regions.setdefault(f["region"], []).append(STARS / f["name"])
    listing = urllib.request.urlopen(urllib.request.Request(f"{NEIGHBOURHOOD}/_data_file_sizes.txt",
                                                            headers={"User-Agent": CLIENT}), timeout=120).read().decode()
    remote = {}
    for line in listing.splitlines():
        if line.strip():
            path, size = line.split()
            remote[region_of(Path(path).name)] = (path.removeprefix("./"), int(size))
    assert set(remote) == set(regions), "the regions of Dr3Neighbourhood and gaia_source_all differ"

    done = {}
    for record in read_manifest(manifest):
        file = folder / f"{record['region']}.parquet"
        if file.exists() and pq.read_metadata(file).num_rows == record["other"] + record["none"]:
            done[record["region"]] = record
    todo = sorted(set(regions) - set(done))
    say(f"1. match: {len(regions)} regions, {len(done)} done and checked, {len(todo)} to read")
    for leftover in folder.glob("*.tmp"):
        leftover.unlink()
    if todo:
        fetch_bulk.open_database(workers)
        fetch_bulk.database.execute(f"SET temp_directory = '{TMP}'")

        def one(region):
            path, size = remote[region]
            if not guard.start(size // 50):
                return None
            try:
                for attempt in range(5):
                    try:
                        record = match_region(fetch_bulk.connection(), f"{NEIGHBOURHOOD}/{path}", regions[region],
                                              folder / f"{region}.parquet")
                        return dict(region=region, **record)
                    except duckdb.IOException as error:     # the network: wait, try again
                        last = error
                        time.sleep(10 * (attempt + 1))
                raise RuntimeError(f"{region}: {last}")
            finally:
                guard.done(size // 50)

        with ThreadPoolExecutor(workers) as pool:
            futures = [pool.submit(one, region) for region in todo]
            for count, future in enumerate(as_completed(futures), 1):
                record = future.result()
                if record is None:
                    continue
                append_manifest(manifest, record)
                done[record["region"]] = record
                if count % 100 == 0 or count == len(todo):
                    say(f"   {count}/{len(todo)} regions  {guard.on_disk() / 1e9:.2f} GB in the folder")
    if guard.reason:
        return None
    totals = {k: sum(r[k] for r in done.values()) for k in ("stars", "matched", "same", "other", "none")}
    say(f"   {totals['stars']:,} atlas stars: {totals['same']:,} matched to their own number, "
        f"{totals['other']:,} to another, {totals['none']:,} to none")
    return totals


def moved_map():
    """The DR3 stars that are the probable match of an atlas star with another number:
    (DR3 numbers, sorted; the DR4 star of each), a DR3 number repeated if two DR4 stars have it."""
    table = pq.read_table(WORK / "match", columns=["source_id", "dr3_source_id"])
    table = table.filter(pc.is_valid(table["dr3_source_id"]))
    dr3, dr4 = table["dr3_source_id"].to_numpy(), table["source_id"].to_numpy()
    order = np.argsort(dr3, kind="stable")
    return dr3[order], dr4[order]


# --- step 2: the dump ---

class RemoteFile(io.RawIOBase):
    """A file on a web server, read as one stream from wherever it is asked for: a seek closes the
    stream and the next read opens another with a Range header. Network trouble: wait and reopen."""

    def __init__(self, url, size):
        self.url, self.size, self.position, self.stream = url, size, 0, None

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=0):
        target = {0: offset, 1: self.position + offset, 2: self.size + offset}[whence]
        if target != self.position:
            self.close_stream()
            self.position = target
        return self.position

    def close_stream(self):
        if self.stream is not None:
            self.stream.close()
            self.stream = None

    def readinto(self, buffer):
        if self.position >= self.size:
            return 0
        for attempt in range(8):
            try:
                if self.stream is None:
                    request = urllib.request.Request(self.url, headers={"User-Agent": CLIENT,
                                                                        "Range": f"bytes={self.position}-"})
                    self.stream = urllib.request.urlopen(request, timeout=300)
                    assert self.stream.status == 206, f"no range answer: {self.stream.status}"
                n = self.stream.readinto(buffer)
                if n == 0:
                    raise ConnectionError("the stream ended early")
                self.position += n
                return n
            except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as error:
                self.close_stream()
                last = error
                time.sleep(min(30 * (attempt + 1), 300))     # the server is shared: wait, never hammer
        raise RuntimeError(f"{self.url} at byte {self.position}: {last}")


class Dump:
    """The CSV of a gzipped dump, read in parts: part k holds the lines that start in
    [k * part_bytes, (k + 1) * part_bytes) of the CSV. The header is part 0's and is checked."""

    def __init__(self, gz, part_bytes=PART_BYTES, block=BLOCK):
        self.gz, self.part_bytes, self.block = gz, part_bytes, block
        self.next_part, self.pending = None, b""   # what was read past the end of the last part

    def part(self, k):
        """Yields blocks of whole lines; the generator's return value is True at the end of the file."""
        start, end = k * self.part_bytes, (k + 1) * self.part_bytes
        if self.next_part == k:                     # straight on from part k - 1: no seek
            carry, at = self.pending, self.pending_at
        elif k == 0:
            self.gz.seek(0)
            head = self.gz.readline()
            assert head.rstrip(b"\r\n") == HEADER, f"not the expected header: {head[:200]!r}"
            carry, at = b"", len(head)
        else:
            self.gz.seek(start - 1)
            rest = self.gz.readline()               # the end of the line that holds byte start - 1: part k - 1's
            if not rest.endswith(b"\n"):
                self.next_part = None
                return True
            carry, at = b"", start - 1 + len(rest)
        self.next_part = None
        # carry holds the bytes from 'at' on that are read and not yet given out
        while True:
            if at >= end:                           # the part's lines are all given out
                self.next_part, self.pending, self.pending_at = k + 1, carry, at
                return False
            data = self.gz.read(self.block)
            buf = carry + data
            if not data:
                if buf:
                    yield buf if buf.endswith(b"\n") else buf + b"\n"
                return True
            if at + len(buf) > end - 1:             # buf holds byte end - 1: the part's last line ends in it, or after
                newline = buf.find(b"\n", end - 1 - at)
                if newline < 0:
                    carry = buf
                    continue
                yield buf[:newline + 1]
                self.next_part, self.pending, self.pending_at = k + 1, buf[newline + 1:], at + newline + 1
                return False
            cut = buf.rfind(b"\n") + 1
            if cut:
                yield buf[:cut]
            carry, at = buf[cut:], at + cut


def parse(block):
    """CSV lines to the kept columns, rows with a photogeometric distance only.
    Returns the table and the number of lines read."""
    table = pa.csv.read_csv(io.BytesIO(block), read_options=CSV_READ, convert_options=CSV_CONVERT)
    return table.filter(pc.is_valid(table["r_med_photogeo"])), table.num_rows


def moved_rows(ids, dr3, dr4):
    """For each row whose number is in dr3 (sorted), once for each DR4 star that has it:
    (row of ids, DR4 number)."""
    lo, hi = np.searchsorted(dr3, ids, "left"), np.searchsorted(dr3, ids, "right")
    count = hi - lo
    rows = np.nonzero(count)[0]
    repeat = count[rows]
    first = np.repeat(lo[rows], repeat)
    step = np.arange(repeat.sum()) - np.repeat(np.cumsum(repeat) - repeat, repeat)
    return np.repeat(rows, repeat), dr4[first + step]


def route(table, dr3, dr4, starts):
    """The rows of a block under their own number (moved false), and the moved ones again under
    their DR4 star's (moved true, dr3_source_id set). Returns {bucket: table}."""
    ids = table["source_id"].to_numpy()
    rows, targets = moved_rows(ids, dr3, dr4)
    own = table.append_column("moved", pa.array(np.zeros(len(ids), bool))) \
               .append_column("dr3_source_id", pa.nulls(len(ids), pa.int64()))
    other = table.take(rows).set_column(0, "source_id", pa.array(targets, pa.int64())) \
                 .append_column("moved", pa.array(np.ones(len(rows), bool))) \
                 .append_column("dr3_source_id", pa.array(ids[rows], pa.int64()))
    both = pa.concat_tables([own, other])
    buckets = bucket_of(both["source_id"].to_numpy(), starts)
    order = np.argsort(buckets, kind="stable")
    sorted_buckets = buckets[order]
    edges = np.searchsorted(sorted_buckets, np.arange(len(starts) + 2))
    both = both.take(order)
    return {b: both.slice(edges[b], edges[b + 1] - edges[b]) for b in range(len(starts) + 1) if edges[b + 1] > edges[b]}


def part_files(k, n_buckets):
    return [WORK / "dump" / f"b{b:02d}" / f"p{k:03d}.parquet" for b in range(n_buckets)]


def step_dump(buckets, starts, keyed, guard, limit_parts):
    """keyed: the buckets step 3 has done, whose step-2 files are gone. Returns True when the
    whole dump is in, False if the run stopped first."""
    manifest = OUT / "_manifest_dump.jsonl"
    for b in range(len(buckets)):
        (WORK / "dump" / f"b{b:02d}").mkdir(parents=True, exist_ok=True)
        for leftover in (WORK / "dump" / f"b{b:02d}").glob("*.tmp"):
            leftover.unlink()
    head = urllib.request.urlopen(urllib.request.Request(DUMP, method="HEAD", headers={"User-Agent": CLIENT}), timeout=120)
    size, etag = int(head.headers["Content-Length"]), head.headers.get("ETag")
    records = {r["part"]: r for r in read_manifest(manifest) if "part" in r}
    for r in records.values():
        assert (r["size"], r["etag"]) == (size, etag), "the dump on the server has changed since the last run"

    def whole(k):
        record = records.get(k)
        if record is None:
            return False
        for b, file in enumerate(part_files(k, len(buckets))):
            if b in keyed:
                continue
            rows = record["bucket_rows"][b]
            if rows and not (file.exists() and pq.read_metadata(file).num_rows == rows):
                return False
        return True

    last = max((k for k, r in records.items() if r["end_of_file"]), default=None)
    checked = [k for k in sorted(records) if whole(k)]
    say(f"2. dump: {size / 1e9:.1f} GB on the server; {len(checked)} parts done and checked"
        + (f", of {last + 1}" if last is not None else ""))
    if last is not None and len(checked) == last + 1:
        return True

    dr3, dr4 = moved_map()
    say(f"   {len(dr3):,} DR3 stars to place under another DR4 number")
    index = WORK / "dump.index"
    gz = indexed_gzip.IndexedGzipFile(fileobj=RemoteFile(DUMP, size), spacing=INDEX_SPACING, readbuf_size=4 << 20)
    if index.exists():
        gz.import_index(str(index))
    dump = Dump(gz)
    k, ran = 0, 0
    while True:
        if k in records and whole(k):
            if records[k]["end_of_file"]:
                return True
            k += 1
            continue
        if limit_parts is not None and ran >= limit_parts:
            say(f"   stopped after {ran} parts, as asked")
            return False
        expected = records.get(1, records.get(0, {})).get("bytes_kept", 1_500_000_000)
        if not guard.start(expected):
            say(f"STOPPED: {guard.reason}")
            return False
        try:
            started, lines, kept, by_bucket = time.time(), 0, 0, {}
            blocks = dump.part(k)
            while True:
                try:
                    block = next(blocks)
                except StopIteration as stop:
                    end_of_file = stop.value
                    break
                table, n = parse(block)
                lines += n
                kept += table.num_rows
                for b, rows in route(table, dr3, dr4, starts).items():
                    by_bucket.setdefault(b, []).append(rows)
            bucket_rows, bytes_kept = [0] * len(buckets), 0
            for b, file in enumerate(part_files(k, len(buckets))):
                if b in keyed:                  # done in step 3 from the whole dump; nothing to add
                    by_bucket.pop(b, None)
                    continue
                if b in by_bucket:
                    table = pa.concat_tables(by_bucket.pop(b))
                    table = table.take(pc.sort_indices(table, [("source_id", "ascending")]))
                    write_atomic(table, file)
                    bucket_rows[b] = table.num_rows
                    bytes_kept += file.stat().st_size
            gz.export_index(str(index) + ".tmp")
            Path(str(index) + ".tmp").rename(index)
            record = dict(part=k, size=size, etag=etag, lines=lines, photogeo=kept, moved=sum(bucket_rows) - kept,
                          bucket_rows=bucket_rows, bytes_kept=bytes_kept, end_of_file=end_of_file,
                          seconds=round(time.time() - started, 1))
            append_manifest(manifest, record)
            records[k] = record
            ran += 1
        finally:
            guard.done(expected)
        done_lines = sum(r["lines"] for r in records.values())
        say(f"   part {k}: {lines:,} lines, {kept:,} with a photogeometric distance, {record['moved']:,} moved, "
            f"{bytes_kept / 1e9:.2f} GB in {record['seconds']:.0f} s; {done_lines:,} lines so far, "
            f"{guard.on_disk() / 1e9:.2f} GB in the folder, {guard.free() / 1e9:.0f} GB free")
        if k == 0 or ran == 1:
            per_row = sum(r["bytes_kept"] for r in records.values()) / sum(r["photogeo"] + r["moved"] for r in records.values())
            projected = per_row * PUBLISHED_PHOTOGEO * (1 + record["moved"] / max(kept, 1))
            say(f"   {per_row:.2f} bytes a row: the whole dump projects to {projected / 1e9:.1f} GB in step 2")
            if projected > LIMIT_GB * 1e9:
                say(f"STOPPED: the projection, {projected / 1e9:.1f} GB, is over the limit of {LIMIT_GB} GB")
                sys.exit(4)
        if guard.reason:
            say(f"STOPPED: {guard.reason}")
            return False
        if end_of_file:
            return True
        k += 1


# --- step 3: keyed by the atlas's stars ---

def key_bucket(con, dump_files, stars, match_files):
    """The rows of one bucket's atlas stars, in the temp table keyed. Returns its counts."""
    lists = {name: ", ".join(f"'{f}'" for f in files) for name, files in
             (("dump", dump_files), ("stars", stars), ("match", match_files))}
    match = f"read_parquet([{lists['match']}])" if match_files else "(SELECT NULL::BIGINT AS source_id WHERE false)"
    con.execute(f"""CREATE OR REPLACE TEMP TABLE keyed AS
        SELECT c.*, s.source_id IS NOT NULL AS atlas, x.source_id IS NULL AS own
        FROM read_parquet([{lists['dump']}]) AS c
        LEFT JOIN read_parquet([{lists['stars']}]) AS s USING (source_id)
        LEFT JOIN (SELECT source_id FROM {match}) AS x USING (source_id)""")
    counts = con.execute("""SELECT COUNT(*) FILTER (NOT moved), COUNT(*) FILTER (NOT moved AND atlas),
        COUNT(*) FILTER (NOT moved AND atlas AND own), COUNT(*) FILTER (moved), COUNT(*) FILTER (moved AND atlas)
        FROM keyed""").fetchone()
    con.execute("DELETE FROM keyed WHERE NOT atlas OR (NOT moved AND NOT own)")
    rows, distinct = con.execute("SELECT COUNT(*), COUNT(DISTINCT source_id) FROM keyed").fetchone()
    assert rows == distinct, f"{rows - distinct} atlas stars with two rows"
    return dict(own_rows=counts[0], own_atlas=counts[1], own_kept=counts[2], moved_rows=counts[3],
                moved_kept=counts[4], rows=rows)


def step_key(buckets, guard):
    manifest = OUT / "_manifest_key.jsonl"
    (WORK / "moved").mkdir(parents=True, exist_ok=True)
    regions_with_match = {p.stem for p in (WORK / "match").glob("*.parquet")}
    done = {}
    for record in read_manifest(manifest):
        files = buckets[record["bucket"]]
        if all((OUT / f["name"]).exists() and pq.read_metadata(OUT / f["name"]).num_rows == record["file_rows"][f["name"]]
               for f in files):
            done[record["bucket"]] = record
    say(f"3. key: {len(buckets)} buckets, {len(done)} done and checked")
    for leftover in OUT.glob("*.tmp"):
        leftover.unlink()
    con = duckdb.connect()
    con.execute(f"SET temp_directory = '{TMP}'")
    con.execute("SET memory_limit = '6GB'")
    con.execute("SET threads = 8")
    con.execute("SET preserve_insertion_order = false")
    for b, files in enumerate(buckets):
        folder = WORK / "dump" / f"b{b:02d}"
        if b in done:
            if folder.exists():
                shutil.rmtree(folder)
            continue
        dump_files = sorted(folder.glob("p*.parquet"))
        expected = sum(f.stat().st_size for f in dump_files)
        if not guard.start(expected):
            say(f"STOPPED: {guard.reason}")
            return False
        try:
            started = time.time()
            match_files = [WORK / "match" / f"{r}.parquet" for r in sorted({f["region"] for f in files}) if r in regions_with_match]
            counts = key_bucket(con, dump_files, [STARS / f["name"] for f in files], match_files)
            file_rows = {}
            for f in files:
                tmp = OUT / f"{f['name']}.tmp"
                con.execute(f"""COPY (SELECT {', '.join(KEPT)} FROM keyed WHERE source_id BETWEEN {f['lo']} AND {f['hi']}
                                      ORDER BY source_id) TO '{tmp}' (FORMAT parquet, COMPRESSION zstd)""")
                tmp.rename(OUT / f["name"])
                file_rows[f["name"]] = pq.read_metadata(OUT / f["name"]).num_rows
            assert sum(file_rows.values()) == counts["rows"], "rows outside the files' ranges"
            moved = WORK / "moved" / f"b{b:02d}.parquet"
            con.execute(f"COPY (SELECT source_id, dr3_source_id FROM keyed WHERE moved) TO '{moved}.tmp' (FORMAT parquet)")
            Path(f"{moved}.tmp").rename(moved)
            con.execute("DROP TABLE keyed")
            record = dict(bucket=b, **counts, stars=sum(f["rows"] for f in files), file_rows=file_rows,
                          bytes=sum((OUT / f["name"]).stat().st_size for f in files), seconds=round(time.time() - started, 1))
            append_manifest(manifest, record)
            done[b] = record
            shutil.rmtree(folder)
        finally:
            guard.done(expected)
        rows = sum(r["rows"] for r in done.values())
        size = sum(r["bytes"] for r in done.values())
        stars = sum(r["stars"] for r in done.values())
        say(f"   bucket {b}: {counts['rows']:,} of {record['stars']:,} stars in {record['seconds']:.0f} s; "
            f"{size / max(rows, 1):.2f} bytes a row, so far {size / 1e9:.2f} GB, projecting "
            f"{size / stars * sum(f['rows'] for x in buckets for f in x) / 1e9:.1f} GB; "
            f"{guard.on_disk() / 1e9:.2f} GB in the folder, {guard.free() / 1e9:.0f} GB free")
        if guard.reason:
            say(f"STOPPED: {guard.reason}")
            return False
    return True


# --- step 4: the checks ---

def g_band(g):
    return "G < 17" if g is not None and g < 17 else "17 <= G < 19" if g is not None and g < 19 else \
        "G >= 19" if g is not None else "no G"


def step_check(files):
    say("4. check")
    con = duckdb.connect()
    con.execute(f"SET temp_directory = '{TMP}'")
    con.execute("SET memory_limit = '6GB'")
    con.execute("SET threads = 8")
    result, problems = {}, []

    dump = read_manifest(OUT / "_manifest_dump.jsonl")
    key = read_manifest(OUT / "_manifest_key.jsonl")
    lines = sum(r["lines"] for r in dump)
    photogeo = sum(r["photogeo"] for r in dump)
    rows = sum(pq.read_metadata(OUT / f["name"]).num_rows for f in files)
    result["catalogue"] = dict(lines=lines, published_geo=PUBLISHED_GEO, photogeo=photogeo, published_photogeo=PUBLISHED_PHOTOGEO)
    if lines != PUBLISHED_GEO:
        problems.append(f"the dump has {lines:,} rows, the published count is {PUBLISHED_GEO:,}")
    if photogeo != PUBLISHED_PHOTOGEO:
        problems.append(f"{photogeo:,} rows with a photogeometric distance, the published count is {PUBLISHED_PHOTOGEO:,}")
    say(f"   the dump: {lines:,} rows (published {PUBLISHED_GEO:,}), {photogeo:,} with a photogeometric "
        f"distance (published {PUBLISHED_PHOTOGEO:,})")

    # DR3 to DR4: which catalogue rows went to an atlas star, and how many twice. Needs step 3's
    # list of moved rows, which goes with _work/; a later check reuses the numbers it found.
    own_kept = sum(r["own_kept"] for r in key)
    if (WORK / "moved").exists():
        moved = f"read_parquet('{WORK / 'moved'}/*.parquet')"
        moved_rows, moved_dr3 = con.execute(f"SELECT COUNT(*), COUNT(DISTINCT dr3_source_id) FROM {moved}").fetchone()
        # a DR3 star used under its own number by the DR4 star of that number, and by another DR4 star too
        both = con.execute(f"""SELECT COUNT(DISTINCT m.dr3_source_id) FROM {moved} AS m
            JOIN read_parquet('{OUT}/*.parquet') AS f ON f.source_id = m.dr3_source_id
            WHERE m.dr3_source_id NOT IN (SELECT source_id FROM {moved})""").fetchone()[0]
        used = own_kept + moved_dr3 - both
        result["dr3_to_dr4"] = dict(rows=rows, own_number=own_kept, other_number=moved_rows, catalogue_rows_used=used,
                                    catalogue_rows_unused=photogeo - used, extra_copies=rows - used,
                                    own_rows_not_an_atlas_star=sum(r["own_rows"] - r["own_atlas"] for r in key),
                                    own_rows_atlas_star_matched_elsewhere=sum(r["own_atlas"] - r["own_kept"] for r in key))
    else:
        result["dr3_to_dr4"] = json.loads((OUT / "_check.json").read_text())["dr3_to_dr4"]
        moved_rows, used = result["dr3_to_dr4"]["other_number"], result["dr3_to_dr4"]["catalogue_rows_used"]
    if rows != own_kept + moved_rows:
        problems.append(f"{rows:,} rows written, {own_kept + moved_rows:,} counted in step 3")
    say(f"   keyed to DR4: {rows:,} rows ({own_kept:,} under their own number, {moved_rows:,} under another); "
        f"{used:,} catalogue rows used, {photogeo - used:,} not, {rows - used:,} used twice")

    # the sample: every thinned star's values against the thinned fetch through TAP
    sample = f"(SELECT * FROM read_parquet('{SAMPLE_ROWS}') WHERE r_med_photogeo IS NOT NULL)"
    here = f"(SELECT * FROM read_parquet('{OUT}/*.parquet') WHERE source_id % {THIN} = 0)"
    same, differ, only_sample, only_here = con.execute(f"""
        SELECT COUNT(*) FILTER (s.source_id IS NOT NULL AND h.source_id IS NOT NULL AND s.r_med_photogeo = h.r_med_photogeo
                                AND s.r_lo_photogeo IS NOT DISTINCT FROM h.r_lo_photogeo
                                AND s.r_hi_photogeo IS NOT DISTINCT FROM h.r_hi_photogeo AND s.flag = h.flag),
               COUNT(*) FILTER (s.source_id IS NOT NULL AND h.source_id IS NOT NULL AND NOT (s.r_med_photogeo = h.r_med_photogeo
                                AND s.r_lo_photogeo IS NOT DISTINCT FROM h.r_lo_photogeo
                                AND s.r_hi_photogeo IS NOT DISTINCT FROM h.r_hi_photogeo AND s.flag = h.flag)),
               COUNT(*) FILTER (h.source_id IS NULL), COUNT(*) FILTER (s.source_id IS NULL)
        FROM {sample} AS s FULL JOIN {here} AS h USING (source_id)""").fetchone()
    result["sample"] = dict(same=same, different=differ, only_in_sample=only_sample, only_here=only_here)
    if differ or only_sample or only_here:
        problems.append(f"sample: {differ:,} differ, {only_sample:,} only in the sample, {only_here:,} only here")
    say(f"   the sample: {same:,} stars the same, {differ:,} different, {only_sample:,} only in the sample, "
        f"{only_here:,} only here")

    # the share of atlas stars with a distance, by G; file by file, as a build would join them
    shares = {}
    for f in files:
        for g, stars, found in con.execute(f"""
                SELECT CASE WHEN g.phot_g_mean_mag < 17 THEN 'G < 17' WHEN g.phot_g_mean_mag < 19 THEN '17 <= G < 19'
                            WHEN g.phot_g_mean_mag >= 19 THEN 'G >= 19' ELSE 'no G' END,
                       COUNT(*), COUNT(b.source_id)
                FROM read_parquet('{STARS / f['name']}') AS g LEFT JOIN read_parquet('{OUT / f['name']}') AS b USING (source_id)
                GROUP BY 1""").fetchall():
            shares.setdefault(g, [0, 0])
            shares[g][0] += stars
            shares[g][1] += found
    result["share_by_g"] = {g: dict(stars=s, with_distance=w, share=round(w / s, 4)) for g, (s, w) in sorted(shares.items())}
    for g, (s, w) in sorted(shares.items()):
        say(f"   {g:>13}: {w:,} of {s:,} atlas stars have a distance, {w / s:.1%}")
    total_stars = sum(s for s, _ in shares.values())
    if total_stars != sum(f["rows"] for f in files):
        problems.append("the share was counted on another number of stars")

    con.close()
    shutil.rmtree(TMP, ignore_errors=True)
    leftovers = [str(p.relative_to(OUT)) for p in OUT.rglob("*.tmp")]
    missing = [f["name"] for f in files if not (OUT / f["name"]).exists()]
    if leftovers:
        problems.append(f"{len(leftovers)} .tmp files: {leftovers[:5]}")
    if missing:
        problems.append(f"{len(missing)} files of gaia_source_all have none here: {missing[:5]}")
    result["problems"] = problems
    if not problems and WORK.exists():
        shutil.rmtree(WORK)
    size = FolderGuard(OUT).on_disk()
    result["folder_bytes"], result["free_bytes"] = size, shutil.disk_usage(OUT).free
    (OUT / "_check.json").write_text(json.dumps(result, indent=1) + "\n")
    say(f"   {len(files)} files, {size / 1e9:.2f} GB in the folder, {result['free_bytes'] / 1e9:.0f} GB free on the disk")
    for problem in problems:
        say(f"PROBLEM: {problem}")
    return not problems


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", nargs="?", choices=["all", "check"], default="all")
    parser.add_argument("--workers", type=int, default=6, help="Dr3Neighbourhood files read at once")
    parser.add_argument("--limit-parts", type=int, help="stop after this many parts of the dump")
    parser.add_argument("--max-output-gb", type=float, default=LIMIT_GB)
    parser.add_argument("--min-free-gb", type=float, default=FLOOR_GB)
    args = parser.parse_args()

    OUT.mkdir(exist_ok=True)
    files = star_files()
    finished = not WORK.exists() and (OUT / "_check.json").exists()
    if args.step == "check" or finished:
        if finished:
            say("finished already: the checks again")
        ok = step_check(files)
        shutil.rmtree(TMP, ignore_errors=True)
        sys.exit(0 if ok else 1)
    WORK.mkdir(exist_ok=True)
    buckets, starts = make_buckets(files)
    guard = FolderGuard(OUT, args.max_output_gb * 1e9, args.min_free_gb * 1e9)
    for asked in (signal.SIGTERM, signal.SIGINT):       # finish the piece at hand, then stop
        signal.signal(asked, lambda *_: guard.stop("it was asked to stop"))
    say(f"{sum(f['rows'] for f in files):,} atlas stars in {len(files)} files, {len(buckets)} buckets; "
        f"the folder holds {guard.on_disk() / 1e9:.2f} GB (limit {args.max_output_gb:g}), "
        f"{guard.free() / 1e9:.0f} GB free (floor {args.min_free_gb:g})")
    if step_match(files, guard, args.workers) is None:
        say(f"STOPPED: {guard.reason}")
        sys.exit(3)
    keyed = {r["bucket"] for r in read_manifest(OUT / "_manifest_key.jsonl")}
    if not step_dump(buckets, starts, keyed, guard, args.limit_parts):
        sys.exit(3)
    if not step_key(buckets, guard):
        sys.exit(3)
    ok = step_check(files)
    shutil.rmtree(TMP, ignore_errors=True)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
