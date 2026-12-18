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


def is_measured(parallax, parallax_error, bias, origin, ruwe, unreliable):
    """Ticket #3's cut (apply G < 14 separately). bias is NaN where the row has none."""
    plx, err, z = (np.asarray(v, float) for v in (parallax, parallax_error, bias))
    has_z = np.isfinite(z)
    corrected = np.where(has_z, plx - np.nan_to_num(z), plx)   # no bias value: uncorrected, the stricter test
    bar = np.where((np.asarray(origin) == "all_source_astrometry") & (np.asarray(ruwe, float) >= 1.4), 26.0, 13.0)
    return (corrected >= bar * err) & ~np.asarray(unreliable, bool)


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
    """Step 3 (display only). Origin at the galactic centre, x-y plane in the galactic midplane."""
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
