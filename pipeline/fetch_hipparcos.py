"""Fetch the two Hipparcos catalogues from the ESA Gaia archive, anonymously.

    uv run fetch_hipparcos.py                      # both tables
    uv run fetch_hipparcos.py catalogue_1997       # one of them

The new reduction (van Leeuwen 2007) gives direction, parallax and proper motion; the 1997
catalogue adds Johnson V, the spectral type and the double-star flags. Why Hipparcos, and
why these two tables: ticket #5.

The archive's query service can return fewer rows than match, with status OK. So each
table is counted first and the fetch is refused unless it has exactly that many rows.
"""
import sys
import time
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

import duckdb

TAP = "https://gea.esac.esa.int/tap-server/tap/sync"
OUT = Path(__file__).resolve().parent.parent / "data" / "hipparcos"

QUERIES = {
    "new_reduction": (
        "public.hipparcos_newreduction",
        "hip, sn, so, nc, ra, dec, e_ra_rad, e_de_rad, plx, e_plx, pm_ra, pm_de, e_pm_ra, e_pm_de, "
        "f2, var, hp_mag, e_hp_mag, va, b_v, e_b_v, v_i"),
    "catalogue_1997": (
        "public.hipparcos",
        "hip, vmag, r_vmag, varflag, b_v, e_b_v, v_i, e_v_i, hpmag, e_hpmag, hvartype, "
        "ccdm, ncomp, multflag, hd, sptype, "
        # astrometry too: 263 stars are in this catalogue and not in the new reduction
        "ra, de, plx, e_plx, pmra, pmde, e_pmra, e_pmde"),
}


def ask(query, tries=6):
    """One synchronous query; the archive turns anonymous users away when busy, so retry."""
    body = urlencode(dict(REQUEST="doQuery", LANG="ADQL", FORMAT="csv", MAXREC=200000, QUERY=query)).encode()
    for attempt in range(tries):
        try:
            return urlopen(TAP, data=body, timeout=300).read().decode()
        except Exception as error:
            last = error
            time.sleep(20)
    raise RuntimeError(f"archive did not answer: {last}")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    con = duckdb.connect()
    wanted = sys.argv[1:] or list(QUERIES)
    for name in wanted:
        table, columns = QUERIES[name]
        expected = int(ask(f"SELECT COUNT(*) FROM {table}").splitlines()[1])
        csv = ask(f"SELECT {columns} FROM {table}")
        (OUT / f"{name}.csv").write_text(csv)
        con.execute(f"COPY (SELECT * FROM read_csv('{OUT / name}.csv', header = true)) "
                    f"TO '{OUT / name}.parquet' (FORMAT parquet, COMPRESSION zstd)")
        got, distinct = con.execute(
            f"SELECT COUNT(*), COUNT(DISTINCT hip) FROM '{OUT / name}.parquet'").fetchone()
        print(f"{table}: archive counts {expected:,}, fetched {got:,} rows, {distinct:,} Hipparcos numbers")
        if got != expected or distinct != got:
            sys.exit(f"{table}: partial or duplicated result, not trusted")
    (OUT / "_fetched.txt").write_text(time.strftime("%Y-%m-%dT%H:%M:%SZ\n", time.gmtime()))


if __name__ == "__main__":
    main()
