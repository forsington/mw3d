// Real pictures for the star sheet (#88): the Sun, and the four stars whose discs have been imaged in detail. Each is a
// published picture from its publisher's own page, cut square round the star and made small; nothing else is changed.
// A picture's credit is its publisher's wording, unaltered, and links to the page it came from. credits.html lists
// each with its paper and licence.
// The Sun's picture is pictures/sun.jpg: replacing that file is all it takes to show another.
// How each was cut, in the source's pixels, as (left, top) and side:
//   sun.jpg         SDO browse archive, 2024-05-09 about 12:00 UT, 2048 px: square round the disc, to 640 px
//   r-doradus.mp4   ESO video eso2412a, 1080p: (636, 170) 640, to 400 px, sound dropped; r-doradus.jpg is its last frame
//   betelgeuse.jpg  ESO potw1726a, 4000 px: (836, 941) 2126, to 600 px
//   antares.jpg     ESO eso1726a, 600 px: (80, 78) 428
//   pi1-gruis.jpg   ESO eso1741a, 2000 px: (152, 138) 1696, to 600 px
import sunUrl from "./pictures/sun.jpg?url";
import betelgeuseUrl from "./pictures/betelgeuse.jpg?url";
import antaresUrl from "./pictures/antares.jpg?url";
import pi1GruisUrl from "./pictures/pi1-gruis.jpg?url";
import rDoradusUrl from "./pictures/r-doradus.jpg?url";
import rDoradusFilm from "./pictures/r-doradus.mp4?url";

// still: the picture, or a film's last frame; film: a short silent loop
export type Picture = { still: string; film?: string; alt: string; credit: string; page: string };

const SUN: Picture = { still: sunUrl, alt: "The Sun, from NASA's Solar Dynamics Observatory",
  credit: "Courtesy of NASA/SDO and the AIA, EVE, and HMI science teams", page: "https://sdo.gsfc.nasa.gov/" };
// by Hipparcos number: a star's row changes with every export
const BY_HIP: Record<number, Picture> = {
  21479: { still: rDoradusUrl, film: rDoradusFilm, alt: "R Doradus, filmed by ALMA over a month in 2023",
    credit: "ALMA (ESO/NAOJ/NRAO)/W. Vlemmings et al.", page: "https://www.eso.org/public/videos/eso2412a/" },
  27989: { still: betelgeuseUrl, alt: "Betelgeuse, seen by ALMA",
    credit: "ALMA (ESO/NAOJ/NRAO)/E. O’Gorman/P. Kervella", page: "https://www.eso.org/public/images/potw1726a/" },
  80763: { still: antaresUrl, alt: "Antares, seen by the Very Large Telescope Interferometer",
    credit: "ESO/K. Ohnaka", page: "https://www.eso.org/public/images/eso1726a/" },
  110478: { still: pi1GruisUrl, alt: "π¹ Gruis, seen by the Very Large Telescope Interferometer",
    credit: "ESO", page: "https://www.eso.org/public/images/eso1741a/" },
};
export function pictureOf(r: { sun?: boolean; hip?: number | null }): Picture | null {
  return r.sun ? SUN : (r.hip && BY_HIP[r.hip]) || null;
}
