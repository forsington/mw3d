# How a catalogue row becomes a placement, a colour and a brightness

Research for [ticket #4](https://github.com/forsington/mw3d/issues/4), written 2026-12-17. The catalogue is Gaia DR4, as [ticket #2](https://github.com/forsington/mw3d/blob/research/gaia-release-and-access/docs/research/gaia-release-and-access.md) decided; the set of stars is [ticket #3](https://github.com/forsington/mw3d/blob/research/measured-cut-and-counts/docs/research/measured-cut-and-counts.md)'s (measured placement, G < 14, about 15.8 million stars), and the Hipparcos rows are [ticket #5](https://github.com/forsington/mw3d/blob/research/bright-stars/docs/research/bright-stars.md)'s. Gaia calls an object a "source"; the word appears below only in Gaia's table and column names.

How to read the numbers: a number followed by a link was read at that reference. A number marked *(computed)* was computed for this document, by the snippet below or by a throwaway script, from rows fetched from the ESA Gaia archive with small anonymous queries. "The prototype set" means #3's cut at G < 14; its statistics come from random samples of that set: shares of missing columns from a server-side count of the rows with `random_index` below 5 million (37,146 rows), everything else from the rows with `random_index` below 1 million (7,355 rows, fetched in full and checked against a count). "The prototype sample" means one of these. Every computed number that matters is in the [check table](#checks).

## Answer

A DR4 row gives a direction (`ra`, `dec`, at epoch J2017.5), a parallax with its error and a bias correction, a magnitude `phot_g_mean_mag` (G) and a colour `bp_rp`. Six steps turn it into what the atlas draws.

**Step 0. Bring Hipparcos rows to Gaia's date.** DR4 positions are for J2017.5, Hipparcos positions for J1991.25. Move each Hipparcos position along its proper motion by 26.25 years:

    ra_2017.5  = ra  + pm_ra * 26.25 / (3 600 000 * cos(dec))        (degrees; pm in mas/yr)
    dec_2017.5 = dec + pm_de * 26.25 / 3 600 000

Gaia rows need nothing. Skipping it would move no star by more than 4.5 arcminutes on the sky or 0.0033 pc in space (*computed*, Barnard's Star and Arcturus), invisible in the atlas, but matching a Hipparcos star to its Gaia row needs it.

**Step 1. Distance from parallax.** Parallax is the small yearly shift of a star's direction as the Earth goes round the Sun. With the parallax in milliarcseconds (mas):

    d = 1000 / (parallax - Z)        parsecs

Z is the parallax bias: DR4 parallaxes read too small, by a median of 0.046 mas for quasars and 0.060 mas for the prototype set. Where the parallax comes from:

- Most rows: `parallax` and `tentative_parallax_bias` from `gaia_source`.
- Binaries hit by DR4's known bug (`parallax` null, `astrometry_origin` = `nss_acceleration_astro` or `nss_two_body_orbit`): `parallax` and `parallax_error` from that table, joined on `source_id`; Z still from `gaia_source`'s `tentative_parallax_bias`, which those rows have.
- Rows with no `tentative_parallax_bias` (`astrometry_origin` = `gaia_source_environment` or `crowded_field_source`, 2.0% of the prototype set): compute Z with ESA's own bias code, [`calcZ`](https://github.com/esa/gaia-dr4-parallax-bias-correction), from G, `ra`, `dec` and an effective wavenumber `1.76 - (1.61/π) atan(0.531 bp_rp)`, or 1.43 μm⁻¹ where there is no colour.

Hipparcos rows: `d = 1000 / plx`, no bias.

Choice made: inverse parallax with the bias removed. Removing the bias is a calibration of the instrument, so the placement stays measured in the glossary's sense; leaning on a model of the galaxy, as published distance estimates do, would make it estimated. The choice holds because #3 admits only stars whose bias-corrected parallax is at least 13 times its stated error, which is at least 10 times its true error (#3); at that level inverse parallax agrees with model-based distances to a few percent (step 1 findings). The card shows the range `1000 / (parallax - Z ± parallax_error)`.

**Step 2. Placement.** Turn the direction into a unit vector, rotate it from the catalogue's equatorial axes (ICRS) to Galactic axes, and scale by the distance:

    u = (cos(dec) cos(ra),  cos(dec) sin(ra),  sin(dec))

        | -0.0548755604162154  -0.8734370902348850  -0.4838350155487132 |
    A = | +0.4941094278755837  -0.4448296299600112  +0.7469822444972189 |
        | -0.8676661490190047  -0.1980763734312015  +0.4559837761750669 |

    (x, y, z) = d * A u

The Sun is at the origin, x points to the galactic centre, y in the direction the galaxy rotates, z to the north galactic pole; right-handed, in parsecs. Choice made: store this Sun-centred placement as 32-bit floats. Every measurement is Sun-centred, so the stored value holds nothing but the measurement. The matrix is Gaia's own and reproduces DR4's `l` and `b` columns to floating-point rounding.

**Step 3. Galactocentric, for the pull-out view only.** Shift the origin to the galactic centre and tilt by 0.147° so the galaxy's midplane becomes z = 0:

    R0 = 8122 pc,  z_sun = 20.8 pc,  s = z_sun / R0,  c = sqrt(1 - s*s)
    X =  c * (x - R0) + s * z
    Y =  y
    Z = -s * (x - R0) + c * z

The Sun lands at (-8121.97, 0, +20.8) pc. Choice made: compute this in the viewer, never store it. R0 and z_sun are measurements that get revised; kept out of the stored placement, a revision changes two constants.

**Step 4. Colour.** Take the colour index C (blue magnitude minus red magnitude; larger is redder), turn it into a temperature, and take the colour of a glowing body at that temperature:

    C   = bp_rp,  else tan((π/1.61) (1.76 - pseudocolour)) / 0.531,  else none
    T   = 5040 / (0.4929 + 0.5092 c - 0.0353 c²),  c = clip(C, -0.6, 5.0)     kelvin
    RGB = linear sRGB of a blackbody at T, brightest channel = 1

The last line is a 561-entry table, built once from Planck's law and the CIE 1931 colour matching functions. In the prototype set 0.50% of rows lack `bp_rp`; almost all of them have `pseudocolour`, Gaia's colour estimated from the astrometry. 3 rows in 37,146 have neither (*computed*); draw those at the Sun's temperature, 5772 K, and say so on the card. Hipparcos rows: `C = -0.01612 + 1.274 (V-I) - 0.08143 (V-I)²`, as in #5.

Choice made: the observed colour, through one formula, for every star. Gaia's own temperature (`teff`) has dust removed by a model, which would not match a brightness that keeps the dust, and it can be badly wrong: DR4 gives 61 Cygni A, a cool star 3.5 pc away, 6011 K behind 1.9 magnitudes of dust (*read from its row*). How saturated the colours look on screen is a taste call for #9.

**Step 5. Brightness.** Magnitudes are logarithmic and run backwards: 5 magnitudes fainter is exactly 100 times less light.

    V     = G - (-0.02704 + 0.01424 C - 0.2156 C² + 0.01426 C³)     Gaia's G band to the eye's V band
    M     = V - 5 log10(d / 10)                                     absolute magnitude: as seen from 10 pc
    m_cam = M + 5 log10(d_cam / 10)                                 as seen by a camera d_cam parsecs away
    flux  = 10^(-0.4 m_cam)                                         linear; 1.0 is a magnitude-0 star

For a shader the last two lines are one: `flux = 10^(-0.4 M) * (10 / d_cam)²`, the inverse-square law; store `10^(-0.4 M)` per star. With the camera at the Sun the result is the catalogue's own magnitude. Hipparcos rows: take V from the 1997 catalogue (`public.hipparcos.vmag`, as #5 fetches it), which is measured, not converted.

Choice made: draw in V, the band the eye sees. G also counts red and near-infrared light, so red stars look brighter in G than to the eye (Barnard's Star: G 8.23, V 9.63, *computed*). The G-to-V relation is DR3's; DR4's documentation gives V through RP instead, and the two agree to 0.05 mag (step 5 findings).

**Step 6. Dust: do nothing.** Dust between a star and the Sun dims and reddens it. The catalogue's magnitudes and colours are what reaches the Sun, so the sky from the Sun is right without correction. From anywhere else each star keeps the dimming and reddening of its own path to the Sun: in the prototype set the median star is dimmed by a factor 1.46 (0.41 mag) and one in six by more than 2.7; within 500 pc the factor is 1.19, beyond 2 kpc 2.07 (*computed*, from DR4's model value `ag`). Correcting would need a model value per star and, to be right from another viewpoint, a three-dimensional dust map; that is a feature of its own, not a step here.

**Units.** Parsecs inside, light-years on screen: 1 pc = 3.2615637771674333 ly (*computed* from the IAU definitions; equal to astropy's).

**Stored per star**, so the card can show how each value came about: catalogue (with release) and record id; published values with errors; which table the parallax came from (`astrometry_origin`); Z and whether it was the column or computed; the distance; the colour path taken, C, T and V.

## Findings, step by step

### Step 0: epoch

- DR4's `ref_epoch` is "J2017.5 = JD 2457 936.875 (TCB)", and positions are given in ICRS at that epoch ([DR4 `gaia_source` data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). The Hipparcos new reduction gives ICRS positions at J1991.25 (#5). Same frame, different date.
- The rigorous propagation, which also accounts for a star approaching or receding, is astropy's [`SkyCoord.apply_space_motion`](https://docs.astropy.org/en/stable/coordinates/apply_space_motion.html). The two-line form above agrees with it to 0.006 arcsecond on four stars in both catalogues *(computed)*. After moving, the Hipparcos position lies 0.02 to 0.51 arcsecond from the DR4 position; unmoved, 50 to 272 arcseconds. Barnard's Star's 0.51 is its radial velocity: with it, 0.07 *(computed)*.
- Proper motions in both catalogues already include cos(dec) ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html), `pmra`), hence the division.

### Step 1: distance

**The bias.** "Adopting the median parallax of the Gaia-CRF4 sources as a simple measure of the global offset, or 'parallax zero point', we find this quantity to be -46 μas for Gaia DR4, to be compared with -20 μas for Gaia DR3" ([DR4 documentation, 4.6.3.1](https://gea.esac.esa.int/archive/documentation/GDR4/Data_processing/chap_cu3ast/sec_cu3ast_results/sec_cu3ast_syst.html)). The same section: the bias "is a complicated function of many factors, including the magnitude, colour, and position of the source", and a "tentative parallax bias function Z(G*, ν_eff, α, δ) ... is given in the gaia_source table as the column tentative_parallax_bias", "much weaker" in its colour dependence than DR3's, "especially for the bright sources (G* < 13)". The column is "to be subtracted from parallax to get the corrected parallax" ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). In the prototype set its median is -0.060 mas, with 95% of stars between -0.068 and -0.049 *(computed)*.

**Which rows lack it.** In the prototype sample, `tentative_parallax_bias` is null for exactly the 731 rows (2.0%) whose astrometry comes from the source-environment pipeline, `gaia_source_environment`, which refits stars that have a close companion; every other origin has it *(computed)*. Over all magnitudes with `parallax_over_error` > 10 the share is 7.5%, for the same reason (#3's table). The column is computed for the main single-star solution (`all_source_astrometry`) and copied to `gaia_source`; the pipelines that replace that solution for a minority of stars did not get it ([ESA bias page](https://www.cosmos.esa.int/web/gaia/dr4-parallax-bias-correction) names only those two tables).

**The fallback: ESA's code.** ESA publishes the function as Python ("Python code to compute the bias estimate as a function of position, G magnitude, and colour", [ESA bias page](https://www.cosmos.esa.int/web/gaia/dr4-parallax-bias-correction); [repository](https://github.com/esa/gaia-dr4-parallax-bias-correction), solution `A48_CY31`, "the final estimate described in the parallax bias paper"). Its inputs, per the repository's test query, are `phot_g_mean_mag` (or `raw_g_mean_mag` where G is flagged unreliable), `nu_eff_used_in_astrometry`, `ra` and `dec`. It is a linear spline in G with knots from 11 to 21 (constant below G = 11), a quadratic in the wavenumber clamped to 1.08 to 1.9 μm⁻¹, and spherical harmonics in position. Checked *(computed)*:

- It reproduces its own shipped test values for 65,749 stars to 3e-6 mas, and the `tentative_parallax_bias` column of 6,575 prototype-sample rows to 0.00015 mas. So the column is this function, solution `A48_CY31`.
- The rows without the column have no `nu_eff_used_in_astrometry` either, so the colour input must come from elsewhere. Lindegren et al. relate the two: `ν_eff = 1.76 - (1.61/π) atan(0.531 C)` ([Lindegren et al. 2021](https://arxiv.org/abs/2012.03380)). On rows that have the column, feeding the code this ν_eff in place of the catalogue's moves Z by a median of 0.0001 mas and at most 0.0055 mas, which moves a distance by at most 0.56% and for 95% of stars by less than 0.05%; feeding it 1.43 (the default Gaia's astrometry itself uses for stars without colour, data model `nu_eff_used_in_astrometry`) moves it by a median of 0.0007 mas and at most 0.010 mas (distances within 5.9% at worst, 0.7% for 95% of stars).
- Are source-environment parallaxes biased like the main ones? In the prototype sample every one of the 1,198 such rows (`random_index` below 8 million) also has a main single-star solution under the same `source_id` in `all_source_astrometry`, with a bias value. The two parallaxes of the same star differ by a median of +0.008 mas, small against a bias of -0.060, so the main solution's bias applies *(computed)*. That twin's value is also a second fallback, read rather than computed; the code reproduces it exactly.
- What a constant would cost: on the 6,575 rows with the column, the set's median, -0.060 mas, misses the true value by up to 0.017 mas, which moves distances by up to 8.6% and by more than 2.9% for one star in twenty; the quasar median, -0.046 mas, moves them by up to 23%; leaving Z out makes distances too long by 6.3% in the median and up to 74% *(computed)*. The star's own parallax error is 1.0% of its parallax in the median, so even the best constant adds an error larger than the measurement's for many stars.
- Skipping the fallback is not an option either. The 1,198 source-environment rows above are mostly faint (median G 13.2) with small parallaxes, so Z changes their distances by a median of 4.2% and up to 29%, and it is 4.4 times their parallax error in the median *(computed)*. A constant is not good enough; the code is cheap.

**Inverse parallax against model-based distances.** No model-based distances exist for DR4 (#2). For DR3, [Bailer-Jones et al. 2021](https://arxiv.org/abs/2012.05220) publish distances that combine each bias-corrected parallax with a model of the galaxy. They write that for relative errors below 0.1 "the inverse parallax is often a reasonably good distance estimate for many purposes (when using a suitable parallax zeropoint)", and that their estimates "converge to 1/ϖ" as the error goes to zero; [Luri et al. 2018](https://arxiv.org/abs/1804.09376) add that inverse parallax "rapidly becomes significantly biased" beyond 0.1. Measured on DR3 *(computed; 2000 rows per line, the first the archive returned for each condition, so not an all-sky sample: the 20% line covers only declinations above +2°)*:

| DR3 sample | 1/(ϖ - Z), Z from DR3's function, against Bailer-Jones `r_med_geo` |
| --- | --- |
| relative error 5% | median -0.5%, 95% within -2.0 to +1.0% |
| relative error 10% | median -1.6%, within -5.5 to +1.7% |
| relative error 20% | median -6.3%, within -18.9 to +3.9% |

This is a property of the relative error, not of the release, so it carries over to DR4. #3's cut keeps the true relative error at or below 10%; in the prototype set the stated relative error has a median of 1.0% *(computed)*, so the typical star sits nearer the 5% line. A lower bar from #3 would not change the formula; it would only widen the card's range, until below about 10 true errors the distance has to lean on a model and the placement becomes estimated.

A cut on parallax over error is itself a small bias: stars whose parallax scattered upwards pass, and come out too near (Luri et al. 2018, Sect. 3.3). At 10 true errors it stays within the star's own error bar.

**Gaia Sky** builds its DR4 sets the same way: `dist = 1000 / (parallax - tentative_parallax_bias)`, nothing subtracted where the bias is missing (#3, from [gaiasky-catgen](https://codeberg.org/gaiasky/gaiasky-catgen)). The recipe here differs in that last point.

### Step 2: frames

- `ra` and `dec` are ICRS, the equatorial frame fixed to distant quasars ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)).
- The Galactic frame is fixed by three angles that "should be regarded as exact": north galactic pole at ra 192.85948°, dec +27.12825°, ascending node at 32.93192°. Matrix A is that definition written out ([Gaia DR3 documentation, 4.1.7, Eq. 4.62](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu3ast/sec_cu3ast_intro/ssec_cu3ast_intro_tansforms.html)); rebuilt from the angles it matches to 3e-16 *(computed)*.
- Applied to 7,690 DR4 rows, A reproduces the catalogue's `l` and `b` to 2.4e-7 mas *(computed)*: DR4 uses the same definition.
- astropy's [`Galactic`](https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactic.html) frame is defined through the older FK5 system and sits 23 to 24 milliarcseconds from Gaia's *(computed)*: harmless (0.0001 pc at 1 kpc) but not digit for digit.
- 32-bit floats step by 0.00006 pc at 1 kpc and 0.001 pc at 10 kpc *(computed)*, far below any parallax error.

### Step 3: the Sun's place in the galaxy

astropy's [`Galactocentric`](https://docs.astropy.org/en/stable/api/astropy.coordinates.Galactocentric.html) frame needs four numbers. The defaults astropy 8.0.3 returns *(computed)* and their origins:

| Parameter | Value | Measured by |
| --- | --- | --- |
| `galcen_coord` | ra 266.4051°, dec -28.936175° | [Reid & Brunthaler 2004](https://arxiv.org/abs/astro-ph/0408107) |
| `galcen_distance` | 8.122 kpc (± 0.031) | [GRAVITY Collaboration 2018](https://arxiv.org/abs/1807.09409) |
| `z_sun` | 20.8 pc (± 0.3) | [Bennett & Bovy 2019](https://arxiv.org/abs/1809.03507) |
| `roll` | 0° | convention |

The [documentation of the defaults](https://docs.astropy.org/en/stable/api/astropy.coordinates.galactocentric_frame_defaults.html) still calls an older set (8.3 kpc, 27 pc) current, so pass all four explicitly. astropy rotates ICRS so x points at `galcen_coord`, subtracts the distance along x, then tilts about y by asin(z_sun / R0) ([description](https://docs.astropy.org/en/stable/coordinates/galactocentric.html)). Its rotation differs from A by 0.45 arcsecond, because it starts from `galcen_coord` rather than the Galactic pole; step 3 uses A, so one rotation serves both frames, and differs from astropy by at most 0.022 pc anywhere within 10 kpc *(computed, 5000 random points)*, 1400 times less than the uncertainty of R0.

Why not store Galactocentric: R0 and z_sun were 8.3 kpc and 27 pc in astropy before version 4.0 and are 8.122 kpc and 20.8 pc now. Sun-centred values never need recomputing.

The astropy calls, checked against the snippet on Barnard's Star's DR4 row:

```python
import astropy.units as u
from astropy.coordinates import ICRS, Galactocentric, SkyCoord
from astropy.time import Time

# Barnard's Star, Gaia DR4 4472832822427129472; distance from step 1
star = SkyCoord(ra=269.448167362794 * u.deg, dec=4.743738144628498 * u.deg, distance=1.8282 * u.pc,
                pm_ra_cosdec=-801.6573345440308 * u.mas / u.yr, pm_dec=10364.291640282148 * u.mas / u.yr,
                radial_velocity=-110.37075 * u.km / u.s, obstime=Time(2017.5, format="jyear", scale="tcb"), frame="icrs")

# step 0: move a row to another epoch (leave radial_velocity out when the row has none)
at_1991 = star.apply_space_motion(new_obstime=Time(1991.25, format="jyear", scale="tcb"))

# step 2: Sun-centred Galactic Cartesian, parsecs
xyz = star.galactic.cartesian.xyz.to_value(u.pc)            # [1.519075, 0.914675, 0.445029]

# step 3: Galactocentric, every parameter pinned
frame = Galactocentric(galcen_coord=ICRS(ra=266.4051 * u.deg, dec=-28.936175 * u.deg),
                       galcen_distance=8122 * u.pc, z_sun=20.8 * u.pc, roll=0 * u.deg)
gc = star.transform_to(frame).cartesian.xyz.to_value(u.pc)   # [-8120.453156, 0.914672, 21.24114]
```

The snippet gives (1.519075, 0.914674, 0.445029) and (-8120.453157, 0.914674, 21.241137) for the same row. Moved back to J1991.25, the DR4 row lands 0.001 arcsecond from the Hipparcos position *(computed)*.

### Step 4: colour

**Columns.** `bp_rp` is `phot_bp_mean_mag - phot_rp_mean_mag` ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)); its origin is in `colour_origin`, and it is null where BP or RP photometry was judged unreliable. In the prototype sample *(computed)*: `bp_rp` missing 0.50%; of those, 98% (183 of 186) have `pseudocolour`; `teff` missing 0.55%, `ag` 0.53%. All 731 source-environment rows but 3 have `bp_rp`. Over all magnitudes the gap is larger, mostly faint source-environment rows that #3's cut removes.

**Colour to temperature.** [Mucciarelli, Bellazzini & Massari 2021](https://arxiv.org/abs/2106.03882) fit `5040/T = b0 + b1 C + b2 C² + b3 [Fe/H] + b4 [Fe/H]² + b5 [Fe/H] C` to stars with independently known temperatures, for dereddened colours; for dwarfs b0 = 0.4929, b1 = 0.5092, b2 = -0.0353, valid for C from 0.39 to 1.50, scatter 61 K. The recipe drops the metallicity terms ([Fe/H] = 0, the top of their calibration range, -4 to 0) and uses the fit from -0.6 to 5.0, an extrapolation. Checked *(computed)*:

- Against the [Mamajek table of mean dwarf colours and temperatures](https://www.pas.rochester.edu/~emamajek/EEM_dwarf_UBVIJHK_colors_Teff.txt): within 2.5% for C 0.39 to 1.5, within 4% to 2.5, 5 to 10% too cool from 2.5 to 4, up to 10% too hot below 0.39 (on DR3 colours; see below for DR4).
- Against DR4 `teff` for stars with almost no dust (`ag` < 0.1): the median ratio of formula to `teff` is 1.025 for C below 0.39 (29 stars), 0.976 from 0.39 to 1.5 (492) and 0.995 from 1.5 to 2.5 (20) *(computed)*; too few redder stars in the sample to test.
- The Sun's colour, 0.82 ([Casagrande & VandenBerg 2018](https://arxiv.org/abs/1806.01953)), gives 5684 K against the nominal 5772 K ([IAU 2015 B3](https://arxiv.org/abs/1605.09788)).

**Does a DR3-era relation fit DR4 photometry?** DR4's documentation does not say. Its photometric relations (Table 5.3 of [DR4 documentation 5.5.1](https://gea.esac.esa.int/archive/documentation/GDR4/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html)) are fitted afresh to DR4. Measured on the same stars in both releases *(computed, 1,056 prototype-sample stars matched through `dr3_neighbourhood`)*: DR4's `bp_rp` is redder than DR3's by a median of 0.007 (two thirds of stars between 0.005 and 0.009), and DR4's G is fainter by 0.018 (two thirds between 0.015 and 0.024), growing from 0.013 for the bluest stars to 0.029 for the reddest. The colour shift moves a temperature by about 0.3%. The G shift is why the DR3 G-to-V relation, applied to DR4's G, gives V up to 0.05 mag fainter than DR4's own RP relation (step 5). Both shifts are far below what the eye notices in a star's colour or brightness, so the DR3-era relations serve; that is a measurement here, not a statement by ESA.

The clip at -0.6 is physical: a blackbody's `bp_rp` tends to -0.604 as its temperature goes to infinity *(computed from the [Gaia passbands](https://www.cosmos.esa.int/web/gaia/edr3-passbands))*. The ends give 28,854 K and 2337 K.

Rejected: picking the blackbody whose own `bp_rp` equals the star's. Stars are not blackbodies; it gives 2291 K at C = 3.0 where real stars are near 3000 K, and 5955 K for the Sun's colour *(computed)*.

**Temperature to RGB.** Multiply Planck's law by the CIE 1931 colour matching functions ([CIE table](https://cie.co.at/datatable/cie-1931-colour-matching-functions-2-degree-observer), 360 to 830 nm, 1 nm steps), sum to X, Y, Z, convert with the sRGB matrix ([CSS Color 4 sample code](https://drafts.csswg.org/css-color-4/conversions.js)), clip negatives, divide by the largest channel. The result is linear light: encode it to sRGB exactly once before the screen. Checked *(computed)*: a 2856 K blackbody gives chromaticity (0.44754, 0.40743), CIE illuminant A is (0.44758, 0.40745); against the [colour-science](https://www.colour-science.org/) library at 12 temperatures the largest channel difference is 0.00025; against [Mitchell Charity's table](http://www.vendian.org/mncharity/dir3/blackbody/) chromaticity agrees within 0.0054.

Resulting sRGB colours *(computed)*: 2337 K #ff9d3c, 3000 K #ffb86d, 5772 K #fff1ea, 6500 K #fff8fe, 10,000 K #cdd9ff, 28,854 K #a3bcff. Barnard's Star #ffb970, Proxima #ffa953, tau Ceti #ffe8d4.

**Fallbacks.**

- No `bp_rp`: `pseudocolour` is "Astrometrically determined colour of the source, represented as an effective wavelength in μm⁻¹ ... can be used as a proxy for the actual effective wavenumber (i.e. broad-band colour) of the source if the latter cannot be computed from CU5 photometry" ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). Inverting Lindegren's relation gives C. On prototype-sample rows that have both: it reads 0.03 to 0.04 bluer than `bp_rp` in the median at every brightness in the set, with two thirds of rows within about 0.02 of that (6,542 rows). That is a temperature about 2% too warm, invisible on screen. The data model says it is "the sum of gaia_source.nu_eff_used_in_astrometry and a correction to that value derived by AGIS"; why it runs bluer was not looked into *(computed)*.
- Neither: 5772 K, flagged on the card (3 rows in 37,146).
- Hipparcos rows: #5's relation from V-I (above), from the [Gaia DR3 documentation](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html) (scatter 0.082). #5 measured it against DR4 at a median of +0.015 and spread 0.031. DR4's own Hipparcos relations (Table 5.3, as BP-Hp minus RP-Hp) agree with it within 0.01 for V-I up to 2 and differ by 0.08 at V-I = 3 *(computed)*; nothing to gain from switching.

**Gaia Sky** follows the same chain with different parts: colour, minus reddening when the row has it, to temperature by [Jordi et al. 2010](https://arxiv.org/abs/1008.0815), then to RGB from a table computed from model star spectra ([Harre & Heller 2021](https://arxiv.org/abs/2101.06254)) in place of a blackbody ([gaiasky-catgen](https://codeberg.org/gaiasky/gaiasky-catgen); [gaiasky `ColorUtils.java`](https://codeberg.org/gaiasky/gaiasky)). That table is the refinement to try if blackbody colours look wrong.

### Step 5: brightness

- **G to V.** The polynomial in step 5 is from the [Gaia DR3 documentation, photometric relationships](https://gea.esac.esa.int/archive/documentation/GDR3/Data_processing/chap_cu5pho/cu5pho_sec_photSystem/cu5pho_ssec_photRelations.html) (scatter 0.030 mag, C from -0.5 to 5.0). DR4's Table 5.3 gives instead `V - G_RP = -0.00035 + 0.72659 C + 0.06687 C²`, valid for C from -0.5 to 4.2. On DR4 photometry the two give V within 0.01 to 0.05 mag: the G form is fainter by a median of +0.010 to +0.017 mag for C below 1.5, +0.030 for C 1.5 to 2, +0.043 to +0.046 for C 2 to 3, +0.038 for 3 to 3.5 and +0.006 for 3.5 to 4.2 (7,286 stars; two thirds of each bin within about 0.01 of its median) *(computed)*. The recipe keeps the G form because G exists for every row while RP is missing for 0.49% of the prototype sample, nearly all the rows that also lack `bp_rp`. Barnard's Star: 9.635 by the G form, 9.578 by DR4's RP form; the catalogue value V = 9.511 was not checked at its source (see Unverified).
- **Hipparcos rows.** V straight from the 1997 catalogue, which #5 fetches. Where it is missing, G from Hp and V-I by #5's relation (`G = Hp + 0.01546 - 0.4308 (V-I) - 0.01872 (V-I)²`, DR3 documentation, scatter 0.082), then V as for a Gaia row.
- **Absolute magnitude** is the magnitude from 10 pc; Gaia's papers write the same as `M_G = G + 5 + 5 log10(ϖ / 1000)` ([Gaia Collaboration, Babusiaux et al. 2018](https://arxiv.org/abs/1804.09378)).
- **From the camera.** Flux falls with the square of distance; in magnitudes, `+5 log10` of the distance ratio. Checked *(computed)*: camera at the star's distance returns the catalogue magnitude; doubling the distance adds 1.5051 mag and multiplies flux by 0.2500; 5 mag is a factor 100.
- **The range is large.** Magnitude -1 to 20 is a factor of 250 million. Squeezing that into pixels is #7's and #9's; the recipe ends at linear flux.
- **Radius and luminosity** play no part in drawing: the Sun from 1 pc is 0.009 arcsecond across *(computed)*. DR4 has `radius_flame` and `lum_flame` in `gaiadr4.ap_xp` (archive table list), model outputs for the card only.

### Step 6: dust

- DR4's `ag` is the G-band extinction and `ebpminrp` the reddening, "assuming source is a single star", from the module named in `extinction_origin` ([data model](https://gea.esac.esa.int/archive/documentation/GDR4/Gaia_archive/chap_datamodel/sec_dm_main_source_catalogue/ssec_dm_gaia_source.html)). They are model fits; 61 Cygni A shows how wrong one can be.
- Size in the prototype sample *(computed)*:

| Stars (share of the sample) | `ag`, median | True brightness understated by |
| --- | --- | --- |
| all (99.4% have `ag`) | 0.41 mag (one in six above 1.09, one in twenty above 1.86) | ×1.46 (×2.73, ×5.57) |
| nearer than 500 pc (19%) | 0.18 | ×1.19 |
| 500 to 1000 pc (29%) | 0.28 | ×1.29 |
| 1 to 2 kpc (25%) | 0.54 | ×1.64 |
| beyond 2 kpc (27%) | 0.79 | ×2.07 |
| within 10° of the galactic plane (46%) | 0.77 | ×2.04 |
| more than 30° from it (18%) | 0.16 | ×1.15 |

  The reddening `ebpminrp` has a median of 0.21 mag (one in six above 0.55). Through step 4 that makes the median star 9% too cool and one in six 20% too cool *(computed)*. Half the stars in the set lie beyond 1 kpc (median 1035 pc), so this is not a small effect away from the Sun; it is invisible from the Sun.

- **From the Sun** nothing is wrong: the dark lanes of the Milky Way appear by themselves, because stars behind dust are dim or absent.
- **From elsewhere** nearby stars are right; stars a kiloparsec or more away in the plane are too faint and slightly too red. The dimming stays attached to the stars, not to the dust between them.
- **Correcting** is two subtractions per star, but it uses a model value, removes the dust from every viewpoint including the Sun's, and is still wrong elsewhere without a three-dimensional dust map.

### Units

The parsec is exactly 648,000/π astronomical units ([IAU 2015 B2](https://arxiv.org/abs/1510.06262)); the astronomical unit is 149,597,870,700 m and the light-year is light's travel in 365.25 days, 9,460,730,472,580,800 m (IAU 2012 B2 and the Julian year, as astropy's constants cite them). Ratio: 3.2615637771674333 ly per pc *(computed; equal to astropy's `u.pc.to(u.lyr)`)*.

## The snippet

numpy only. It is the code the checks below were run on. `is_measured` restates #3's cut so the recipe can be run end to end; #3 owns it.

```python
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
```

Its test, on DR4 rows; it needs astropy for the cross-checks and, for the colour lines, the CIE table as a CSV file:

```python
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
    assert R.is_measured(plx, err, z, "all_source_astrometry", 1.0, False)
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

# the cut: the RUWE rule doubles the bar, rows without a bias are tested uncorrected, flagged rows are out
assert R.is_measured(1.3, 0.1, np.nan, "gaia_source_environment", np.nan, False)
assert not R.is_measured(1.29, 0.1, np.nan, "gaia_source_environment", np.nan, False)
assert not R.is_measured(2.0, 0.1, -0.05, "all_source_astrometry", 1.5, False)
assert not R.is_measured(2.0, 0.1, -0.05, "all_source_astrometry", 1.0, True)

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

ESA's bias code for rows without the column (from its repository; it needs scipy and pandas and reads its coefficient files from the working directory):

```python
from calcZ import calcZ          # github.com/esa/gaia-dr4-parallax-bias-correction
calcZ("A48_CY31")               # load the final solution once
nu = np.where(np.isfinite(bp_rp), 1.76 - (1.61 / np.pi) * np.arctan(0.531 * bp_rp), 1.43)
Z = calcZ(G, nu, ra, dec)       # mas; subtract from parallax
```

## Checks

Run on 2026-12-17 with numpy 2, astropy 8.0.3 and DR4 rows fetched that day. "Expected" is from an independent reference unless it says otherwise.

| # | Check | Computed | Expected | Result |
| --- | --- | --- | --- | --- |
| 1 | Parsec in light-years | 3.2615637771674333 | 3.2615637771674333 (astropy) | pass |
| 2 | Matrix A is a rotation | A·Aᵀ - 1 below 3e-16, determinant 1 | exact | pass |
| 3 | A rebuilt from the three defining angles | differs from the printed matrix by 3e-16 | Gaia DR3 documentation Eq. 4.62 | pass |
| 4 | North galactic pole from A | ra 192.85948°, dec +27.12825° | the definition | pass |
| 5 | Galactic centre direction from A | ra 266.40499°, dec -28.93617° | 266.40510°, -28.93618° (Reid & Brunthaler 2004), 0.33″ away | pass |
| 6 | Catalogue `l`, `b` against step 2, 7,690 DR4 rows | largest difference 2.4e-7 mas | DR4 columns | pass |
| 7 | astropy `Galactic` against catalogue `l`, `b` | median 23.5 mas, maximum 24.9 mas | a constant offset (FK5-based definition) | pass, documented |
| 8 | Step 3 against astropy `Galactocentric`, 5000 points to 10 kpc | largest difference 0.022 pc | below the 31 pc uncertainty of R0 | pass |
| 9 | astropy's documented matrices written out by hand | 4e-12 pc from astropy | astropy | pass |
| 10 | The Sun in step 3 | (-8121.973366, 0, 20.8) pc | same from astropy | pass |
| 11 | Proxima Centauri, DR4 5853498713190525696, ϖ 768.0238 ± 0.0102 mas, Z -0.0613 | 1.3019 pc = 4.2464 ly | 1.2959 pc from Hipparcos 771.64 ± 2.60 mas | pass, 0.46%, 1.4 Hipparcos errors |
| 12 | Barnard's Star, DR4 4472832822427129472, ϖ 546.9428 ± 0.0163 mas, Z -0.0471 | 1.8282 pc = 5.9627 ly; placement (1.5191, 0.9147, 0.4450) pc | 1.8238 pc from Hipparcos 548.31 ± 1.51 mas | pass, 0.24% |
| 13 | tau Ceti, DR4 2452378776434477184, Z -0.0641 | 3.6503 pc | 3.6502 pc from Hipparcos 273.96 ± 0.17 mas | pass |
| 14 | 61 Cygni A, DR4 1872046609345556480, Z -0.0523 | 3.4961 pc | 3.4865 pc from Hipparcos 286.82 ± 6.78 mas | pass, 0.1 Hipparcos errors |
| 15 | Pleiades: 168 DR4 rows chosen by sky position and proper motion only; all pass the cut's parallax test | median distance 135.4 pc = 441.5 ly (176 stars with the binaries of row 18); centre (-120.6, 28.9, -53.9) pc | 136.2 ± 1.2 pc by radio interferometry ([Melis et al. 2014](https://arxiv.org/abs/1408.6544)) | pass, 0.6% short |
| 16 | Pleiades: a compact clump? | median distance from centre 2.6 pc; rms 2.6 pc along the line of sight, 1.4 pc across | a cluster a few parsecs across | pass |
| 17 | Hyades: 142 DR4 rows, same kind of selection; all pass the parallax test | median distance 46.5 pc = 151.7 ly (146 stars within 15 pc of the centre, with the binaries of row 18); centre (-43.0, -0.2, -17.5) pc | 46.34 ± 0.27 pc ([Perryman et al. 1998](https://arxiv.org/abs/astro-ph/9707253)); 47.03 ± 0.20 pc ([Lodieu et al. 2019](https://arxiv.org/abs/1905.01245)) | pass, between the two |
| 18 | Repaired binaries in the two cluster fields | Pleiades field: 69 binaries with a null `parallax` in `gaia_source`, 8 with the cluster's motion (from the binary table), all 8 pass the test, at 131.8 to 136.1 pc. Hyades (G < 12): 244, 9, all 9, at 44.9 to 52.4 pc | members at the cluster distance | pass |
| 19 | The Sun's height: median z of measured stars in a column through the Sun | -6 to -21 pc for columns of radius 200 to 500 pc (400 to 1,770 stars; statistical error about ±10 pc) | -20.8 ± 0.3 pc below the Sun ([Bennett & Bovy 2019](https://arxiv.org/abs/1809.03507)) | consistent; a sanity check, not a measurement |
| 20 | Hipparcos position moved to J2017.5 against DR4, four stars | 0.02 to 0.51″; 50 to 272″ when not moved | below 1″ | pass |
| 21 | DR4 row of Barnard's Star moved back to J1991.25 with astropy | 0.001″ from the Hipparcos position | 0 | pass |
| 22 | Temperature from the Sun's colour, C = 0.82 | 5684 K | 5772 K (IAU nominal) | pass, 1.5% |
| 23 | Temperature formula against DR4 `teff`, stars with `ag` < 0.1 | median ratio 0.976 to 1.025 by colour range | 1 | pass |
| 24 | Temperature of Barnard's Star, Proxima, tau Ceti, 61 Cygni A | 3046, 2624, 5110, 4363 K | DR4 `teff` 3146, 2837, 5384, 6011 K | pass within 8% for the first three; DR4's 6011 K for 61 Cygni A comes with 1.9 mag of dust at 3.5 pc and is wrong |
| 25 | Chromaticity of a 2856 K blackbody | (0.44754, 0.40743) | (0.44758, 0.40745), CIE illuminant A | pass |
| 26 | Blackbody RGB against colour-science, 12 temperatures | largest difference 0.00025 | 0 | pass |
| 27 | C from `pseudocolour` against `bp_rp`, 6,542 DR4 rows | median -0.03 to -0.04 by brightness | 0 | pass for display (2% in temperature) |
| 28 | ESA's bias code against its own test values; against the DR4 column | 3e-6 mas over 65,749 stars; 0.00015 mas over 6,575 rows | 0 | pass |
| 29 | Bias code with ν_eff from `bp_rp`, as for rows without the column | at most 0.0055 mas from the column; distances within 0.56% | well below the parallax error | pass |
| 30 | Source-environment parallax minus main-solution parallax, same 1,198 stars | median +0.008 mas | 0 (the bias carries over) | pass |
| 31 | A constant in place of the bias, best case (-0.060 mas) | distances off by up to 8.6% | below the parallax error | fail, hence the code |
| 32 | Brightness with the camera at the Sun | catalogue magnitude, difference 0.0 | catalogue magnitude | pass |
| 33 | Brightness at twice the distance | +1.5051 mag, flux × 0.2500 | 5 log10(2) = 1.5051; one quarter | pass |
| 34 | Shader form against magnitude form | ratio 1.0 | 1 | pass |
| 35 | V from G (DR3 relation) against V from RP (DR4 relation), 7,286 DR4 stars | +0.006 to +0.046 mag by colour | 0 | pass for display (at most 4% in flux) |
| 36 | DR3 against DR4 photometry, same stars | `bp_rp`: DR4 redder by 0.007 in the median; G: DR4 fainter by 0.018, up to 0.029 for the reddest stars (1,056 stars) | 0 | pass for colour; G offset absorbed in check 35 |
| 37 | G and C for Hipparcos rows (#5's relations) against DR4, four nearby stars | G within 0.03 to 0.08 mag; C within 0.07 to 0.28 | DR4 `phot_g_mean_mag`, `bp_rp` | pass for G; C worst for red dwarfs (#5's spread 0.031 is for clean stars) |
| 38 | Blackbody matched to `bp_rp` directly (rejected path, DR3 colours) | 5955 K for the Sun's colour, 2291 K at C = 3.0 | 5772 K; about 3000 K | fail, hence rejected |

The queries, for anyone repeating this. Named stars: `gaiadr4.dr3_neighbourhood` by DR3 `source_id`, joined to `gaiadr4.gaia_source` (keep the match with the smallest `angular_distance`: Proxima's DR3 id also matches a G = 19 neighbour 0.8 arcsecond away). Pleiades: within 1.5° of ra 56.75, dec 24.12, G < 13, proper motion within 2.5 mas/yr of (19.997, -45.548). Hyades: ra 62 to 72, dec 11 to 21, G < 12, `pmra` 75 to 135, `pmdec` -60 to -5. Neither uses the parallax, so the clump in distance is a result. Each cluster query is repeated for rows with a null parallax, joined to the two binary tables. Samples: #3's cut with `random_index` ranges. A warning for anyone repeating this: the archive's synchronous service sometimes returns fewer rows than match, with status OK (8,193 of 10,320 in one test); compare every sample with a `COUNT(*)` of the same condition.

## What differs for DR3

The recipe was first written for DR3; for that release:

- Epoch J2016.0, so Hipparcos rows move 24.75 years.
- No bias column. Z comes from the `gaiadr3-zeropoint` package ([Lindegren et al. 2021](https://arxiv.org/abs/2012.01742); [code](https://gitlab.com/icc-ub/public/gaiadr3_zeropoint)), inputs G, `nu_eff_used_in_astrometry`, `pseudocolour`, `ecl_lat` and `astrometric_params_solved` (31 or 95 only); -0.017 mas where it is undefined. Zinn 2021 found it over-corrects stars brighter than G ≈ 10.8 by about 0.015 mas ([abstract](https://arxiv.org/abs/2101.07252)).
- `teff_gspphot`, `ag_gspphot`, `ebpminrp_gspphot` in place of `teff`, `ag`, `ebpminrp`.
- `bp_rp` missing for 0.7% of rows with `parallax_over_error` > 10; DR3's own `pseudocolour` exists only for six-parameter solutions.
- Record ids differ: Barnard's Star is 4472832130942575872 in DR3 and 4472832822427129472 in DR4. Provenance must name the release with the id.
- On DR3 the same checks passed: Proxima 1.3019 pc, Barnard's Star 1.8281 pc, Pleiades 134.9 pc, Hyades 46.6 pc.

## Unverified

- That DR3-era relations (colour to temperature, G to V, Hipparcos to Gaia) hold for DR4 photometry. DR4's documentation is silent; the support is the measured shift between releases (check 36) and the comparison with DR4's own V relation (check 35).
- The paper behind `tentative_parallax_bias` (Lindegren et al. 2026, "submitted" per the [DR4 bibliography](https://gea.esac.esa.int/archive/documentation/GDR4/bib.html)) was not read; the function's inputs are taken from ESA's code and its test query, and its validity from the DR4 documentation section 4.6.3.1.
- That the bias function, calibrated on main single-star solutions, holds for source-environment solutions. Supported only by the +0.008 mas median difference between the two solutions of the same stars.
- Whether the binary-table parallaxes share the main solutions' bias. The recipe applies the `gaia_source` bias column, which those rows carry.
- The V magnitudes of Barnard's Star (9.511) and Proxima were not read at a reference; V is checked only through the two Gaia relations.
- The temperature formula above C = 1.5 is checked against mean relations and DR4's model temperatures, not against stars with independent temperatures; below C = -0.12 it is untested.
- The IAU texts for the light-year and the astronomical unit could not be fetched; the values are astropy's, which cites them.
- Zinn 2021 was read as an abstract only.
- Whether Gaia Sky's colour table is linear or encoded was not checked.

## Surfaced

Nothing found conflicts with a requirement in the map's Notes. A measured placement, as the glossary defines it, is what inverse parallax gives.

- **For #8 (fetch).** The fetch needs, besides #3's columns: `ra`, `dec`, `phot_g_mean_mag`, `bp_rp`, `pseudocolour`, `phot_rp_mean_mag` (for the card), `tentative_parallax_bias`, `astrometry_origin`; and the binary tables' `parallax`, `parallax_error`, `pmra`, `pmdec`. Rows without a bias value need ESA's code once, after the fetch. The archive's synchronous service can silently return a partial result; count before trusting a query. The ARI mirror answered when ESA's service timed out, but it has no binary tables and no `dr3_neighbourhood`.
- **For #3 (cut).** Agreed. One detail it can use: every source-environment row in the G < 14 cut also has a main single-star solution with a bias value, and the two parallaxes differ by +0.008 mas in the median, so testing those rows on the uncorrected parallax is stricter than needed but safe.
- **For #9 (looks).** The white point (on a standard display the Sun comes out slightly warm, #fff1ea; about 6530 K is neutral), saturation (true star colours are pale; Gaia Sky exaggerates them) and the mapping from linear flux to pixels are taste.
- **For #7 (drawing).** Stored placements are fine in 32-bit floats, but a camera 8 kpc from the origin subtracting large numbers in 32-bit shader arithmetic steps by 0.0005 pc *(computed)*; positions relative to the camera avoid it. The colour table is linear light; encode once.
- **For #10 (card).** Distance with range, the bias and where it came from, the parallax's table, the colour path, T, V and how it was derived; Gaia's `teff`, `ag`, radius and luminosity where they exist, labelled as model outputs.
- **The map's open question on dust** is answered: no correction is needed to pass the Truth test, which is the sky from the Sun. A note on the card or in the atlas should say that away from the Sun each star is shown as dimmed and reddened as we see it.
- **astropy.** Its `Galactic` frame sits 24 milliarcseconds from Gaia's, and its documentation of the `Galactocentric` defaults is out of date. Neither matters once A and the four explicit parameters are used.
