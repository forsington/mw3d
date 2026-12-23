"""One Gaia DR4 row -> placement, colour, brightness. numpy only.
Angles in degrees, parallax in milliarcseconds (mas), distances in parsecs, temperatures in kelvin.
Every function takes scalars or whole columns."""
import numpy as np

PC_IN_LY = 3.2615637771674333      # 1 pc in light-years: (648000/pi au) / (c * 365.25 d)
R0_PC, Z_SUN_PC = 8122.0, 20.8     # Sun to galactic centre; Sun's height above the midplane
HIP_TO_DR4_YEARS = 2017.5 - 1991.25  # Hipparcos epoch J1991.25 -> Gaia DR4 epoch J2017.5

# ICRS -> Galactic rotation (Gaia DR3 documentation, Eq. 4.62; reproduces DR4's l, b).
# Rows: towards the galactic centre, towards galactic rotation, towards the north galactic pole.
A_G = np.array([[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
                [+0.4941094278755837, -0.4448296299600112, +0.7469822444972189],
                [-0.8676661490190047, -0.1980763734312015, +0.4559837761750669]])

# CIE XYZ -> linear sRGB (sRGB primaries, D65 white; rationals from the CSS Color 4 sample code)
XYZ_TO_SRGB = np.array([[12831/3959, -329/214, -1974/3959],
                        [-851781/878810, 1648619/878810, 36519/878810],
                        [705/12673, -2585/12673, 705/667]])


BIAS_FLOOR_MAS = 0.007   # ticket #14: what the bias correction itself is uncertain by, in mas


def poor_fit(ruwe):
    """RUWE at or above 1.4 (ticket #3). Compared in single precision, as Gaia publishes it and as
    the build's SQL compares it: a published 1.4 counts as 1.4."""
    with np.errstate(invalid="ignore"):
        return np.asarray(ruwe, np.float32) >= np.float32(1.4)


GALACTOCENTRIC_LIMIT_PC = 25000.0   # ticket #13: stars placed farther than this from the galactic centre are left out
                                    # (#99: not a cluster's or galaxy's members, which clusters.py places)


def allowed_error(parallax_error, origin, ruwe, unreliable=False):
    """The error a Gaia parallax is allowed for, in mas: the stated error times 1.3, or 2.6 when the
    single-star fit was poor (ticket #3) or Gaia flagged the solution `unreliable_astrometry`
    (ticket #13), with the bias correction's own uncertainty added in quadrature (ticket #14)."""
    err = np.asarray(parallax_error, float)
    poor = ((np.asarray(origin) == "all_source_astrometry") & poor_fit(ruwe)) | np.asarray(unreliable, bool)
    return np.sqrt((np.where(poor, 2.6, 1.3) * err) ** 2 + BIAS_FLOOR_MAS ** 2)


def allowed_relative_error(parallax, bias, parallax_error, origin, ruwe, unreliable=False):
    """A Gaia star's certainty, the number the certainty slider sets (tickets #13, #15): its allowed
    error over its corrected parallax. 0.1 or less is 10 percent. NaN where the corrected parallax
    is not positive: such a star cannot be placed."""
    corrected = np.asarray(parallax, float) - np.asarray(bias, float)
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(corrected > 0, allowed_error(parallax_error, origin, ruwe, unreliable) / corrected, np.nan)


def passes_stated_error_test(parallax, parallax_error, gaia_source_bias, origin, ruwe, unreliable):
    """Ticket #3's test, on gaia_source's own columns: the parallax is at least 13 times its stated
    error, 26 times when the single-star fit was poor, and the row is not flagged. gaia_source_bias
    is NaN where gaia_source has no bias value; that row is tested on the uncorrected parallax."""
    plx, err, z = (np.asarray(v, float) for v in (parallax, parallax_error, gaia_source_bias))
    has_z = np.isfinite(z)
    corrected = np.where(has_z, plx - np.nan_to_num(z), plx)
    bar = np.where((np.asarray(origin) == "all_source_astrometry") & poor_fit(ruwe), 26.0, 13.0)
    return (corrected >= bar * err) & ~np.asarray(unreliable, bool)


def is_measured(parallax, parallax_error, gaia_source_bias, bias, origin, ruwe, unreliable):
    """The cut (apply G < 14 separately). A star has a measured placement when it passes ticket #3's
    test and the parallax it is placed with, parallax - bias, is at least 10 times its allowed error
    (ticket #14). bias is the value the build uses, from gaia_source or from all_source_astrometry;
    a star with none (NaN) is not measured."""
    with np.errstate(invalid="ignore"):
        placed = (np.asarray(parallax, float) - np.asarray(bias, float)
                  >= 10 * allowed_error(parallax_error, origin, ruwe, unreliable))
    return passes_stated_error_test(parallax, parallax_error, gaia_source_bias, origin, ruwe, unreliable) & placed


MEASURED, ESTIMATED, LEFT_OUT = 0, 1, 255   # placement_kind's answers; the first two are the bytes of placement.bin


def placement_kind(measured, corrected_parallax, estimate_pc):
    """1.4 (ticket #99): what a star's distance rests on. MEASURED: is_measured says the parallax is
    good enough alone, and the star is placed at 1000 / (parallax - bias) as before, whatever a
    catalogue of estimates says about it. ESTIMATED: it is not, but a catalogue gives a distance
    estimate (in pc, NaN for none) and the corrected parallax is positive, the limit that has held
    since ticket #15; the star is placed at the estimate. LEFT_OUT: neither."""
    with np.errstate(invalid="ignore"):
        estimate = np.asarray(estimate_pc, float)
        estimated = (estimate > 0) & np.isfinite(estimate) & (np.asarray(corrected_parallax, float) > 0)
    return np.where(np.asarray(measured, bool), MEASURED, np.where(estimated, ESTIMATED, LEFT_OUT)).astype(np.uint8)


UNCERTAIN = 2                       # naked_eye_kind's third answer: placed by a parallax that misses the bar
UNCERTAIN_LIMIT = 1.0               # #99 far stars: an uncertain placement's allowed error is below this share of its parallax


def better_record(gaia_measured, gaia_ratio, hip_measured, hip_ratio):
    """#99 far stars. Which record a Hipparcos star is drawn from: 'gaia', 'hipparcos' or 'neither'. A record with a
    measured placement wins over one without; then the record whose parallax is the larger multiple of its allowed error
    (Gaia's parallax corrected for its bias first; Hipparcos' error doubled). A ratio is NaN where the record has no
    positive parallax: that record cannot be drawn. Before, the smaller allowed error won, whatever the parallax: R CrB
    was drawn from Hipparcos' 0.04 +- 0.74 mas, 25 kpc away."""
    gm, hm = np.asarray(gaia_measured, bool), np.asarray(hip_measured, bool)
    g, h = np.asarray(gaia_ratio, float), np.asarray(hip_ratio, float)
    with np.errstate(invalid="ignore"):
        g_ok, h_ok = np.isfinite(g) & (g > 0), np.isfinite(h) & (h > 0)
        gaia = np.where(gm != hm, gm, g_ok & (~h_ok | (g >= h)))   # ties go to Gaia, as before
    return np.where(gaia & (g_ok | gm), "gaia", np.where(h_ok | hm, "hipparcos", np.where(g_ok, "gaia", "neither")))


def naked_eye_kind(measured, relative_error, estimate_pc):
    """#99 far stars. Where a naked-eye star (V below 6.5) is placed, from its drawn record (better_record). MEASURED:
    the record passes the bar. UNCERTAIN: it does not, but its allowed error is smaller than its parallax, so its
    distance range has a far end: placed at 1000 / parallax and labelled uncertain, its range drawn (Betelgeuse 25,
    Alnilam 55, R CrB 43 percent). ESTIMATED: its range has no far end, and Bailer-Jones gives an estimate: placed there,
    labelled an estimate. LEFT_OUT: neither: a star whose distance has no far limit is not drawn at a guess (R CrB's
    Hipparcos record alone, 0.04 +- 0.74 mas, put it at 25 kpc); the naked-eye list names it, and its card says why.
    The star's own parallax goes before the estimate because Bailer-Jones' photogeometric distances, made for ordinary
    stars, misplace the luminous ones the naked eye sees: mu1 Sco (parallax 754 ly) at 5,500 ly, mu Cep (4,200) at
    12,200, S Mon (920; its cluster is some 2,400) at 13,700."""
    with np.errstate(invalid="ignore"):
        rel, est = np.asarray(relative_error, float), np.asarray(estimate_pc, float)
        estimated = np.isfinite(est) & (est > 0)
        bounded = np.isfinite(rel) & (rel > 0) & (rel < UNCERTAIN_LIMIT)
    return np.where(np.asarray(measured, bool), MEASURED,
                    np.where(bounded, UNCERTAIN, np.where(estimated, ESTIMATED, LEFT_OUT))).astype(np.uint8)


def propagate(ra, dec, pmra, pmdec, years=HIP_TO_DR4_YEARS):
    """Step 0 (Hipparcos rows only). Move a position along its proper motion (mas/yr) by `years`."""
    ra2 = ra + pmra * years / 3.6e6 / np.cos(np.radians(dec))
    return ra2 % 360.0, dec + pmdec * years / 3.6e6


def distance_pc(parallax, bias):
    """Step 1. Distance from parallax. `bias` (tentative_parallax_bias, or ESA's code where the
    column is null) is subtracted from the catalogue parallax."""
    return 1000.0 / (np.asarray(parallax, float) - np.asarray(bias, float))


def placement(ra, dec, dist_pc):
    """Step 2. Sun-centred Galactic Cartesian (x, y, z) in parsecs."""
    ra, dec = np.radians(ra), np.radians(dec)
    u = np.stack([np.cos(dec) * np.cos(ra), np.cos(dec) * np.sin(ra), np.sin(dec)], axis=-1)
    return np.asarray(dist_pc, float)[..., None] * (u @ A_G.T)


def galactocentric(xyz, r0=R0_PC, z_sun=Z_SUN_PC):
    """Step 3. Origin at the galactic centre, x-y plane in the galactic midplane. For display, and
    for leaving out stars placed beyond GALACTOCENTRIC_LIMIT_PC from the centre."""
    s = z_sun / r0
    c = np.sqrt(1.0 - s * s)
    H = np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]])
    return (np.asarray(xyz, float) - [r0, 0.0, 0.0]) @ H.T


def colour_from_wavenumber(nu_eff):
    """BP-RP from `pseudocolour` (1/micron), for rows without bp_rp (Lindegren et al. 2021)."""
    return np.tan(np.pi / 1.61 * (1.76 - np.asarray(nu_eff, float))) / 0.531


def colour_from_v_i(v_i):
    """BP-RP from the Hipparcos V-I colour (Gaia DR3 documentation, photometric relationships; as ticket #5)."""
    v_i = np.asarray(v_i, float)
    return -0.01612 + 1.274 * v_i - 0.08143 * v_i ** 2


def g_from_hp(hp_mag, v_i):
    """Gaia G from the Hipparcos Hp magnitude and V-I colour (same source; as ticket #5)."""
    v_i = np.asarray(v_i, float)
    return hp_mag + 0.01546 - 0.4308 * v_i - 0.01872 * v_i ** 2


def temperature(bp_rp):
    """Step 4a. Temperature from BP-RP (Mucciarelli et al. 2021: dwarfs, [Fe/H] = 0), extended
    beyond its published colour range and clamped to [-0.6, 5.0]."""
    c = np.clip(np.asarray(bp_rp, float), -0.6, 5.0)
    return 5040.0 / (0.4929 + 0.5092 * c - 0.0353 * c * c)


def blackbody_rgb(temp, cmf):
    """Step 4b. Linear sRGB of a blackbody, brightest channel = 1.
    cmf: the CIE 1931 2-degree table as an array with columns nm, xbar, ybar, zbar."""
    h, c, k = 6.62607015e-34, 299792458.0, 1.380649e-23
    lam = cmf[:, 0] * 1e-9
    t = np.atleast_1d(np.asarray(temp, float))[:, None]
    planck = 1.0 / (lam ** 5 * np.expm1(h * c / (lam * k * t)))      # rows: temperatures
    rgb = np.clip(planck @ cmf[:, 1:] @ XYZ_TO_SRGB.T, 0.0, None)    # negative = outside sRGB
    return rgb / rgb.max(axis=1, keepdims=True)


def colour_table(cmf, step=0.01):
    """Colours for every BP-RP from -0.6 to 5.0: compute once, then index per star with
    table[round((clip(bp_rp, -0.6, 5.0) + 0.6) / step)]."""
    grid = np.arange(-0.6, 5.0 + step / 2, step)
    return grid, blackbody_rgb(temperature(grid), cmf)


def srgb_encode(linear):
    """Linear sRGB -> the gamma-encoded values that go in an 8-bit image or a CSS colour."""
    v = np.asarray(linear, float)
    return np.where(v <= 0.0031308, 12.92 * v, 1.055 * np.power(v, 1 / 2.4) - 0.055)


def v_mag(g_mag, bp_rp):
    """Step 5a. Johnson V from Gaia G and BP-RP (Gaia DR3 documentation, Table 5.9;
    checked against DR4's own V - G_RP relation, see the check table)."""
    c = np.clip(np.asarray(bp_rp, float), -0.5, 5.0)
    return g_mag - (-0.02704 + 0.01424 * c - 0.2156 * c ** 2 + 0.01426 * c ** 3)


def absolute_mag(apparent, dist_pc):
    """Step 5b. The magnitude the star would have seen from 10 pc."""
    return apparent - 5.0 * np.log10(np.asarray(dist_pc, float) / 10.0)


def apparent_mag(absolute, camera_dist_pc):
    """Step 5c. The magnitude seen by a camera camera_dist_pc away from the star."""
    return absolute + 5.0 * np.log10(np.asarray(camera_dist_pc, float) / 10.0)


def flux(mag):
    """Step 5d. Linear brightness for the renderer; 1.0 is a magnitude-0 star."""
    return 10.0 ** (-0.4 * np.asarray(mag, float))
