"""Checks of the thinned sample's rules (ticket #99), on made-up stars.   uv run test_sample.py"""
import duckdb
import numpy as np

import build_sample as S
import recipe as R


def batch(**columns):
    return {name: np.array(values) for name, values in columns.items()}


# Three stars toward the galactic centre (ra 266.405, dec -28.936), each 1 mas from zero after the bias:
# one measured (with an estimate that disagrees), one too unsure with an estimate, one too unsure without.
stars = batch(
    parallax=[1.0, 1.0, 1.0], parallax_error=[0.02, 0.4, 0.4], bias=[0.0, 0.0, 0.0],
    tentative_parallax_bias=[0.0, 0.0, 0.0], astrometry_origin=["all_source_astrometry"] * 3, ruwe=[1.0, 1.0, 1.0],
    unreliable=[False, False, False], ra=[266.405] * 3, dec=[-28.936] * 3, bp_rp=[1.0, 1.0, 1.0],
    pseudocolour=[np.nan] * 3, phot_g_mean_mag=[12.0, 18.0, 18.0],
    estimate_pc=[5000.0, 8000.0, np.nan], estimate_lower_pc=[4000.0, 7000.0, np.nan], estimate_upper_pc=[6000.0, 9500.0, np.nan])
out = S.sample_columns(stars)
assert list(out["placement_kind"]) == [R.MEASURED, R.ESTIMATED, R.LEFT_OUT]
assert list(out["measured_placement"]) == [True, False, False]
# The measured star stays where its parallax puts it, with the parallax's own bounds; the estimate does not move it.
assert np.isclose(out["distance_pc"][0], 1000.0) and np.isclose(out["x"][0], 1000.0, atol=1.0)
assert np.isclose(out["distance_near_pc"][0], 1000 / 1.02) and np.isclose(out["distance_far_pc"][0], 1000 / 0.98)
# The estimated star is placed at the estimate, with the estimate's bounds, and is dimmer in absolute terms for it.
assert np.isclose(out["distance_pc"][1], 8000.0) and np.isclose(out["x"][1], 8000.0, atol=8.0)
assert (out["distance_near_pc"][1], out["distance_far_pc"][1]) == (7000.0, 9500.0)
assert np.isclose(out["parallax_distance_pc"][1], 1000.0)                       # where the parallax alone would put it
assert np.isclose(out["galactocentric_pc"][1], R.R0_PC - 8000.0, atol=30.0)      # close to the centre, on the Sun's side
assert np.isclose(out["abs_mag_v"][1], out["v_mag"][1] - 5 * np.log10(8000.0 / 10), atol=1e-4)
# Its certainty still says how well the parallax alone places it: 1.3 * 0.4 mas against 1 mas.
assert np.isclose(out["allowed_relative_error"][1], np.hypot(1.3 * 0.4, R.BIAS_FLOOR_MAS))

# A Cloud's star: a probability of 0.5 or more for one Cloud. The list holds NaN for the other Cloud,
# which DuckDB orders above every number, so NaN must not count as a probability.
con = duckdb.connect()
rows = con.execute(f"""SELECT {S.CLOUD_MEMBER} FROM (VALUES (0.9, 'nan'::FLOAT), ('nan'::FLOAT, 0.7), (0.2, 'nan'::FLOAT),
                                                          ('nan'::FLOAT, 0.1), (0.0, 0.0), (0.5, 0.0))
                       AS t(probability_lmc, probability_smc)""").fetchall()
assert [r[0] for r in rows] == [True, True, False, False, False, True], rows

# The depths are nested by their G limits, and the deepest has none.
assert [limit for _, limit in S.DEPTHS] == [17.0, 19.0, None]
print("sample: ok")
