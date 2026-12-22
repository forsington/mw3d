"""Bailer-Jones et al. 2021 distance estimates for the thinned sample (ticket #99).

    uv run fetch_bailer_jones.py     # after build_sample.py thin and fetch_bulk.py sample_dr3_neighbourhood

The catalogue was made from Gaia EDR3, so its source_id is a DR3 one. A DR4 star is looked up
through DR4's own table of its DR3 neighbours (Cross_match/Dr3Neighbourhood): the row with
probable_match, of which a DR4 star has one or none. 97 matches in 100 keep their number; a star
without a match has no estimate here.

Read from GAVO's TAP service, where the catalogue is published (gedr3dist.main). ESA's archive
holds a copy (external.gaiaedr3_distance) with the same values, but gives a query without an
account 50,000 rows at most. No account, a plain client name, three queries at a time:
1. every row whose source_id is a multiple of 53, one range of the sky after the other: the stars
   that kept their number
2. the rows of the DR3 numbers that are not multiples of 53, sent up as lists

Writes data/sample-1.4/fetched/bailer_jones/ (a rerun skips what is there) and
data/sample-1.4/work/bailer_jones.parquet: a row for each thinned DR4 star the catalogue has.
"""
import io
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor

import duckdb
import pyarrow as pa
import pyarrow.csv
import pyarrow.parquet as pq

from build_sample import FETCHED, WORK, check_room
from fetch_bulk import THIN

TAP = "https://dc.g-vo.org/tap/sync"
CLIENT = "tap-client"
VALUES = "r_med_geo, r_lo_geo, r_hi_geo, r_med_photogeo, r_lo_photogeo, r_hi_photogeo"
OUT = FETCHED / "bailer_jones"
RANGE_STARS = 60_000      # thinned stars a range: a query of about 15 seconds
LIST_IDS = 40_000         # DR3 numbers a list: a query of about 40 seconds
MOST_ROWS = 2_000_000     # asked for on every query; an answer this long was cut
WORKERS = 3
TYPES = pa.csv.ConvertOptions(column_types={"source_id": pa.int64(), "flag": pa.string()}
                              | {name.strip(): pa.float32() for name in VALUES.split(",")})


def ask(adql, ids=None):
    """One query, answered as a table. ids: DR3 numbers sent up as the table tap_upload.ids."""
    fields = {"REQUEST": "doQuery", "LANG": "ADQL", "FORMAT": "csv", "MAXREC": str(MOST_ROWS), "QUERY": adql}
    if ids is None:
        body, kind = urllib.parse.urlencode(fields).encode(), "application/x-www-form-urlencoded"
    else:
        votable = ('<?xml version="1.0"?><VOTABLE version="1.3" xmlns="http://www.ivoa.net/xml/VOTable/v1.3"><RESOURCE><TABLE>'
                   '<FIELD name="source_id" datatype="long"/><DATA><TABLEDATA>'
                   + "".join(f"<TR><TD>{i}</TD></TR>" for i in ids) + "</TABLEDATA></DATA></TABLE></RESOURCE></VOTABLE>")
        mark = "tap" + uuid.uuid4().hex
        parts = [f'--{mark}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'
                 for k, v in (fields | {"UPLOAD": "ids,param:ids"}).items()]
        parts.append(f'--{mark}\r\nContent-Disposition: form-data; name="ids"; filename="ids.xml"\r\n'
                     f'Content-Type: application/x-votable+xml\r\n\r\n{votable}\r\n--{mark}--\r\n')
        body, kind = "".join(parts).encode(), f"multipart/form-data; boundary={mark}"
    request = urllib.request.Request(TAP, body, {"Content-Type": kind, "User-Agent": CLIENT})
    for attempt in range(4):
        try:
            answer = urllib.request.urlopen(request, timeout=900).read()
            if answer.startswith(b"source_id"):
                table = pa.csv.read_csv(io.BytesIO(answer), convert_options=TYPES)
                assert table.num_rows < MOST_ROWS, "the answer was cut"
                return table
            problem = answer[:300]
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            problem = error.read()[:300] if isinstance(error, urllib.error.HTTPError) else error
        time.sleep(30 * (attempt + 1))       # the service is shared: wait, never hammer
    raise RuntimeError(f"no answer after 4 tries: {problem}")


def fetch(name, adql, ids=None):
    """One query into one file, written beside it and moved, so a file that is there is whole."""
    file = OUT / f"{name}.parquet"
    if not file.exists():
        pq.write_table(ask(adql, ids), f"{file}.tmp", compression="zstd")
        (OUT / f"{name}.parquet.tmp").rename(file)
    return pq.read_metadata(file).num_rows


def run(jobs):
    """jobs: (name, adql, ids). Three at a time, with a line now and then."""
    started, rows = time.time(), 0
    with ThreadPoolExecutor(WORKERS) as pool:
        for done, n in enumerate(pool.map(lambda job: fetch(*job), jobs), 1):
            rows += n
            if done % 25 == 0 or done == len(jobs):
                print(f"  {done}/{len(jobs)} queries  {rows:,} rows  {(time.time() - started) / 60:.1f} min", flush=True)
                check_room()


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    thinned = f"'{WORK / 'thinned.parquet'}'"
    match = f"""(SELECT n.* FROM read_parquet('{FETCHED}/dr3_neighbourhood/*.parquet') AS n
                 JOIN {thinned} AS t USING (source_id) WHERE n.probable_match)"""

    # Ranges of source_id: runs of whole sky pixels (HEALPix level 6, the top bits of a source_id)
    # that hold about RANGE_STARS thinned stars, covering every number from 0 up.
    ranges, start, held = [], 0, 0
    for pixel, n in con.execute(f"SELECT source_id >> 47, COUNT(*) FROM {thinned} GROUP BY 1 ORDER BY 1").fetchall():
        held += n
        if held >= RANGE_STARS:
            ranges.append((start, ((pixel + 1) << 47) - 1))
            start, held = (pixel + 1) << 47, 0
    ranges.append((start, (1 << 63) - 1))
    print(f"1. {len(ranges)} ranges of the sky: rows whose source_id is a multiple of {THIN}", flush=True)
    run([(f"range-{lo:019d}", f"SELECT source_id, {VALUES}, flag FROM gedr3dist.main "
                              f"WHERE source_id BETWEEN {lo} AND {hi} AND MOD(source_id, {THIN}) = 0", None) for lo, hi in ranges])

    others = [r[0] for r in con.execute(
        f"SELECT DISTINCT dr3_source_id FROM {match} WHERE dr3_source_id % {THIN} <> 0 ORDER BY 1").fetchall()]
    lists = [others[i:i + LIST_IDS] for i in range(0, len(others), LIST_IDS)]
    print(f"2. {len(others):,} DR3 numbers that are not multiples of {THIN}, in {len(lists)} lists", flush=True)
    run([(f"list-{i:04d}", f"SELECT d.source_id, {', '.join('d.' + v.strip() for v in VALUES.split(','))}, d.flag "
                           "FROM gedr3dist.main AS d JOIN tap_upload.ids AS u ON d.source_id = u.source_id", ids)
         for i, ids in enumerate(lists)])

    con.execute(f"""COPY (SELECT m.source_id, m.dr3_source_id, m.angular_distance, m.magnitude_difference, d.* EXCLUDE (source_id)
                          FROM {match} AS m
                          JOIN (SELECT DISTINCT ON (source_id) * FROM read_parquet('{OUT}/*.parquet')) AS d
                            ON d.source_id = m.dr3_source_id)
                    TO '{WORK / 'bailer_jones.parquet'}' (FORMAT parquet, COMPRESSION zstd)""")
    stars, matched, found, photogeo = con.execute(f"""
        SELECT (SELECT COUNT(*) FROM {thinned}), (SELECT COUNT(*) FROM {match}), COUNT(*), COUNT(r_med_photogeo)
        FROM '{WORK / 'bailer_jones.parquet'}'""").fetchall()[0]
    print(f"{stars:,} thinned stars: {matched:,} with a DR3 match, {found:,} in the catalogue, "
          f"{photogeo:,} with a photogeometric estimate")
    sys.exit(0)
