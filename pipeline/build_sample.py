"""The thinned sample for 1.4's prototype (ticket #99): one star in 53 of every star the atlas
could place, by a measured placement or by a distance estimate, at three depths. Each depth is a
data folder that today's viewer and server draw as they draw data/.

    uv run build_sample.py thin                             # 1. one star in 53 of the two big tables
    uv run fetch_bulk.py sample_lmc_smc_members             # 2. three small tables from ESA's files
    uv run fetch_bulk.py sample_all_source_astrometry
    uv run fetch_bulk.py sample_dr3_neighbourhood           #    (only for the Bailer-Jones estimates)
    uv run fetch_bailer_jones.py                            # 3. optional: the other catalogue of estimates
    uv run build_sample.py build                            # 4. data/sample-1.4/gspphot/{g17,g19,all}
    uv run build_sample.py build --estimates bailer_jones   #    data/sample-1.4/bailer_jones/{g17,g19,all}

Reads data/gaia_source_all and data/ap_xp, writes only inside data/sample-1.4.

Who is in. A star whose source_id is a multiple of 53 (fetch_bulk.THIN), with a positive corrected
parallax, that recipe.placement_kind calls measured or estimated, placed within 25 kpc of the
galactic centre, with a G magnitude, and not a star of a Magellanic Cloud. A Cloud's star is one
that Gaia's own list (lmc_smc_members) gives a probability of 0.5 or more and that has no measured
placement: a measured star is at most 14 kpc away, so the few of the list that are measured are
the Milky Way in front. A depth keeps the stars brighter than its G limit; the same stars are in
every deeper one.

A star is made by today's recipe (build_stars.gaia_columns), so its 16 bytes in stars.bin mean
what they mean today. An estimated star differs in one thing: its distance is the estimate, so its
position and absolute magnitude follow from that; its certainty byte still says how well the
parallax alone would place it. Two steps of the full build are not taken, because they need every
star and not one in 53: duplicates within 120 mas are not dropped, and the Hipparcos stars are not
merged in, so no star has a name.

A depth's folder, beside the files today's build and viewer/export.py write:

    look/placement.bin   one byte a star, in the rows of stars.bin: 0 measured, 1 estimated
    look/bounds.bin      two little-endian float32 a star, same rows: the nearer and the farther
                         bound of its distance in pc. Estimated: the catalogue's 16 and 84 percent
                         levels (NaN where it gives none). Measured: the parallax plus and minus
                         its stated error, today's distance_near_pc and distance_far_pc.
    look/sample.json     the thinning rule, the counts and the names of these files
    look/cards/          the star table, in the rows of stars.bin: today's columns without ra_used
                         and dec_used (a Gaia star's own ra and dec), and placement, placement_kind,
                         estimate_from, estimate_pc, estimate_lower_pc, estimate_upper_pc,
                         parallax_distance_pc (where the parallax alone puts the star),
                         galactocentric_pc

A star's row is its own in each depth: rows run brightest first within a depth, as today. A depth
has no stars/stars.parquet: the star table is written straight into the cards, in the files
viewer/cards.py would make of it, because the sample has to fit in 20 GB. names.json and the
Hipparcos lists are written empty: the server needs the files, and the sample has no named star
to hang them on. A depth has no structures file: the clusters, arms and bar do not depend on the
stars drawn, so the server and the dev server are pointed at today's with ATLAS_STRUCTURES.
Today's viewer draws an estimated star only when its certainty slider is opened past 10 percent.

    cd server && ATLAS_DATA=../data/sample-1.4/gspphot/all \
        ATLAS_STRUCTURES=../data/structures/look_structures.json uv run serve.py
"""
import argparse
import gzip
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import duckdb
import numpy as np
import pyarrow as pa
import pyarrow.parquet as pq

import build_stars as B
import recipe as R
from fetch_bulk import DATA, SAMPLE, SAMPLE_NEEDS_BIAS, THIN, THINNED

OUT = DATA / SAMPLE
WORK = OUT / "work"
FETCHED = OUT / "fetched"
VIEWER = Path(__file__).resolve().parent.parent / "viewer"
DEPTHS = (("g17", 17.0), ("g19", 19.0), ("all", None))     # folder, G limit
LIMIT_GB = 20                                              # the sample's folder, temporary files included
FREE_FLOOR_GB = 150

# A member of a Magellanic Cloud: Gaia DR4's list gives each of its stars a probability for one
# Cloud and NaN for the other. DuckDB orders NaN above every number, so NaN is ruled out first.
CLOUD_MEMBER = """((NOT isnan(probability_lmc) AND probability_lmc >= 0.5)
                OR (NOT isnan(probability_smc) AND probability_smc >= 0.5))"""

# The catalogues of estimates: the estimate and its 16 and 84 percent levels, in pc, by DR4 source_id.
ESTIMATES = {
    "gspphot": dict(
        name="Gaia DR4 GSP-Phot, distance_gspphot",
        columns="g.distance_gspphot AS estimate_pc, a.distance_gspphot_lower AS estimate_lower_pc, "
                "a.distance_gspphot_upper AS estimate_upper_pc",
        join=f"LEFT JOIN '{WORK / 'thinned_ap.parquet'}' AS a USING (source_id)"),     # the bounds are in ap_xp
    "bailer_jones": dict(
        name="Bailer-Jones et al. 2021, photogeometric (r_med_photogeo)",
        columns="e.r_med_photogeo AS estimate_pc, e.r_lo_photogeo AS estimate_lower_pc, e.r_hi_photogeo AS estimate_upper_pc",
        join=f"LEFT JOIN read_parquet('{WORK / 'bailer_jones.parquet'}') AS e USING (source_id)"),
}
# What the recipe reads of a star, and what is kept of its row beside what the recipe derives.
RECIPE_READS = """g.source_id, g.ra, g.dec, g.parallax, g.parallax_error, g.tentative_parallax_bias, g.astrometry_origin,
                  g.ruwe, g.bp_rp, g.pseudocolour, g.phot_g_mean_mag"""
PASSED_ON = ["source_id", "bias", "bias_from", "estimate_from", "estimate_pc", "estimate_lower_pc", "estimate_upper_pc", "in_clouds"]
CARD_PART = 4_000_000     # rows a file of the cards, as viewer/cards.py writes them
# What viewer/export.py and viewer/star_types.py read of a star, and the columns of placement.bin and bounds.bin.
FOR_LOOK = """x, y, z, abs_mag_v, colour_index, allowed_relative_error, measured_placement, hip, ag, ebpminrp,
              placement_kind, distance_near_pc, distance_far_pc"""


def database():
    """DuckDB with its temporary files inside the sample's folder, capped."""
    (WORK / "duck_tmp").mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    con.execute("SET memory_limit='6GB'")      # as build_stars.py: the sort of a depth is wide
    con.execute("SET threads=8")
    con.execute(f"SET temp_directory='{WORK / 'duck_tmp'}'")
    con.execute("SET max_temp_directory_size='8GB'")
    con.execute("SET preserve_insertion_order=false")
    return con


def on_disk_gb(folder=OUT):
    """What a folder holds, in allocated blocks (as fetch_bulk's guard counts)."""
    return sum(max(f.stat().st_size, f.stat().st_blocks * 512) for f in folder.rglob("*") if f.is_file()) / 1e9


def check_room():
    held, free = on_disk_gb(), shutil.disk_usage(OUT).free / 1e9
    if held > LIMIT_GB or free < FREE_FLOOR_GB:
        sys.exit(f"STOPPED: {OUT.name} holds {held:.1f} GB (limit {LIMIT_GB}) and the disk has {free:.0f} GB free "
                 f"(floor {FREE_FLOOR_GB})")
    print(f"  {OUT.name} holds {held:.1f} GB, {free:.0f} GB free", flush=True)


def thin():
    """One star in 53 of the two big tables, each filtered on its own: the full tables are never joined."""
    con = database()
    for table, out in (("gaia_source_all", "thinned.parquet"), ("ap_xp", "thinned_ap.parquet")):
        B.step(f"{table}: rows where {THINNED}")
        con.execute(f"""COPY (SELECT * FROM read_parquet('{DATA / table}/*.parquet') WHERE {THINNED})
                        TO '{WORK / out}' (FORMAT parquet, COMPRESSION zstd)""")
        print(f"  {B.one(con, f"SELECT COUNT(*) FROM '{WORK / out}'"):,} rows")
        check_room()
    B.step("stars with a parallax and no bias in gaia_source: fetch_bulk.py sample_all_source_astrometry reads theirs")
    con.execute(f"""COPY (SELECT source_id FROM '{WORK / 'thinned.parquet'}'
                          WHERE tentative_parallax_bias IS NULL AND parallax IS NOT NULL)
                    TO '{SAMPLE_NEEDS_BIAS}' (FORMAT parquet)""")
    print(f"  {B.one(con, f"SELECT COUNT(*) FROM '{SAMPLE_NEEDS_BIAS}'"):,} stars")
    shutil.rmtree(WORK / "duck_tmp", ignore_errors=True)


def sample_columns(batch):
    """The recipe on one batch of thinned stars with a positive corrected parallax."""
    plx, err, bias = batch["parallax"], batch["parallax_error"], batch["bias"]
    origin, ruwe, unreliable = batch["astrometry_origin"], batch["ruwe"], batch["unreliable"]
    measured = R.is_measured(plx, err, batch["tentative_parallax_bias"], bias, origin, ruwe, unreliable)
    kind = R.placement_kind(measured, plx - bias, batch["estimate_pc"])
    columns = B.gaia_columns(batch)
    estimated = kind == R.ESTIMATED
    distance = np.where(estimated, batch["estimate_pc"], columns["distance_pc"])
    xyz = R.placement(batch["ra"], batch["dec"], distance)
    columns.update(
        x=xyz[:, 0].astype(np.float32), y=xyz[:, 1].astype(np.float32), z=xyz[:, 2].astype(np.float32),
        parallax_distance_pc=columns["distance_pc"].astype(np.float32), distance_pc=distance,
        distance_near_pc=np.where(estimated, batch["estimate_lower_pc"], columns["distance_near_pc"]),
        distance_far_pc=np.where(estimated, batch["estimate_upper_pc"], columns["distance_far_pc"]),
        galactocentric_pc=np.linalg.norm(R.galactocentric(xyz), axis=1).astype(np.float32),
        abs_mag_v=R.absolute_mag(columns["v_mag"].astype(float), distance).astype(np.float32),
        parallax_allowed_error=R.allowed_error(err, origin, ruwe, unreliable),
        allowed_relative_error=R.allowed_relative_error(plx, bias, err, origin, ruwe, unreliable),
        measured_placement=measured, placement_kind=kind)
    return columns


def derive(con, sql, parts):
    """The recipe over a query's rows, batch by batch (as build_stars.derive). Writes, for the stars
    it places, their source_id and what is not in gaia_source's own row: PASSED_ON and the columns
    the recipe derives, without ra_used and dec_used (a Gaia star's own ra and dec). Returns how
    many stars it places neither way."""
    shutil.rmtree(parts, ignore_errors=True)
    parts.mkdir(parents=True)
    left_out = 0
    for index, batch in enumerate(con.sql(sql).to_arrow_reader(500_000)):
        table = pa.Table.from_batches([batch])
        columns = {name: table.column(name).to_numpy(zero_copy_only=False) for name in table.column_names}
        for name, values in columns.items():           # nulls in numeric columns become NaN
            if values.dtype == object and pa.types.is_floating(table.schema.field(name).type):
                columns[name] = np.array([np.nan if v is None else v for v in values], float)
        derived = sample_columns(columns)
        table = table.select(PASSED_ON)
        for name, values in derived.items():
            if name not in ("ra_used", "dec_used"):
                table = table.append_column(name, pa.array(values))
        placed = derived["placement_kind"] != R.LEFT_OUT
        left_out += int((~placed).sum())
        pq.write_table(table.filter(pa.array(placed)), parts / f"part-{index:04d}.parquet", compression="zstd",
                       row_group_size=100_000)
    return left_out


def counts(con, source, where="true"):
    """Stars, measured and estimated, of the rows a condition keeps."""
    row = con.execute(f"""SELECT COUNT(*), COUNT(*) FILTER (WHERE placement_kind = {R.MEASURED}),
                                 COUNT(*) FILTER (WHERE placement_kind = {R.ESTIMATED}) FROM {source} WHERE {where}""").fetchall()[0]
    return dict(zip(("stars", "measured", "estimated"), row))


def write_cards(con, rows, cards):
    """A depth's star table as the card server reads it, in the files viewer/cards.py would write:
    4 million rows a file, each star's row first. Brightest first, as today's stars.parquet;
    source_id settles ties, so a rebuild gives the same rows."""
    con.execute(f"""CREATE OR REPLACE TEMP TABLE row_of AS
                    SELECT source_id, row_number() OVER (ORDER BY v_mag, source_id) - 1 AS row FROM ({rows})""")
    tmp = cards.with_suffix(".tmp")
    for folder in (cards, tmp):
        shutil.rmtree(folder, ignore_errors=True)
    tmp.mkdir(parents=True)
    for i, lo in enumerate(range(0, B.one(con, "SELECT COUNT(*) FROM row_of"), CARD_PART)):
        con.execute(f"""COPY (SELECT o.row, r.* FROM ({rows}) AS r JOIN row_of AS o USING (source_id)
                              WHERE o.row >= {lo} AND o.row < {lo + CARD_PART} ORDER BY o.row)
                        TO '{tmp / f"{i}.parquet"}' (FORMAT parquet, ROW_GROUP_SIZE 8192, COMPRESSION zstd)""")
    tmp.rename(cards)


def build(estimates):
    catalogue = ESTIMATES[estimates]
    con = database()
    thinned, parts = f"'{WORK / 'thinned.parquet'}'", WORK / f"derived_{estimates}"
    summary = {"sample": "one star in 53 of Gaia DR4, for 1.4's prototype (ticket #99)", "thinning": THINNED,
               "stands_for": f"each star stands for {THIN} of the full set", "estimates": estimates,
               "estimates_from": catalogue["name"],
               "thinned_rows": B.one(con, f"SELECT COUNT(*) FROM {thinned}")}

    B.step("bias, the estimate and its bounds, Cloud membership; then the recipe over the stars with a positive corrected parallax")
    star = f"""
        WITH twin AS (SELECT source_id, tentative_parallax_bias AS twin_bias
                      FROM read_parquet('{FETCHED}/all_source_astrometry/*.parquet')
                      WHERE tentative_parallax_bias IS NOT NULL
                      QUALIFY ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY parallax_error) = 1),
             member AS (SELECT DISTINCT source_id FROM read_parquet('{FETCHED}/lmc_smc_members/*.parquet') WHERE {CLOUD_MEMBER})
        SELECT {RECIPE_READS},
               COALESCE(g.tentative_parallax_bias, t.twin_bias) AS bias,
               CASE WHEN g.tentative_parallax_bias IS NOT NULL THEN 'gaia_source'
                    WHEN t.twin_bias IS NOT NULL THEN 'all_source_astrometry' END AS bias_from,
               '{estimates}' AS estimate_from, {catalogue['columns']},
               COALESCE(g.unreliable_astrometry, false) AS unreliable, m.source_id IS NOT NULL AS in_clouds
        FROM {thinned} AS g
        LEFT JOIN twin AS t USING (source_id)
        LEFT JOIN member AS m USING (source_id)
        {catalogue['join']}"""
    summary["left_out_no_positive_parallax"] = B.one(con, f"SELECT COUNT(*) FROM ({star}) WHERE NOT COALESCE({B.PLACEABLE}, false)")
    summary["left_out_neither_measured_nor_estimated"] = derive(con, f"SELECT * FROM ({star}) WHERE {B.PLACEABLE}", parts)
    check_room()

    # A placed star's whole row: gaia_source's columns (the estimate is carried as estimate_pc), then the recipe's.
    placed = f"""(SELECT 'Gaia DR4' AS catalogue, CAST(NULL AS INTEGER) AS hip, g.* EXCLUDE (distance_gspphot, mh, ap_origin),
                         'gaia_source' AS parallax_from, d.* EXCLUDE (source_id),
                         CASE d.placement_kind WHEN {R.MEASURED} THEN 'measured' ELSE 'estimated' END AS placement
                  FROM {thinned} AS g JOIN read_parquet('{parts}/*.parquet') AS d USING (source_id))"""
    beyond = f"galactocentric_pc > {R.GALACTOCENTRIC_LIMIT_PC}"
    clouds = f"(in_clouds AND placement_kind = {R.ESTIMATED})"
    summary["bias_from"] = dict(con.execute(f"SELECT bias_from, COUNT(*) FROM {placed} GROUP BY 1 ORDER BY 2 DESC").fetchall())
    summary["on_the_clouds_list_and_measured_so_kept"] = B.one(
        con, f"SELECT COUNT(*) FROM {placed} WHERE in_clouds AND placement_kind = {R.MEASURED}")
    summary["left_out_magellanic_clouds"] = B.one(con, f"SELECT COUNT(*) FROM {placed} WHERE {clouds}")
    summary["left_out_beyond_25_kpc"] = counts(con, placed, f"NOT {clouds} AND {beyond}")
    summary["left_out_no_g_magnitude"] = counts(con, placed, f"NOT {clouds} AND NOT {beyond} AND phot_g_mean_mag IS NULL")
    kept = f"NOT {clouds} AND NOT {beyond} AND phot_g_mean_mag IS NOT NULL"

    # The deepest set first, from the recipe's rows; a shallower one is its stars brighter than a G limit.
    deepest = OUT / estimates / DEPTHS[-1][0] / "look" / "cards"
    for folder, g_limit in reversed(DEPTHS):
        depth = OUT / estimates / folder
        B.step(f"{estimates}/{folder}: stars " + (f"brighter than G {g_limit:g}" if g_limit else "of any brightness"))
        (depth / "stars").mkdir(parents=True, exist_ok=True)
        (depth / "look").mkdir(exist_ok=True)
        write_cards(con, f"SELECT * EXCLUDE (row) FROM read_parquet('{deepest}/*.parquet') WHERE phot_g_mean_mag < {g_limit}" if g_limit
                    else f"SELECT * EXCLUDE (in_clouds) FROM {placed} WHERE {kept}", depth / "look" / "cards")
        shutil.rmtree(parts, ignore_errors=True)
        # What the exporters read, as the stars.parquet they expect; removed when they are done.
        stars = depth / "stars" / "stars.parquet"
        con.execute(f"""COPY (SELECT {FOR_LOOK} FROM read_parquet('{depth}/look/cards/*.parquet') ORDER BY row)
                        TO '{stars}' (FORMAT parquet, COMPRESSION zstd)""")
        look_files(depth, summary | counts(con, f"'{stars}'") | {"depth": folder, "g_limit": g_limit, "built": time.strftime(
            "%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
        stars.unlink()
        check_room()
    shutil.rmtree(WORK / "duck_tmp", ignore_errors=True)


def look_files(depth, summary):
    """Everything a depth's folder needs beside the cards, so the viewer and the server start on it."""
    stars, look = depth / "stars" / "stars.parquet", depth / "look"
    rows = pq.read_table(stars, columns=["placement_kind", "distance_near_pc", "distance_far_pc"])   # in file order
    kind = rows.column("placement_kind").to_numpy()
    bounds = np.stack([rows.column(c).to_numpy(zero_copy_only=False) for c in ("distance_near_pc", "distance_far_pc")], axis=1)
    kind.astype(np.uint8).tofile(look / "placement.bin")
    bounds.astype("<f4").tofile(look / "bounds.bin")
    (look / "sample.json").write_text(json.dumps({
        "count": len(kind), "measured": int((kind == R.MEASURED).sum()), "estimated": int((kind == R.ESTIMATED).sum()),
        "thinning": THINNED, "standsFor": THIN, "depth": summary["depth"], "gLimit": summary["g_limit"],
        "estimates": summary["estimates"], "estimatesFrom": summary["estimates_from"],
        "placement": {"file": "placement.bin", "bytes": 1, "values": {"measured": R.MEASURED, "estimated": R.ESTIMATED}},
        "bounds": {"file": "bounds.bin", "bytes": 8, "layout": "float32 nearer, float32 farther, little-endian, in pc"},
    }, indent=2) + "\n")
    (depth / "stars" / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    # The files the card server opens for Hipparcos stars and names: there, and empty.
    pq.write_table(pa.table({name: pa.array([], type) for name, type in (
        ("hip", pa.int32()), ("x", pa.float32()), ("parallax_used", pa.float64()), ("v_mag", pa.float32()),
        ("hip_vmag", pa.float32()), ("hip_sptype", pa.string()), ("hip_ra", pa.float64()), ("ra", pa.float64()),
        ("hip_dec", pa.float64()), ("dec", pa.float64()), ("hip_plx", pa.float64()), ("hip_e_plx", pa.float64()))}),
        depth / "stars" / "naked_eye_unmeasured.parquet")
    (look / "sources").mkdir(exist_ok=True)
    (look / "names.json").write_text("[]\n")
    for name in ("ident2.doc.gz", "ident4.doc.gz", "ident6.doc.gz"):
        with gzip.open(look / "sources" / name, "wt") as f:
            f.write("")
    (look / "sources" / "iau-csn.html").write_text("")
    # stars.bin, meta.json and the star types, by today's exporters.
    env = os.environ | {"ATLAS_DATA": str(depth), "ATLAS_LOOK": str(look)}
    for script in ("export.py", "star_types.py"):
        subprocess.run([sys.executable, str(VIEWER / script)], env=env, check=True, stdout=subprocess.DEVNULL)
    assert (look / "stars.bin").stat().st_size == 16 * len(kind) == 16 * (look / "placement.bin").stat().st_size
    print(f"  {len(kind):,} stars: {int((kind == R.MEASURED).sum()):,} measured, {int((kind == R.ESTIMATED).sum()):,} estimated")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("stage", choices=("thin", "build"))
    parser.add_argument("--estimates", choices=tuple(ESTIMATES), default="gspphot")
    args = parser.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    check_room()
    thin() if args.stage == "thin" else build(args.estimates)
