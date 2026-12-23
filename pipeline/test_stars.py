"""Checks for build_stars.py's Hipparcos merge and the placement of naked-eye stars that miss the bar (#99 far stars).
R CrB (HIP 77442, HD 141527, V 5.89) was drawn from Hipparcos' 0.04 +- 0.37 mas, 25 kpc away and 19 kpc above the
disc, and said Measured; Gaia DR4 has a usable parallax for it. Values are the catalogues' own.
Run: uv run test_stars.py"""
import duckdb
import numpy as np

import build_stars as B
import recipe as R

# R CrB as the catalogues publish it: Hipparcos new reduction, and Gaia DR4 1224565824009709312
HIP = dict(hip=77442, ra_2017=237.1433857620005, dec_2017=28.15669654427958, hp_mag=6.0232, hp_mag_1997=6.0232, varflag=2,
           plx=0.04, e_plx=0.37, vmag=5.89)
GAIA = dict(source_id=1224565824009709312, ra=237.14338177407538, dec=28.15669212754915, phot_g_mean_mag=7.725712299346924,
            parallax=0.7170928392089652, parallax_error=0.1283225268125534, bias=-0.056091339502527766,
            astrometry_origin="all_source_astrometry", ruwe=8.521218299865723, bp_rp=1.5806498527526855)

# --- the match: R CrB is 1.7 magnitudes fainter in Gaia's G than in Hp, outside step 1's window
con = duckdb.connect()
zone = lambda dec: int(np.floor(dec * 1800))
con.execute("CREATE TABLE hip (hip INTEGER, ra_2017 DOUBLE, dec_2017 DOUBLE, hp_mag DOUBLE, hp_mag_1997 DOUBLE, varflag INTEGER, zone_two BIGINT)")
con.execute("CREATE TABLE star (source_id BIGINT, ra DOUBLE, dec DOUBLE, phot_g_mean_mag DOUBLE, duplicate_of BIGINT, zone_two BIGINT)")
rows_hip = [
    (HIP["hip"], HIP["ra_2017"], HIP["dec_2017"], HIP["hp_mag"], HIP["hp_mag_1997"], HIP["varflag"]),
    (1, 10.0, 10.0, 6.0, 6.0, None),        # a double (no variability flag), its Gaia record a component 2 magnitudes fainter
    (2, 20.0, -5.0, 8.0, 8.0, 1),           # a variable whose record is inside step 1's window: step 1 takes it
    (3, 30.0, 40.0, 7.0, 7.0, 3),           # a variable whose nearest record is 0.8 arcsec off: too far for step 1b
]
for h, ra, dec, hp, hp97, vf in rows_hip:
    con.execute("INSERT INTO hip VALUES (?, ?, ?, ?, ?, ?, ?)", [h, ra, dec, hp, hp97, vf, zone(dec)])
rows_star = [
    (GAIA["source_id"], GAIA["ra"], GAIA["dec"], GAIA["phot_g_mean_mag"]),
    (11, 10.0, 10.0 + 0.1 / 3600, 8.0),
    (21, 20.0, -5.0 + 0.3 / 3600, 8.4),
    (31, 30.0, 40.0 + 0.8 / 3600, 8.0),
]
for sid, ra, dec, g in rows_star:
    con.execute("INSERT INTO star VALUES (?, ?, ?, ?, NULL, ?)", [sid, ra, dec, g, zone(dec)])
twice, wider = B.match_hipparcos(con)
got = dict(con.execute("SELECT hip, source_id FROM hip_match").fetchall())
assert got.get(HIP["hip"]) == GAIA["source_id"], got     # R CrB finds its Gaia record
assert 1 not in got and got.get(2) == 21 and 3 not in got, got
assert (twice, wider) == (0, 1), (twice, wider)

# --- the record: Gaia's 0.773 mas corrected, 2.3 times its allowed error, against Hipparcos' 0.04 at 0.74
g_measured = R.is_measured(GAIA["parallax"], GAIA["parallax_error"], GAIA["bias"], GAIA["bias"], GAIA["astrometry_origin"],
                           GAIA["ruwe"], False)
g_allowed = R.allowed_error(GAIA["parallax_error"], GAIA["astrometry_origin"], GAIA["ruwe"])
g_ratio = (GAIA["parallax"] - GAIA["bias"]) / g_allowed
h_measured, h_ratio = HIP["plx"] >= 20 * HIP["e_plx"], HIP["plx"] / (2 * HIP["e_plx"])
assert not g_measured and not h_measured
assert R.better_record([g_measured], [g_ratio], [h_measured], [h_ratio])[0] == "gaia"

# better_record: a measured record wins; then the larger parallax over allowed error; none placeable: neither
br = R.better_record([True, False, False, False, False, True, False],
                     [5.0, 30.0, 2.0, 3.0, np.nan, 20.0, np.nan],
                     [False, True, False, False, False, True, False],
                     [np.nan, 12.0, 3.0, 2.0, 1.5, 25.0, np.nan])
assert list(br) == ["gaia", "hipparcos", "hipparcos", "gaia", "hipparcos", "hipparcos", "neither"], list(br)

# --- the placement: no Bailer-Jones estimate, but Gaia's range has a far end (allowed error 0.43 of the parallax)
rel = g_allowed / (GAIA["parallax"] - GAIA["bias"])
assert R.naked_eye_kind([False], [rel], [np.nan])[0] == R.UNCERTAIN


def batch(**over):
    b = dict(ra=np.array([GAIA["ra"]]), dec=np.array([GAIA["dec"]]), parallax=np.array([GAIA["parallax"]]),
             parallax_error=np.array([GAIA["parallax_error"]]), bias=np.array([GAIA["bias"]]), bp_rp=np.array([GAIA["bp_rp"]]),
             pseudocolour=np.array([np.nan]), phot_g_mean_mag=np.array([GAIA["phot_g_mean_mag"]]),
             measured_placement=np.array([False]), allowed_relative_error=np.array([rel]), hip_naked_eye=np.array([True]),
             est_pc=np.array([np.nan]), est_lo=np.array([np.nan]), est_hi=np.array([np.nan]))
    b.update({k: np.array([v]) for k, v in over.items()})
    return b


c = B.gaia_columns_placed(batch())
d = c["distance_pc"][0]
assert c["placement"][0] == "uncertain" and c["naked_eye"][0]
assert 1000 < d < 2000, d                                                    # about 1.3 kpc, as the literature has it
height = R.galactocentric(np.array([[c["x"][0], c["y"][0], c["z"][0]]]))[0, 2]
assert 700 < height < 1600, height                                           # some 1 kpc above the disc, not 19
assert abs(c["abs_mag_v"][0] - R.absolute_mag(c["v_mag"][0], d)) < 1e-4     # its brightness follows the distance

# an estimate does not move it: its own parallax bounds its distance
c = B.gaia_columns_placed(batch(est_pc=1400.0, est_lo=1250.0, est_hi=1600.0))
assert c["placement"][0] == "uncertain" and abs(c["distance_pc"][0] - d) < 1e-9
# with only Hipparcos' parallax it would have no far limit: then the estimate places it, its range the estimate's, its
# brightness at 10 pc from that distance
c = B.gaia_columns_placed(batch(allowed_relative_error=18.5, est_pc=1400.0, est_lo=1250.0, est_hi=1600.0))
assert c["placement"][0] == "estimated" and c["estimate_from"][0] == "bailer_jones"
assert abs(np.sqrt(c["x"][0] ** 2 + c["y"][0] ** 2 + c["z"][0] ** 2) - 1400.0) < 0.01
assert (c["distance_near_pc"][0], c["distance_far_pc"][0]) == (1250.0, 1600.0)
assert abs(c["abs_mag_v"][0] - R.absolute_mag(c["v_mag"][0], 1400.0)) < 1e-4

# the Hipparcos record alone (0.04 +- 0.74 mas) bounds nothing: without an estimate the star is left out, not at 25 kpc
assert R.naked_eye_kind([False], [2 * HIP["e_plx"] / HIP["plx"]], [np.nan])[0] == R.LEFT_OUT
# a star that is not naked-eye keeps its parallax and is drawn behind the certainty slider, called uncertain
c = B.gaia_columns_placed(batch(hip_naked_eye=False, phot_g_mean_mag=9.0, allowed_relative_error=18.5))
assert c["placement"][0] == "uncertain" and not c["naked_eye"][0]
# a measured star stays measured whatever an estimate says
c = B.gaia_columns_placed(batch(measured_placement=True, est_pc=5000.0, est_lo=4000.0, est_hi=6000.0))
assert c["placement"][0] == "measured" and abs(c["distance_pc"][0] - 1000 / (GAIA["parallax"] - GAIA["bias"])) < 1e-9

# naked_eye_kind: the bar, then a parallax whose range has a far end (allowed error below it), then the estimate, else
# left out. Alnilam's Hipparcos parallax, 1.65 +- 0.45 mas (allowed 0.90, 55 percent), keeps it in Orion's belt; mu Cep's
# Gaia parallax (13 percent, 4,200 ly) goes before Bailer-Jones' 12,200 ly
k = R.naked_eye_kind([True, False, False, False, False, False, False, False],
                     [0.05, 0.13, 0.9 / 1.65, 0.99, 1.0, 18.5, 18.5, np.nan],
                     [np.nan, 3750.0, np.nan, np.nan, 800.0, 800.0, np.nan, np.nan])
assert list(k) == [R.MEASURED, R.UNCERTAIN, R.UNCERTAIN, R.UNCERTAIN, R.ESTIMATED, R.ESTIMATED, R.LEFT_OUT, R.LEFT_OUT], list(k)
print("all checks passed")
