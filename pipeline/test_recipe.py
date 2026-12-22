"""Checks for recipe.py. Rows are Gaia DR4 gaia_source values as published.
Run: uv run --with numpy --with astropy python test_recipe.py CIE_xyz_1931_2deg.csv"""
import sys
import numpy as np
import astropy.units as u
from astropy.coordinates import ICRS, Galactocentric, SkyCoord
import recipe as R

# name: ra, dec, l, b, parallax, parallax_error, phot_g_mean_mag, bp_rp, tentative_parallax_bias (mas)
ROWS = {
    "Proxima Cen (DR4 5853498713190525696)":
        (217.38888872823364, -62.67575450923386, 313.9241493046375, -1.9168739635801955,
         768.0238494578335, 0.010181010700762272, 9.022175788879395, 3.8098058700561523, -0.06128897383006901),
    "Barnard's Star (DR4 4472832822427129472)":
        (269.448167362794, 4.743738144628498, 31.0532363566036, 14.088848921277998,
         546.942835356706, 0.01626843586564064, 8.234896659851074, 2.8410892486572266, -0.04713015444027123),
}
EXPECTED_PC = {"Proxima": 1.3019, "Barnard": 1.8282}

# units
assert abs(R.PC_IN_LY - (1 * u.pc).to_value(u.lyr)) < 1e-15

# the rotation: proper, and built from the three defining angles
assert np.allclose(R.A_G @ R.A_G.T, np.eye(3), atol=1e-15) and abs(np.linalg.det(R.A_G) - 1) < 1e-15
ngp = R.A_G.T @ [0, 0, 1]
assert abs(np.degrees(np.arctan2(ngp[1], ngp[0])) % 360 - 192.85948) < 1e-9
assert abs(np.degrees(np.arcsin(ngp[2])) - 27.12825) < 1e-9
gc = R.A_G.T @ [1, 0, 0]
assert abs(np.degrees(np.arctan2(gc[1], gc[0])) % 360 - 266.40499) < 1e-5
assert abs(np.degrees(np.arcsin(gc[2])) + 28.93617) < 1e-5

for name, (ra, dec, l, b, plx, err, g, bp_rp, z) in ROWS.items():
    assert R.is_measured(plx, err, z, z, "all_source_astrometry", 1.0, False)
    d = R.distance_pc(plx, z)
    assert abs(d - EXPECTED_PC[name.split()[0].rstrip("'s")]) < 1e-4, (name, d)
    x, y, zz = R.placement(ra, dec, d)
    # the recipe reproduces the catalogue's own l and b
    assert abs(np.degrees(np.arctan2(y, x)) % 360 - l) < 1e-9 and abs(np.degrees(np.arcsin(zz / d)) - b) < 1e-9
    # astropy's Galactic frame agrees to about 24 mas (1.2e-7 of the distance)
    ap = SkyCoord(ra * u.deg, dec * u.deg, distance=d * u.pc).galactic.cartesian.xyz.to_value(u.pc)
    assert np.abs(ap - [x, y, zz]).max() < 2e-7 * d
    # astropy's Galactocentric frame, parameters pinned
    frame = Galactocentric(galcen_coord=ICRS(ra=266.4051 * u.deg, dec=-28.936175 * u.deg),
                           galcen_distance=R.R0_PC * u.pc, z_sun=R.Z_SUN_PC * u.pc, roll=0 * u.deg)
    ap = SkyCoord(ra * u.deg, dec * u.deg, distance=d * u.pc).transform_to(frame).cartesian.xyz.to_value(u.pc)
    assert np.abs(ap - R.galactocentric([x, y, zz])).max() < 0.02
    # brightness: the Sun's view gives back the catalogue; 10 pc gives the absolute magnitude
    m_abs = R.absolute_mag(g, d)
    assert abs(R.apparent_mag(m_abs, d) - g) < 1e-12 and R.apparent_mag(m_abs, 10.0) == m_abs
    assert abs(R.flux(R.apparent_mag(m_abs, 2 * d)) / R.flux(g) - 0.25) < 1e-12

# the cut: 10 times the allowed error (stated error times 1.3, with 7 microarcseconds in quadrature);
# the RUWE rule doubles the factor, rows without a bias are tested uncorrected, flagged rows are out
assert abs(R.allowed_error(0.1, "gaia_source_environment", np.nan) - np.hypot(0.13, 0.007)) < 1e-15
assert abs(R.allowed_error(0.1, "all_source_astrometry", 1.5) - np.hypot(0.26, 0.007)) < 1e-15
assert abs(R.allowed_error(0.1, "all_source_astrometry", np.float32(1.4)) - np.hypot(0.26, 0.007)) < 1e-15   # a published 1.4 is 1.4
assert abs(R.allowed_error(0.1, "all_source_astrometry", 1.0, True) - np.hypot(0.26, 0.007)) < 1e-15   # flagged: 2.6 too
# certainty (ticket #15): allowed error over corrected parallax; none without a positive corrected parallax
assert abs(R.allowed_relative_error(1.35, -0.05, 0.1, "gaia_source_environment", np.nan) - np.hypot(0.13, 0.007) / 1.4) < 1e-12
assert np.isnan(R.allowed_relative_error(-0.06, -0.05, 0.1, "all_source_astrometry", 1.0))
assert np.isnan(R.allowed_relative_error(0.05, 0.05, 0.1, "all_source_astrometry", 1.0))
# ticket #3's test alone: rows without a bias in gaia_source are tested uncorrected
assert R.passes_stated_error_test(1.3, 0.1, np.nan, "gaia_source_environment", np.nan, False)
assert not R.passes_stated_error_test(1.29, 0.1, np.nan, "gaia_source_environment", np.nan, False)
# the whole cut. A star with no bias in gaia_source is placed with the bias of its all-source twin
assert R.is_measured(1.3, 0.1, np.nan, -0.05, "gaia_source_environment", np.nan, False)       # 1.35 against a bar of 1.3019
assert not R.is_measured(1.3, 0.1, np.nan, np.nan, "gaia_source_environment", np.nan, False)  # no bias anywhere
assert not R.is_measured(1.3, 0.1, np.nan, 0.0, "gaia_source_environment", np.nan, False)     # 1.3 is below 1.3019
assert not R.is_measured(1.29, 0.1, np.nan, -0.05, "gaia_source_environment", np.nan, False)  # fails ticket #3's test
# two far stars of DR4: the one at 15.8 kpc passed ticket #3's test on the bias alone and now fails;
# the one at 10.8 kpc is the farthest that still passes (ticket #14)
assert R.passes_stated_error_test(0.0064, 0.0047, -0.0568, "all_source_astrometry", 1.0, False)
assert not R.is_measured(0.0064, 0.0047, -0.0568, -0.0568, "all_source_astrometry", 1.0, False)
assert R.is_measured(0.0333, 0.0046, -0.0595, -0.0595, "all_source_astrometry", 1.0, False)
assert not R.is_measured(2.0, 0.1, -0.05, -0.05, "all_source_astrometry", 1.5, False)
assert not R.is_measured(2.0, 0.1, -0.05, -0.05, "all_source_astrometry", 1.0, True)

assert np.allclose(R.galactocentric([0, 0, 0]), [-8121.973366, 0.0, 20.8], atol=1e-5)   # the Sun
assert abs(R.flux(0.0) / R.flux(5.0) - 100.0) < 1e-9
assert abs(R.temperature(0.82) - 5684) < 1 and abs(R.temperature(2.8410892) - 3046) < 1
assert abs(R.colour_from_wavenumber(1.76 - 1.61 / np.pi * np.arctan(0.531 * 1.2)) - 1.2) < 1e-12
# tau Ceti: Hipparcos (J1991.25) moved to J2017.5 lands on the Gaia DR4 position
ra, dec = R.propagate(26.02136458671327, -15.939555724635493, -1721.05, 854.16)
sep = SkyCoord(ra * u.deg, dec * u.deg).separation(SkyCoord(26.008308864093664 * u.deg, -15.933324000440605 * u.deg))
assert sep.arcsec < 0.05, sep.arcsec

# Hipparcos rows of stars DR4 also has: predicted Gaia colour and magnitude against the DR4 row
for hp, v_i, gaia_g, gaia_bp_rp in [(9.4901, 2.52, 8.2348967, 2.8410892),     # Barnard's Star (HIP 87937)
                                    (3.6295, 0.82, 3.3090527, 1.0445893)]:    # tau Ceti (HIP 8102)
    assert abs(R.g_from_hp(hp, v_i) - gaia_g) < 0.1 and abs(R.colour_from_v_i(v_i) - gaia_bp_rp) < 0.17

# 1.4 (ticket #99): measured, estimated or left out. The parallax decides first, the estimate only after it.
kind = R.placement_kind([True, True, False, False, False, False, False],
                        [1.0, 1.0, 0.05, 0.05, -0.02, np.nan, 0.05],
                        [np.nan, 950.0, 6000.0, np.nan, 6000.0, 6000.0, 0.0])
assert list(kind) == [R.MEASURED,      # a measured star with no estimate
                      R.MEASURED,      # and one with an estimate: the measurement wins
                      R.ESTIMATED,     # too unsure alone, an estimate, a positive corrected parallax
                      R.LEFT_OUT,      # too unsure alone and no estimate
                      R.LEFT_OUT,      # an estimate, but the corrected parallax is not positive
                      R.LEFT_OUT,      # an estimate, but no corrected parallax at all
                      R.LEFT_OUT]      # an estimate of zero is no estimate
# The same star through both rules: 1.0 mas at 0.05 is measured, at 0.2 it is placed by its estimate.
for error, expected in ((0.05, R.MEASURED), (0.2, R.ESTIMATED)):
    measured = R.is_measured(1.0, error, -0.03, -0.03, "all_source_astrometry", 1.0, False)
    assert R.placement_kind(measured, 1.03, 1200.0) == expected
assert (R.MEASURED, R.ESTIMATED) == (0, 1)   # the bytes of placement.bin

if len(sys.argv) > 1:             # colour needs the CIE table
    cmf = np.loadtxt(sys.argv[1], delimiter=",")
    X, Y, Z = (1.0 / ((cmf[:, 0] * 1e-9) ** 5 * np.expm1(6.62607015e-34 * 299792458.0 /
               (cmf[:, 0] * 1e-9 * 1.380649e-23 * 2856.0)))) @ cmf[:, 1:]
    assert abs(X / (X + Y + Z) - 0.44758) < 1e-4 and abs(Y / (X + Y + Z) - 0.40745) < 1e-4   # CIE illuminant A
    assert np.allclose(R.blackbody_rgb(5772, cmf)[0], [1.0, 0.8764, 0.8202], atol=5e-4)
    grid, table = R.colour_table(cmf)
    i = int(round((np.clip(0.82, -0.6, 5.0) + 0.6) / 0.01))
    assert np.allclose(table[i], R.blackbody_rgb(R.temperature(0.82), cmf)[0])
    hexcol = "#%02x%02x%02x" % tuple(int(round(255 * v)) for v in R.srgb_encode(table[i]))
    assert hexcol == "#fff0e7", hexcol
print("all checks passed")
