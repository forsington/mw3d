# How a catalogue row becomes a placement, a colour and a brightness

Research for issue #4, written 2026-12-17.

How to read the numbers: a number followed by a link was read at that reference. A number marked *(computed)* was computed for this document, by the snippet below or by a throwaway script against rows fetched from the Gaia archive with anonymous queries. Every computed number that matters is in the [check table](#checks).

Everything was checked on Gaia DR3, as the ticket asks. Gaia DR4 was published on 2 December 2026 and is already in the archive. The recipe is the same for DR4 with three column substitutions; see [Surfaced](#surfaced).

## Answer

A catalogue row gives a direction on the sky (`ra`, `dec`), a parallax, a magnitude and a colour. Six steps turn that into what the atlas draws. Steps 1 and 2 give the placement, step 4 the colour, step 5 the brightness.

**Step 0. Bring Hipparcos rows to Gaia's date.** Gaia DR3 gives each star's position on the date J2016.0, Hipparcos on J1991.25, and stars move. Move each Hipparcos position along its proper motion by 24.75 years:

    ra_2016  = ra  + pm_ra * 24.75 / (3 600 000 * cos(dec))        (degrees; pm in mas/yr)
    dec_2016 = dec + pm_de * 24.75 / 3 600 000

Gaia rows need nothing. Choice made: propagate, although skipping it changes nothing the eye can see (at most 4.3 arcminutes on the sky and 0.003 pc in space, *computed*). It costs one line, and matching a Hipparcos star to its Gaia row does not work without it.

**Step 1. Distance from parallax.** Parallax is the angle by which the star appears to shift as the Earth goes around the Sun. With the parallax in milliarcseconds (mas), the distance in parsecs is

    d = 1000 / (parallax - Z)

Z is the parallax zero point: Gaia's parallaxes are all slightly too small, by an amount that depends on the star's magnitude, colour and position on the sky. For Gaia DR3, Z comes from the function Gaia's astrometry team published (the `gaiadr3-zeropoint` package), and is -0.017 mas where that function is undefined. For Hipparcos rows Z = 0.

Choice made: this inverse-parallax distance with the zero point removed, not the Bailer-Jones distances. The Bailer-Jones catalogue combines each parallax with a model of how stars are spread through the galaxy, which in the glossary's words makes an estimated placement. The zero point is a calibration of the instrument, not a model of the galaxy, so applying it keeps the placement measured. The choice holds while the parallax is at least 10 times its error; in that range the two methods differ by 1.6% of the distance or less in the median (*computed*). The star card shows the range `1000 / (parallax - Z ± parallax_error)`.

**Step 2. Placement.** Turn the direction into a unit vector, rotate it from the equatorial axes of the catalogue (ICRS) to Galactic axes, and scale by the distance:

    u = (cos(dec) cos(ra),  cos(dec) sin(ra),  sin(dec))

        | -0.0548755604162154  -0.8734370902348850  -0.4838350155487132 |
    A = | +0.4941094278755837  -0.4448296299600112  +0.7469822444972189 |
        | -0.8676661490190047  -0.1980763734312015  +0.4559837761750669 |

    (x, y, z) = d * A u

The Sun is at the origin, x points to the galactic centre, y in the direction the galaxy rotates, z to the north galactic pole. The axes are right-handed and the unit is the parsec.

Choice made: store this Sun-centred Galactic placement, in parsecs, as 32-bit floats. Every measurement is Sun-centred, so this form contains nothing but the measurement. The matrix is the one Gaia itself uses, so it reproduces the catalogue's own `l` and `b` columns exactly.

**Step 3. Galactocentric, for the pull-out view only.** Shift the origin to the galactic centre and tilt by a seventh of a degree, so that the galaxy's midplane becomes the plane z = 0:

    R0 = 8122 pc,  z_sun = 20.8 pc,  s = z_sun / R0,  c = sqrt(1 - s*s)
    X =  c * (x - R0) + s * z
    Y =  y
    Z = -s * (x - R0) + c * z

The Sun lands at (-8121.97, 0, +20.8) pc. Choice made: compute this in the viewer, do not store it. R0 and z_sun are measured numbers that get revised; kept out of the stored placement, a revision changes two constants.

**Step 4. Colour.** Take the colour index `bp_rp` (the star's blue magnitude minus its red magnitude; larger is redder), convert it to a temperature, and take the colour of a glowing body of that temperature:

    C = clip(bp_rp, -0.6, 5.0)
    T = 5040 / (0.4929 + 0.5092 C - 0.0353 C^2)        (kelvin)
    RGB = linear sRGB of a blackbody at T, scaled so that its largest channel is 1

The last line is a 561-entry lookup table, built once from Planck's law and the CIE 1931 colour matching functions. Where `bp_rp` is missing (0.7% of stars with parallax at least 10 times its error, *computed*), compute C from the row's `pseudocolour` column; where that is missing too, draw the star with the Sun's temperature (5772 K) and say so on its card. Hipparcos rows get C from their V-I colour.

Choice made: the observed colour, through one formula, for every star. The alternative, Gaia's own temperature column `teff_gspphot`, is missing for 12 to 25% of the stars the atlas would draw (*computed*) and has dust removed, which would not match a brightness that has dust left in. The colour is the star's physical colour on a display whose white is daylight; how saturated it should look is a matter of taste and belongs to #9.

**Step 5. Brightness.** Magnitudes are logarithmic and run backwards: 5 magnitudes fainter is exactly 100 times less light. Four lines:

    V     = G - (-0.02704 + 0.01424 C - 0.2156 C^2 + 0.01426 C^3)    Gaia's G band to the eye's V band
    M     = V - 5 log10(d / 10)                                      absolute magnitude: as seen from 10 pc
    m_cam = M + 5 log10(d_cam / 10)                                  as seen by a camera d_cam parsecs away
    flux  = 10^(-0.4 m_cam)                                          linear; 1.0 is a magnitude-0 star

For a shader the last two lines are one: `flux = 10^(-0.4 M) * (10 / d_cam)^2`, the inverse-square law. Store `10^(-0.4 M)` per star. With the camera at the Sun the result is the catalogue's own magnitude, to rounding.

Choice made: draw in V, because V is what the eye sees and Gaia's G band also counts red and near-infrared light, which makes red stars look brighter than they do in the sky (Barnard's Star: G 8.19, V 9.59, *computed*). The star's radius and luminosity play no part in drawing; they go on the card where Gaia publishes them.

**Step 6. Dust: do nothing.** Dust between a star and the Sun dims and reddens it. The catalogue's magnitudes and colours are what arrives at the Sun, dust included, so the sky seen from the Sun is right without any correction. Seen from anywhere else, every star keeps the dimming and reddening of its path to the Sun. For the stars brighter than G = 14.5 that Gaia has a dust value for, that is a factor 1.34 in brightness in the median and 2.65 for one star in six (*computed*); within 500 pc it is a factor 1.1.

Choice made: no correction in the prototype. Removing the dust needs a model-derived value per star that is missing for 12 to 25% of them, and to be right from another viewpoint the dust along the new line of sight would have to be put back from a three-dimensional dust map. Keep Gaia's dust columns for the card.

**Units.** Parsecs inside, light-years on screen: 1 pc = 3.2615637771674333 ly (*computed* from the IAU definitions).

**What to store per star**, so that the card can show how each derived value came about: the catalogue and record id, the published values with their errors, the zero point used and whether it came from the function or the fallback, the distance, which colour path was taken, C, T and V.

## Findings, step by step

### Step 0: epoch

- Gaia DR3 positions are "in ICRS at the reference epoch `ref_epoch`", and the reference epoch of DR3 is J2016.0 ([gaia_source data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html), [DR3 contents](https://www.cosmos.esa.int/web/gaia/dr3)). The Hipparcos new reduction in the Gaia archive (`public.hipparcos_newreduction`) gives ICRS positions at epoch J1991.25, per the column descriptions of that table in the [archive](https://gea.esac.esa.int/archive/). Both are in the same frame, so only the date differs.
- The rigorous propagation, which also accounts for the star coming closer or receding, is in the [Gaia DR3 documentation, section 4.1.7](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu3ast/sec_cu3ast_intro/ssec_cu3ast_intro_tansforms.html). astropy implements it as [`SkyCoord.apply_space_motion`](https://docs.astropy.org/en/stable/coordinates/apply_space_motion.html), which takes the radial velocity as zero when none is given. The archive offers the same as an ADQL function, `ESDC_EPOCH_PROP` ([archive help](https://www.cosmos.esa.int/web/gaia-users/archive/writing-queries)).
- Size of the effect *(computed)*: among 19 bright and nearby stars the largest movement over 24.75 years is Barnard's Star, 4.27 arcminutes; then 61 Cygni A 2.19, Proxima 1.59, Arcturus 0.94, Sirius 0.55. The Moon is 30 arcminutes across. In space the largest shift is 0.003 pc (Arcturus).
- The two-line formula against the rigorous one *(computed, five stars found in both catalogues)*: they agree to 0.01 arcsecond. After propagation the Hipparcos position lands within 0.02 to 0.46 arcsecond of the Gaia position. The worst case is Barnard's Star, and there the remainder is the radial velocity: with it, 0.06 arcsecond.
- Proper motion in both catalogues already includes the cos(dec) factor, hence the division in the `ra` line ([gaia_source data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html), `pmra`).

### Step 1: distance

**The zero point.** Gaia's parallaxes of quasars, which are too far away to have any, come out at a median of about -0.017 mas ([Lindegren et al. 2021](https://arxiv.org/abs/2012.01742)). The same paper gives the offset as a function of magnitude, colour and ecliptic latitude, separately for five-parameter and six-parameter solutions, with a range of roughly -0.09 to +0.04 mas for five-parameter solutions, and states that the corrected parallax is the catalogue value minus the function. The authors call the function tentative and leave its use to the reader's judgement. An independent test found that it over-corrects stars brighter than about G = 10.8 by 0.015 ± 0.003 mas ([Zinn 2021](https://arxiv.org/abs/2101.07252)).

The function is published as code ([Gaia EDR3 code page](https://www.cosmos.esa.int/web/gaia/edr3-code), [repository](https://gitlab.com/icc-ub/public/gaiadr3_zeropoint), package `gaiadr3-zeropoint`). Its inputs are five `gaia_source` columns:

```python
from zero_point import zpt
zpt.load_tables()
ok = (aps == 31) | (aps == 95)          # astrometric_params_solved; the package raises on any other value
z = np.full(len(g), -0.017)             # fallback: the global value
z[ok] = zpt.get_zpt(g[ok], nu_eff[ok], pseudocolour[ok], ecl_lat[ok], aps[ok], _warnings=False)
z[~np.isfinite(z)] = -0.017             # outside the function's range it returns NaN
```

The package states its valid range as 6 < G < 21, with `nu_eff_used_in_astrometry` between 1.1 and 1.9 or `pseudocolour` between 1.24 and 1.72. In a random sample of 1975 stars with G < 14.5 and parallax over error above 5, the function was defined for 99.9% and its median was -0.036 mas *(computed)*.

What it does to a distance *(computed)*: the relative change is about Z in mas times the distance in kiloparsecs. At -0.036 mas that is 0.4% at 100 pc and 3.6% at 1 kpc. The constant -0.017 mas in place of the function leaves the bright sample's distances 1.9% too long in the median and up to 14% for the worst 2.5% of stars.

**Inverse parallax against Bailer-Jones.** [Bailer-Jones et al. 2021](https://arxiv.org/abs/2012.05220) publish distances for 1.47 billion stars (archive table `external.gaiaedr3_distance`), each the median of a probability distribution that combines the zero-point-corrected parallax with a prior built from a model of the galaxy. They write that for positive parallaxes with relative error below 0.1 "the inverse parallax is often a reasonably good distance estimate for many purposes (when using a suitable parallax zeropoint)", that this applies to 98 million stars, and that their estimates "converge to 1/ϖ" as the relative error goes to zero. [Luri et al. 2018](https://arxiv.org/abs/1804.09376) say the same from the other side: the inverse parallax "rapidly becomes significantly biased" once the relative error passes 0.1.

Difference of each method from the Bailer-Jones `r_med_geo`, as a percentage of the distance *(computed; 2000 random rows per line; the first three samples lie 1.2 to 1.9 kpc away at G of 16 to 18)*:

| Sample | 1/(ϖ - Z), Z from the function | 1/(ϖ + 0.017) | plain 1/ϖ |
| --- | --- | --- | --- |
| relative error 5% (ϖ/σ 19 to 21) | median -0.5, 95% of stars within -2.0 to +1.0 | +1.2 | +3.3 |
| relative error 10% (ϖ/σ 9.5 to 10.5) | median -1.6, within -5.5 to +1.7 | +0.3 | +3.0 |
| relative error 20% (ϖ/σ 4.75 to 5.25) | median -6.3, within -18.9 to +3.9 | -4.7 | -1.9 |
| G < 14.5, ϖ/σ > 5 (median relative error 2.2%) | median -0.08, within -2.6 to +0.9 | not computed | +3.6 |

Read: with the zero point from the function and a relative error of 10% or less, inverse parallax and Bailer-Jones agree to within their own error bars (the median difference is 0.18 of the Bailer-Jones half-width at 10%). At 20% the inverse parallax is 6% shorter in the median and 19% shorter in the tail. Plain 1/ϖ without a zero point is 3% too long at every error level, which is the zero point itself.

So the rule for #3: a measured placement needs parallax over error of at least 10. A random sample puts about 98.5 million DR3 stars above that line *(computed; 163,185 of 3,000,000 random rows, scaled to the 1,811,709,771 rows of DR3)*, which agrees with the 98 million Bailer-Jones et al. state; about 22 million of them are brighter than G = 14.5.

Three practical points:

- A selection on parallax over error is itself a small bias: stars whose parallax happened to scatter upwards pass, and their distances come out short ([Luri et al. 2018](https://arxiv.org/abs/1804.09376), section 3.3). In a toy simulation the median ratio of computed to true distance was 0.99 at ϖ/σ of 20 and 0.96 at 10 for stars spread evenly through space, and the sign flipped for a thin disc *(computed, my own simulation)*. At a threshold of 10 this stays under the star's own 10% error.
- 0.01% of stars above the threshold have no `phot_g_mean_mag` *(computed)*. They cannot be drawn; drop them.
- A negative or missing parallax gives no distance. The threshold already excludes both.

**Gaia Sky** does the same arithmetic in its catalogue builder: parallax minus a zero point, `dist = 1000 / plx`, with the option to take a supplied distance instead, and a cut on relative parallax error ([gaiasky-catgen, `load.rs`](https://codeberg.org/gaiasky/gaiasky-catgen)). Its zero-point option defaults to 0.

### Step 2: frames and the rotation

- Gaia's `ra` and `dec` are in ICRS, the equatorial frame fixed to distant quasars ([gaia_source data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)).
- The Galactic frame is defined by three angles, which the Gaia documentation says "should be regarded as exact": the north galactic pole at ra 192.85948°, dec +27.12825°, and the longitude of the ascending node 32.93192°. The matrix in step 2 is that definition written out ([Gaia DR3 documentation, section 4.1.7, Eq. 4.62](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu3ast/sec_cu3ast_intro/ssec_cu3ast_intro_tansforms.html)). Rebuilding the matrix from the three angles reproduces the printed digits to 3e-16 *(computed)*.
- Applied to 10,291 fetched DR3 rows, the matrix reproduces the catalogue's `l` and `b` to 1e-13 degree, which is floating-point rounding *(computed)*. The same holds for 173 DR4 rows.
- astropy's [`Galactic`](https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactic.html) frame is defined through the older FK5 system and differs from Gaia's by a constant 24 milliarcseconds *(computed: median 23.6, maximum 24.9)*. That is 0.0001 pc at 1 kpc and of no consequence, but it means astropy's output and the catalogue's `l`, `b` do not match digit for digit. The matrix does.
- 32-bit floats: the spacing between adjacent representable values is 0.00006 pc at 1 kpc and 0.001 pc at 10 kpc *(computed)*, far below any parallax error. Whether 32 bits are enough for the camera arithmetic in the viewer is a separate matter, see Surfaced.
- Gaia Sky stores positions in equatorial axes with 1 unit = 10⁹ m ([Gaia Sky, internal reference system](https://gaia.ari.uni-heidelberg.de/gaiasky/docs/master/Internal-reference-system.html)) and builds its Galactic rotation from the same three angles ([gaiasky-catgen, `coord.rs`](https://codeberg.org/gaiasky/gaiasky-catgen)). Galactic axes are chosen here because the pull-out view and the Milky Way band are easier to reason about when the galaxy's plane is a coordinate plane.

### Step 3: the Sun's place in the galaxy

astropy's [`Galactocentric`](https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactocentric.html) frame needs four numbers. Its current defaults and their origins:

| Parameter | Value | Measured by |
| --- | --- | --- |
| direction of the galactic centre, `galcen_coord` | ra 266.4051°, dec -28.936175° | [Reid & Brunthaler 2004](https://arxiv.org/abs/astro-ph/0408107) |
| distance to it, `galcen_distance` | 8.122 kpc (± 0.031) | [GRAVITY Collaboration 2018](https://arxiv.org/abs/1807.09409), Table A.1 |
| Sun's height above the midplane, `z_sun` | 20.8 pc (± 0.3) | [Bennett & Bovy 2019](https://arxiv.org/abs/1809.03507) |
| `roll` | 0° | convention |

- These are the values astropy 8.0.3 returns when asked *(computed)*. The [documentation of the defaults](https://docs.astropy.org/en/stable/api/astropy.coordinates.galactocentric_frame_defaults.html) still calls the older set (8.3 kpc, 27 pc) "the current default", so pass all four explicitly and never rely on the default.
- `galcen_coord` is the direction of Galactic longitude 0, latitude 0 as Reid & Brunthaler give it (17h45m37.224s, -28°56′10.23″), not the direction of the black hole Sagittarius A* itself. The step-2 matrix puts longitude 0, latitude 0 within 0.33 arcsecond of it *(computed)*.
- What astropy does, from its [description of the transformation](https://docs.astropy.org/en/stable/coordinates/galactocentric.html): rotate ICRS so that x points at `galcen_coord`, subtract the distance along x, then tilt about y by the angle whose sine is `z_sun / galcen_distance` (0.1467°, *computed*). As bare numbers:

      R = | -0.0548739561755  -0.8734371822248  -0.4838350314320 |
          | +0.4941107627040  -0.4448286178025  +0.7469819642829 |
          | -0.8676654903324  -0.1980782408318  +0.4559842183621 |

      p = R * (d * u) - (8122, 0, 0)
      (X, Y, Z) = (c * p.x + s * p.z,  p.y,  -s * p.x + c * p.z)      with s = 20.8 / 8122, c = sqrt(1 - s*s)

  This matrix was built from the formulas on that page and agrees with astropy's output to 4e-12 pc *(computed)*.
- R differs from the step-2 matrix A by a rotation of 0.45 arcsecond *(computed)*, because the two were defined from slightly different numbers. Step 3 uses A, so that one rotation serves both frames. The price is a difference from astropy of at most 0.022 pc anywhere within 10 kpc *(computed, 5000 random points)*, 1400 times smaller than the 31 pc uncertainty of R0. Use R when the result must equal astropy's digit for digit.
- Why not store Galactocentric: the stored value would carry R0 and z_sun, which were 8.3 kpc and 27 pc in astropy before version 4.0 and are 8.122 kpc and 20.8 pc now. Sun-centred values never need recomputing, and they are small numbers near the Sun, where the stars with good parallaxes are and where 32-bit floats are finest.

The astropy calls, tested against the bare-matrix snippet:

```python
import astropy.units as u
from astropy.coordinates import ICRS, Galactocentric, SkyCoord
from astropy.time import Time

# Barnard's Star, Gaia DR3 row; distance from step 1
star = SkyCoord(ra=269.44850252543836 * u.deg, dec=4.739420051112412 * u.deg, distance=1.8281 * u.pc,
                pm_ra_cosdec=-801.5509783684709 * u.mas / u.yr, pm_dec=10362.394206546573 * u.mas / u.yr,
                radial_velocity=-110.46822 * u.km / u.s, obstime=Time(2016.0, format="jyear"), frame="icrs")

# step 0: move a row to another epoch (leave radial_velocity out when the row has none)
at_1991 = star.apply_space_motion(new_obstime=Time(1991.25, format="jyear"))

# step 2: Sun-centred Galactic Cartesian, parsecs
xyz = star.galactic.cartesian.xyz.to_value(u.pc)           # [1.51907827, 0.91453868, 0.44493798]

# step 3: Galactocentric, every parameter pinned
frame = Galactocentric(galcen_coord=ICRS(ra=266.4051 * u.deg, dec=-28.936175 * u.deg),
                       galcen_distance=8122 * u.pc, z_sun=20.8 * u.pc, roll=0 * u.deg)
gc = star.transform_to(frame).cartesian.xyz.to_value(u.pc)  # [-8120.45315, 0.914537, 21.24105]

# units
ly = (1.8281 * u.pc).to_value(u.lyr)                        # 5.962464741039785
```

The snippet's `placement` gives [1.51907835, 0.91453853, 0.44493804] for the same row: the seventh digit differs because of the 24 milliarcseconds above. Moved back to 1991.25, the Gaia row lands 0.002 arcsecond from the Hipparcos position *(computed)*.

### Step 4: colour

**What the catalogue has.** `bp_rp` is `phot_bp_mean_mag - phot_rp_mean_mag`, the magnitude through Gaia's blue filter minus the magnitude through its red one ([gaia_source data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). The Sun's is 0.82 ([Casagrande & VandenBerg 2018](https://arxiv.org/abs/1806.01953)).

**Who lacks which column** *(computed, from counts over random subsets of `gaia_source`; the method reproduces the published all-catalogue counts)*:

| Stars | missing `bp_rp` | missing `teff_gspphot` and `ag_gspphot` | missing `phot_g_mean_mag` |
| --- | --- | --- | --- |
| all 1.81 billion | 14.9% | 74.0% | 0.3% |
| ϖ/σ > 5 (about 193 million) | 1.37% | 16.2% | 0.02% |
| ϖ/σ > 10 (about 98.5 million) | 0.69% | 12.3% | 0.01% |
| ϖ/σ > 20 (about 48.9 million) | 0.50% | 14.9% | not computed |
| G < 14.5 and ϖ/σ > 10 (about 21.9 million) | 0.27% | 25.0% | 0 |

The first row follows from the [published counts](https://www.cosmos.esa.int/web/gaia/dr3): 1,811,709,771 stars, of which 1,806,254,432 have G, 1,542,033,472 BP, 1,554,997,939 RP and 470,759,263 a GSP-Phot temperature. The temperature column thins out among bright stars because the method loses completeness there ([Andrae et al. 2023](https://arxiv.org/abs/2206.06138)).

**Colour to temperature.** [Mucciarelli, Bellazzini & Massari 2021](https://arxiv.org/abs/2106.03882) fit `5040 / T = b0 + b1 C + b2 C² + ...` to stars with temperatures known by an independent method. The step-4 formula is their fit for dwarf stars at solar metallicity (b0 = 0.4929, b1 = 0.5092, b2 = -0.0353), published for C between 0.39 and 1.50 with a scatter of 61 K. The recipe uses it over the whole range -0.6 to 5.0, which is an extrapolation. Checked *(computed)*:

- Against the [Mamajek table of mean dwarf colours and temperatures](https://www.pas.rochester.edu/~emamajek/EEM_dwarf_UBVIJHK_colors_Teff.txt) (63 rows): within 2.5% for C from 0.39 to 1.5, within 4% from 1.5 to 2.5, 5 to 10% too cool from 2.5 to 4, and up to 10% too hot below 0.39. Below C = -0.12 the table has no rows and the formula is untested.
- Against `teff_gspphot` for 1319 stars with almost no dust (`ag_gspphot` < 0.1): median ratio between 0.985 and 1.04 in every colour range.
- The Sun's colour 0.82 gives 5684 K; its nominal temperature is 5772 K ([IAU 2015 Resolution B3](https://arxiv.org/abs/1605.09788)).

A 10% error in temperature is a small error in colour at the hot end, where all stars are blue-white, and a visible but harmless one at the cool end (2337 K against 2600 K are both orange).

The clip at -0.6 is physical: a blackbody's `bp_rp` approaches -0.604 as its temperature goes to infinity *(computed from the [Gaia passbands](https://www.cosmos.esa.int/web/gaia/edr3-passbands))*, and the formula's temperature runs away below that. The clip gives 28,854 K at the blue end and 2337 K at the red end *(computed)*.

**A path that was tried and rejected.** Choosing the blackbody whose own `bp_rp` equals the star's, computed through Gaia's passbands, looks more direct. It is wrong for cool stars: it gives 2291 K at C = 3.0 where real stars are near 3000 K, and 5955 K for the Sun's colour *(computed)*. Stars are not blackbodies, and the empirical fit above absorbs the difference.

**Temperature to RGB.** Multiply Planck's law by the three CIE 1931 colour matching functions ([CIE table](https://cie.co.at/datatable/cie-1931-colour-matching-functions-2-degree-observer), 360 to 830 nm in 1 nm steps), sum over wavelength to get X, Y, Z, convert with the sRGB matrix ([CSS Color 4 sample code](https://drafts.csswg.org/css-color-4/conversions.js)), set negative channels to 0, and divide by the largest channel. The result is linear light. It must go through the sRGB transfer function exactly once before it reaches the screen: either the renderer works in linear light and encodes at the end, or the colours are encoded when the table is built, never both. Checked *(computed)*:

- 2856 K gives chromaticity (0.44754, 0.40743); CIE standard illuminant A, which is defined as that blackbody, is (0.44758, 0.40745).
- Against the [colour-science](https://www.colour-science.org/) library at 12 temperatures: largest difference in a linear channel 0.00025.
- Against [Mitchell Charity's blackbody table](http://www.vendian.org/mncharity/dir3/blackbody/): chromaticity within 0.0054 from 2000 to 40,000 K; 5800 K gives #fff1eb here and #fff1e7 there.

Resulting colours, sRGB-encoded *(computed)*: 2337 K #ff9d3c, 3000 K #ffb86d, 5772 K #fff1ea, 6500 K #fff8fe, 10,000 K #cdd9ff, 28,854 K #a3bcff. Barnard's Star comes out #ffb970, a Sun-like star #fff0e7, Alcyone #d7e0ff.

**The fallbacks.**

- No `bp_rp`: the astrometric solution estimated a colour of its own, `pseudocolour`, for six-parameter solutions. It converts with `C = tan((π / 1.61) (1.76 - ν)) / 0.531` ([Lindegren et al. 2021, astrometric solution](https://arxiv.org/abs/2012.03380), Eq. 4). All 77 sample rows without `bp_rp` had it. Its quality *(computed, rows that have both)*: for G < 15 the median error in C is +0.003 with two thirds of rows within -0.07 to +0.21; for G of 15 to 17, -0.012 and -0.08 to +0.07; fainter than 17 it is poor (median +0.36).
- Neither: 5772 K, flagged on the card.
- Hipparcos rows: `C = -0.01612 + 1.274 (V-I) - 0.08143 (V-I)²` ([Gaia DR3 documentation, photometric relationships, Table 5.8](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html), scatter 0.082 mag, valid for V-I from -0.5 to 3.5). On five stars with both a Hipparcos and a Gaia row it predicts Gaia's C within 0.08 to 0.28 *(computed)*. The relation from B-V in the same documentation fails for red dwarfs (it gives 1.93 for Barnard's Star, whose C is 2.83, *computed*), so use V-I.

**Gaia Sky** follows the same chain with different parts: colour, minus reddening when the row has it, to temperature by the polynomial of [Jordi et al. 2010](https://arxiv.org/abs/1008.0815) up to C = 1.5 and a straight line down to 3000 K beyond, then to RGB ([gaiasky-catgen, `load.rs`](https://codeberg.org/gaiasky/gaiasky-catgen); [gaiasky, `ColorUtils.java`](https://codeberg.org/gaiasky/gaiasky)). Its RGB comes from a table computed from model star spectra in place of a blackbody ([Harre & Heller 2021](https://arxiv.org/abs/2101.06254), who find "significant deviations" from blackbody colours and that red dwarfs look orange, not red). That table is the obvious refinement if blackbody colours look wrong.

### Step 5: brightness

- **Bands.** Gaia's magnitudes are on the Vega scale ([gaia_source data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). The conversion to Johnson V in step 5 is the polynomial of the [Gaia DR3 documentation, Table 5.9](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html), with a scatter of 0.030 mag for C between -0.5 and 5.0. Against the Mamajek table it holds to 0.05 mag up to C = 2.5 and then makes red dwarfs too faint, by 0.15 mag at C = 3.2 and 0.33 at C = 4.5 *(computed)*. 0.33 mag is a factor 1.36 in a star nobody sees without a telescope.
- **Hipparcos rows** have the magnitude Hp, not G. `G = Hp + 0.01546 - 0.4308 (V-I) - 0.01872 (V-I)²` (same documentation, Table 5.8, scatter 0.082 mag) puts them on Gaia's scale, after which they follow step 5 like any other row. On five stars with both rows the predicted G is within 0.03 to 0.11 mag of Gaia's *(computed)*.
- **Absolute magnitude** is the magnitude the star would have from 10 pc. Gaia's own papers write the same formula as `M_G = G + 5 + 5 log10(ϖ / 1000)` ([Gaia Collaboration, Babusiaux et al. 2018](https://arxiv.org/abs/1804.09378)).
- **From the camera.** Light spreads over a sphere, so flux falls with the square of the distance; in magnitudes that is `+5 log10` of the distance ratio. Checked *(computed)*: camera at the Sun's distance returns the catalogue magnitude; at 10 pc it returns M; doubling the distance adds 1.5051 mag and multiplies the flux by 0.2500; 5 mag is a factor 100.
- **The range is large.** A magnitude -1 star and a magnitude 20 star differ by a factor of 250 million *(computed)*. The renderer has to compress that; how is a matter for #7 and #9. The recipe ends at linear flux.
- **Radius and luminosity.** A star is a point at any distance the camera will reach: the Sun seen from 1 pc is 0.009 arcsecond across *(computed from the nominal solar radius of [IAU 2015 Resolution B3](https://arxiv.org/abs/1605.09788))*. Luminosity in solar units is `10^(-0.4 (M_bol - 4.74))`, where M_bol is the absolute magnitude over all wavelengths ([IAU 2015 Resolution B2](https://arxiv.org/abs/1510.06262)). Gaia publishes both as model outputs in a second table, `gaiadr3.astrophysical_parameters`: `lum_flame` and `radius_flame`, derived from G, the dust value, the distance and the GSP-Phot temperature ([data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_astrophysical_parameter_tables/ssec_dm_astrophysical_parameters.html)). They exist for 74.8% of stars with G < 14.5 and ϖ/σ > 10 *(computed, 48,255 rows)*. They are for the card only.

### Step 6: dust

- **What Gaia offers.** `ag_gspphot` is the dimming in the G band in magnitudes and `ebpminrp_gspphot` the reddening of `bp_rp`, both fitted to the star's low-resolution spectrum "assuming source is a single star" ([gaia_source data model](https://gea.esac.esa.int/archive/documentation/GDR3/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). The fit cannot fully separate a hot star behind dust from a cool star without dust, and the dust value is never negative, so it is biased high where there is little dust ([Andrae et al. 2023](https://arxiv.org/abs/2206.06138)). Coverage is in the step-4 table: missing for 12% of stars with ϖ/σ > 10 and for 25% of those brighter than G = 14.5.
- **Size** *(computed; 1469 random stars with G < 14.5, ϖ/σ > 5 and a dust value; half of them lie between 500 and 3200 pc)*:

| Stars | `ag_gspphot`, median | True brightness understated by |
| --- | --- | --- |
| all | 0.32 mag (one in six above 1.06, one in twenty above 1.87) | ×1.34 (×2.65, ×5.59) |
| nearer than 500 pc | 0.10 to 0.12 | ×1.1 |
| 500 to 1000 pc | 0.17 | ×1.17 |
| 1 to 2 kpc | 0.38 | ×1.42 |
| beyond 2 kpc | 0.90 | ×2.29 |
| within 10° of the galactic plane | 0.77 | ×2.0 |
| more than 30° from it | 0.07 | ×1.07 |

  The reddening has a median of 0.17 mag in `bp_rp` (one in six above 0.57). Through step 4 that makes the median star 8% too cool, one in six 23% too cool *(computed)*.
- **From the Sun** nothing is wrong. The dark lanes of the Milky Way band appear by themselves, because the stars behind them are dim or absent in the catalogue.
- **From elsewhere** the error is the table above: stars near the Sun are right, stars a kiloparsec away are a few tenths of a magnitude too faint and slightly too red, and it is worst in the plane. The dark lanes stay attached to the stars, not to the dust.
- **Cost of correcting.** Subtracting `ag_gspphot` and `ebpminrp_gspphot` is two lines; Gaia Sky's catalogue builder has exactly that as an option. But it uses a model-derived value, leaves the 12 to 25% without one uncorrected, and produces a galaxy with no dust at all from every viewpoint, the Sun's included. Doing it properly means removing each star's dust and then dimming it again through a three-dimensional dust map along the camera's line of sight. That is a feature of its own, not a correction.

### Units

- The parsec is exactly 648,000/π astronomical units ([IAU 2015 Resolution B2](https://arxiv.org/abs/1510.06262)); the astronomical unit is 149,597,870,700 m (IAU 2012 Resolution B2, as astropy's constants cite it).
- The light-year is the distance light travels in a Julian year of 365.25 days: 299,792,458 × 31,557,600 = 9,460,730,472,580,800 m *(computed; this is also astropy's definition)*.
- Their ratio is 3.2615637771674333 light-years per parsec *(computed; equal to astropy's `u.pc.to(u.lyr)` to the last digit)*.

## The snippet

numpy only. It is the code the checks below were run on.

```python
"""One catalogue row -> placement, colour, brightness. numpy only.
Angles in degrees, parallax in milliarcseconds (mas), distances in parsecs, temperatures in kelvin.
Every function takes scalars or whole columns."""
import numpy as np

PC_IN_LY = 3.2615637771674333   # 1 pc in light-years: (648000/pi au) / (c * 365.25 d)
GLOBAL_ZERO_POINT = -0.017      # mas; used where the per-star zero point is undefined
R0_PC, Z_SUN_PC = 8122.0, 20.8  # Sun to galactic centre; Sun's height above the midplane

# ICRS -> Galactic rotation (Gaia DR3 documentation, Eq. 4.62).
# Rows: towards the galactic centre, towards galactic rotation, towards the north galactic pole.
A_G = np.array([[-0.0548755604162154, -0.8734370902348850, -0.4838350155487132],
                [+0.4941094278755837, -0.4448296299600112, +0.7469822444972189],
                [-0.8676661490190047, -0.1980763734312015, +0.4559837761750669]])

# CIE XYZ -> linear sRGB (sRGB primaries, D65 white; rationals from the CSS Color 4 sample code)
XYZ_TO_SRGB = np.array([[12831/3959, -329/214, -1974/3959],
                        [-851781/878810, 1648619/878810, 36519/878810],
                        [705/12673, -2585/12673, 705/667]])


def propagate(ra, dec, pmra, pmdec, years):
    """Step 0 (Hipparcos rows only). Move a position along its proper motion (mas/yr) by `years`."""
    ra2 = ra + pmra * years / 3.6e6 / np.cos(np.radians(dec))
    return ra2 % 360.0, dec + pmdec * years / 3.6e6


def distance_pc(parallax, zero_point=GLOBAL_ZERO_POINT):
    """Step 1. Distance from parallax. The zero point is subtracted from the catalogue parallax."""
    return 1000.0 / (np.asarray(parallax, float) - zero_point)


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
    """BP-RP from `pseudocolour` (1/micron), for rows without bp_rp (Lindegren et al. 2021, Eq. 4)."""
    return np.tan(np.pi / 1.61 * (1.76 - np.asarray(nu_eff, float))) / 0.531


def colour_from_v_i(v_i):
    """BP-RP from the Hipparcos V-I colour (Gaia DR3 documentation, Table 5.8)."""
    v_i = np.asarray(v_i, float)
    return -0.01612 + 1.274 * v_i - 0.08143 * v_i ** 2


def g_from_hp(hp_mag, v_i):
    """Gaia G from the Hipparcos Hp magnitude and V-I colour (Gaia DR3 documentation, Table 5.8)."""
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
    """Step 5a. Johnson V from Gaia G and BP-RP (Gaia DR3 documentation, Table 5.9)."""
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
```

Its test, which needs astropy for the cross-checks and, for the colour lines, the CIE table as a CSV file:

```python
"""Checks for recipe.py. Rows are Gaia DR3 gaia_source values as published.
Run: uv run --with numpy --with astropy python test_recipe.py CIE_xyz_1931_2deg.csv"""
import sys
import numpy as np
import astropy.units as u
from astropy.coordinates import ICRS, Galactocentric, SkyCoord
import recipe as R

# name: ra, dec, l, b, parallax, phot_g_mean_mag, bp_rp, per-star zero point (mas)
ROWS = {
    "Proxima Cen (5853498713190525696)":
        (217.39232147200883, -62.67607511676666, 313.92549558326704, -1.9177544232946377,
         768.0665391873573, 8.984749, 3.8045802, R.GLOBAL_ZERO_POINT),
    "Barnard's Star (4472832130942575872)":
        (269.44850252543836, 4.739420051112412, 31.049417957939717, 14.08660366802383,
         546.975939730948, 8.1939745, 2.8336968, -0.0482),
}
EXPECTED_PC = {"Proxima": 1.3019, "Barnard": 1.8281}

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

for name, (ra, dec, l, b, plx, g, bp_rp, zp) in ROWS.items():
    d = R.distance_pc(plx, zp)
    assert abs(d - EXPECTED_PC[name.split()[0].rstrip("'s")]) < 1e-4, (name, d)
    x, y, z = R.placement(ra, dec, d)
    # the recipe reproduces the catalogue's own l and b
    assert abs(np.degrees(np.arctan2(y, x)) % 360 - l) < 1e-9 and abs(np.degrees(np.arcsin(z / d)) - b) < 1e-9
    # astropy's Galactic frame agrees to about 24 mas (1.2e-7 of the distance)
    ap = SkyCoord(ra * u.deg, dec * u.deg, distance=d * u.pc).galactic.cartesian.xyz.to_value(u.pc)
    assert np.abs(ap - [x, y, z]).max() < 2e-7 * d
    # astropy's Galactocentric frame, parameters pinned
    frame = Galactocentric(galcen_coord=ICRS(ra=266.4051 * u.deg, dec=-28.936175 * u.deg),
                           galcen_distance=R.R0_PC * u.pc, z_sun=R.Z_SUN_PC * u.pc, roll=0 * u.deg)
    ap = SkyCoord(ra * u.deg, dec * u.deg, distance=d * u.pc).transform_to(frame).cartesian.xyz.to_value(u.pc)
    assert np.abs(ap - R.galactocentric([x, y, z])).max() < 0.02
    # brightness: the Sun's view gives back the catalogue; 10 pc gives the absolute magnitude
    m_abs = R.absolute_mag(g, d)
    assert abs(R.apparent_mag(m_abs, d) - g) < 1e-12 and R.apparent_mag(m_abs, 10.0) == m_abs
    assert abs(R.flux(R.apparent_mag(m_abs, 2 * d)) / R.flux(g) - 0.25) < 1e-12

assert np.allclose(R.galactocentric([0, 0, 0]), [-8121.973366, 0.0, 20.8], atol=1e-5)   # the Sun
assert abs(R.flux(0.0) / R.flux(5.0) - 100.0) < 1e-9
assert abs(R.temperature(0.82) - 5684) < 1 and abs(R.temperature(2.8336968) - 3050) < 1
ra, dec = R.propagate(26.02136458671327, -15.939555724635493, -1721.05, 854.16, 2016.0 - 1991.25)
sep = SkyCoord(ra * u.deg, dec * u.deg).separation(SkyCoord(26.009055057160104 * u.deg, -15.933680200693857 * u.deg))
assert sep.arcsec < 0.05          # tau Ceti: Hipparcos moved to J2016.0 lands on the Gaia DR3 position

# Hipparcos rows of stars that Gaia DR3 also has: predicted Gaia colour and magnitude against the Gaia row
for hp, v_i, gaia_g, gaia_bp_rp in [(9.4901, 2.52, 8.1939745, 2.8336968),     # Barnard's Star (HIP 87937)
                                    (3.6295, 0.82, 3.3003998, 1.0512211)]:    # tau Ceti (HIP 8102)
    assert abs(R.g_from_hp(hp, v_i) - gaia_g) < 0.12 and abs(R.colour_from_v_i(v_i) - gaia_bp_rp) < 0.17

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
```

## Checks

All computed on 2026-12-17 with numpy 2, astropy 8.0.3 and the rows as fetched from the Gaia archive that day. "Expected" is from an independent reference unless it says otherwise.

| # | Check | Computed | Expected | Result |
| --- | --- | --- | --- | --- |
| 1 | Parsec in light-years | 3.2615637771674333 | 3.2615637771674333 (astropy) | pass |
| 2 | Matrix A is a rotation | A·Aᵀ - 1 below 3e-16, determinant 1 | exact | pass |
| 3 | A rebuilt from the three defining angles | differs from the printed matrix by 3e-16 | Gaia DR3 documentation Eq. 4.62 | pass |
| 4 | North galactic pole from A | ra 192.85948°, dec +27.12825° | the definition; Reid & Brunthaler 2004 give a value 0.32″ away | pass |
| 5 | Galactic centre direction from A | ra 266.40499°, dec -28.93617° | 266.40510°, -28.93618° (Reid & Brunthaler 2004), 0.33″ away | pass |
| 6 | Catalogue `l`, `b` against step 2, 10,291 DR3 rows | largest difference 1e-13° | catalogue columns | pass |
| 7 | astropy `Galactic` against catalogue `l`, `b` | median 23.6 mas, maximum 24.9 mas | a constant offset from the FK5-based definition | pass, documented |
| 8 | Step 3 against astropy `Galactocentric`, 5000 points to 10 kpc | largest difference 0.022 pc | below the 31 pc uncertainty of R0 | pass |
| 9 | astropy's documented matrices written out by hand | 4e-12 pc from astropy | astropy | pass |
| 10 | The Sun in step 3 | (-8121.973366, 0, 20.8) pc | same from astropy | pass |
| 11 | Proxima Centauri, DR3 5853498713190525696, ϖ 768.0665 ± 0.0499 mas | 1.3019 pc = 4.2464 ly | 1.2959 pc from the Hipparcos parallax 771.64 ± 2.60 mas (range 1.2916 to 1.3003) | pass, 0.5% and 1.4 Hipparcos errors apart |
| 12 | Barnard's Star, DR3 4472832130942575872, ϖ 546.9759 ± 0.0401 mas, Z -0.0482 | 1.8281 pc = 5.9624 ly; placement (1.5191, 0.9145, 0.4449) pc | 1.8238 pc from Hipparcos 548.31 ± 1.51 mas | pass, 0.2% |
| 13 | tau Ceti, DR3 2452378776434477184 | 3.6519 pc | 3.6502 pc from Hipparcos 273.96 ± 0.17 mas | pass |
| 14 | 61 Cygni A, DR3 1872046609345556480 | 3.4964 pc | 3.4865 pc from Hipparcos 286.82 ± 6.78 mas | pass |
| 15 | Pleiades: 167 DR3 rows chosen by sky position and proper motion only | median distance 134.9 pc = 440 ly; centre (-120.2, 29.0, -53.9) pc | 136.2 ± 1.2 pc by radio interferometry (Melis et al. 2014); 136.0 pc from Gaia DR2 (Babusiaux et al. 2018) | pass, 1% short |
| 16 | Pleiades: is it a compact clump? | median distance from centre 2.7 pc; rms 3.1 pc along the line of sight, 1.4 pc across | a cluster a few parsecs across; the two rms values would be equal with perfect parallaxes | pass |
| 17 | Hyades: 143 DR3 rows, same kind of selection | median distance 46.6 pc = 152 ly; centre (-43.1, -0.2, -17.5) pc | 46.34 ± 0.27 pc (Perryman et al. 1998); 47.03 ± 0.20 pc (Lodieu et al. 2019); 47.6 pc from Gaia DR2 | pass, inside the spread of the references |
| 18 | Inverse parallax against Bailer-Jones at 5, 10, 20% relative error | median -0.5%, -1.6%, -6.3% | agreement below 10%, growing bias above (Bailer-Jones et al. 2021, Luri et al. 2018) | pass |
| 19 | Share of DR3 with ϖ/σ > 10, scaled from a random 3 million rows | 98.5 million | "98 million" (Bailer-Jones et al. 2021) | pass |
| 20 | Hipparcos position moved to J2016.0 against the Gaia position, five stars | 0.02 to 0.46″ off; 1.2 to 257″ when not moved | below 1″ | pass |
| 21 | Gaia row of Barnard's Star moved back to J1991.25 with astropy | 0.002″ from the Hipparcos position | 0 | pass |
| 22 | Temperature from the Sun's colour, C = 0.82 | 5684 K | 5772 K (IAU nominal) | pass, 1.5% |
| 23 | Temperature formula against the Mamajek dwarf table | within 2.5% for C 0.39 to 1.5; up to 10% off outside | the table | pass for display |
| 24 | Temperature of Barnard's Star, 61 Cygni A, Proxima | 3050 K, 4337 K, 2626 K | `teff_gspphot` 3100 K, 4354 K, 2829 K | pass (Proxima 7% cool) |
| 25 | Chromaticity of a 2856 K blackbody | (0.44754, 0.40743) | (0.44758, 0.40745), CIE illuminant A | pass |
| 26 | Blackbody RGB against the colour-science library, 12 temperatures | largest difference 0.00025 | 0 | pass |
| 27 | Colour from `pseudocolour` against `bp_rp`, G < 15 | median error +0.003 | 0 | pass |
| 28 | Brightness with the camera at the Sun | catalogue magnitude, difference 0.0 | catalogue magnitude | pass |
| 29 | Brightness at twice the distance | +1.5051 mag, flux × 0.2500 | 5 log10(2) = 1.5051; one quarter | pass |
| 30 | Shader form against magnitude form | ratio 1.0 | 1 | pass |
| 31 | Predicted G for Hipparcos rows against Gaia's G, five stars | within 0.03 to 0.11 mag | Gaia `phot_g_mean_mag` | pass |
| 32 | Blackbody matched to `bp_rp` directly (rejected path) | 5955 K for the Sun's colour, 2291 K at C = 3.0 | 5772 K; about 3000 K | fail, hence rejected |
| 33 | Colour from B-V for red dwarfs | 1.93 for Barnard's Star | 2.83 (Gaia) | fail, hence V-I |
| 34 | DR4 spot check: Pleiades, 168 rows, `tentative_parallax_bias` as Z | median distance 135.4 pc | 136.2 ± 1.2 pc | pass |
| 35 | DR4 spot check: Barnard's Star and Proxima | 1.8282 pc and 1.3019 pc | 1.8281 pc and 1.3019 pc from DR3 | pass |

Four of the named stars could be checked on distance because only four have both a Gaia parallax and a Hipparcos parallax. Of 19 bright or nearby stars looked up, 13 have no row in Gaia's own Hipparcos cross-match and one of the six that do has no Gaia parallax; see Surfaced.

The queries, for anyone repeating this. Named stars: `public.hipparcos_newreduction` by `hip`, and `gaiadr3.hipparcos2_best_neighbour` joined to `gaiadr3.gaia_source` on `source_id`. Pleiades: `gaia_source` within 1.5° of ra 56.75, dec 24.12, `phot_g_mean_mag < 13`, proper motion within 2.5 mas/yr of (19.997, -45.548). Hyades: ra 62 to 72, dec 11 to 21, `phot_g_mean_mag < 12`, `pmra` 75 to 135, `pmdec` -60 to -5. Neither uses the parallax, so the clump in distance is a result, not an input. Samples and counts: ranges of `random_index`, joined to `external.gaiaedr3_distance` where the Bailer-Jones distance was needed.

## Unverified

- The published V magnitudes of Barnard's Star and Proxima were not read at a reference (SIMBAD's query service and the RECONS site were unreachable), so the V values of step 5 are checked only through the Mamajek table.
- The temperature formula below C = -0.12 (the hottest stars) is untested, and above C = 1.5 it is an extrapolation checked only against mean relations, not against individual stars with independent temperatures.
- The direction of Sagittarius A* itself and its offset from Galactic longitude 0, latitude 0 were not looked up; the recipe needs only the latter.
- The IAU's own text for the light-year and for 2012 Resolution B2 could not be fetched (page not found). The values used are astropy's, which cites those resolutions.
- The Hipparcos reference frame and epoch are taken from the Gaia archive's table description, not from the Hipparcos catalogue's own documentation.
- Zinn 2021 was read as an abstract only.
- Whether the Harre & Heller colour table that ships with Gaia Sky is linear or already encoded, and how far it sits from the blackbody colours, was not checked.
- Which zero point and which error cut Gaia Sky used for its published DR3 catalogues was not found; only the builder's options and defaults were read.
- No published three-dimensional position of the Hyades centre was found to compare check 17's placement with; only its distance is checked.
- The selection-bias figures in step 1 come from a simulation written for this document, not from a reference.
- For DR4, only the `gaia_source` data model, the release page and the known-issues page were read, and two spot checks run. The paper behind `tentative_parallax_bias` was not read.

## Surfaced

Nothing found conflicts with a requirement in the map's Notes. A measured placement, as the glossary defines it, is what inverse parallax gives.

**For #2 (which Gaia release).** Gaia DR4 was published on 2 December 2026 ([release page](https://www.cosmos.esa.int/web/gaia/release), [DR4 page](https://www.cosmos.esa.int/web/gaia/dr4)) and `gaiadr4.gaia_source` answers queries. The recipe is unchanged. What differs, from the [DR4 data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html) and two spot checks:

- The reference epoch is J2017.5, so step 0 uses 26.25 years.
- The zero point is a column, `tentative_parallax_bias`, "to be subtracted from parallax". No external package. It is present for 92.5% of rows with ϖ/σ > 10 *(computed, 205,913 random rows)*; the rest need a fallback constant, which was not looked up for DR4.
- `teff`, `ag` and `ebpminrp` are in `gaia_source` under those names, each with a column saying which method produced it.
- Parallax errors are smaller: Barnard's Star 0.016 mas against 0.040 in DR3 *(computed from the two rows)*.
- `bp_rp` is missing for 5.0% of rows with ϖ/σ > 10 *(computed)*, against 0.7% in DR3, so the colour fallback matters more.
- Record ids are not stable between releases: Barnard's Star is 4472832130942575872 in DR3 and 4472832822427129472 in DR4. Provenance has to name the release with the id.
- The [known issues](https://www.cosmos.esa.int/web/gaia/dr4-known-issues) list about 3 million stars that lost their parallax in `gaia_source` through a pipeline fault and have it in other tables.
- The Bailer-Jones comparison of step 1 exists for DR3 only.

**For #3 (which stars have a measured placement).** The threshold the references support is parallax over error of at least 10, computed on the catalogue's own `parallax_over_error`. About 98.5 million DR3 stars pass, about 22 million of those with G < 14.5. Also require `phot_g_mean_mag`. At parallax over error of 5 the inverse-parallax distance is 6% shorter than the Bailer-Jones one in the median and 19% in the tail, which no longer fits "good enough to trust by itself".

**For #5 (the brightest stars).**

- Gaia's Hipparcos cross-match, `gaiadr3.hipparcos2_best_neighbour`, has no row for 13 of 19 bright stars tried (Sirius, Vega, Betelgeuse, Rigel, Polaris, Arcturus, Aldebaran, Procyon, Altair, Fomalhaut, Dubhe, alpha Centauri A, epsilon Eridani). They are absent from Gaia or unmatched, and must come from Hipparcos.
- The cross-match contains at least one wrong pair: alpha Centauri B (Hp 1.24) is paired with a G = 20.9 Gaia row. Compare magnitudes before trusting a match.
- A bright star can have a Gaia row without a parallax: Alcyone, the brightest Pleiad, G = 2.9, has position only. The merge rule has to be "Gaia row with a usable parallax, else Hipparcos", not "Gaia row exists".
- Hipparcos puts Alcyone at 123.6 pc (8.09 ± 0.42 mas), 11 pc in front of the Gaia Pleiades at 134.9 pc. Both are measured placements; the atlas would show the brightest Pleiades stars in front of their cluster. This is the known disagreement between Hipparcos and later measurements of the Pleiades ([Melis et al. 2014](https://arxiv.org/abs/1408.6544)).
- Use the V-I relations for colour and magnitude, not B-V, and move positions to the Gaia epoch.

**For #9 (how the stars and the sky look).** Three things in this recipe are physics up to a point and taste beyond it. The white point: on a standard display the Sun comes out slightly warm (#fff1ea), and a blackbody of about 6530 K is the neutral white. Saturation: physically correct star colours are pale, and Gaia Sky and others exaggerate them. The mapping from linear flux to pixels, which has to squeeze a range of hundreds of millions into a screen.

**For #7 (drawing in a browser).** The stored placement is fine in 32-bit floats, but a camera sitting 8 kpc from the origin subtracts large numbers in 32-bit shader arithmetic, where the step is 0.0005 pc *(computed)*. Positions relative to the camera avoid it. The colour table is linear light; encode once.

**For #10 (the star card).** The card can show distance with a range, the zero point applied, the colour path taken and the temperature it gave, V and how it was derived, and Gaia's dust, radius and luminosity values where they exist, labelled as model outputs. The stored columns under "What to store per star" cover that.

**The map's open question on dust** ("whether dust between us and a star has to be corrected for before colour and brightness pass the Truth test") is answered: no. The Truth test is the sky from the Sun, and that needs no correction. Away from the Sun the atlas shows each star as dimmed and reddened as we see it, which a line on the card or in the notes should say. A three-dimensional dust map is a possible later destination, not part of this one.

**Two things to know about astropy.** Its `Galactic` frame differs from Gaia's by 24 milliarcseconds, and its documentation of the `Galactocentric` defaults is out of date. Neither matters once the matrix and the four explicit parameters are used.
