# Milky Way Atlas

An atlas of the Milky Way in three dimensions, drawn from what has actually been observed. It exists to show which stars and other objects we have found, and where they are.

## Language

### What is drawn

**Atlas**:
The whole of the Milky Way Atlas: every observed object, drawn where it is. Nothing in it is invented.
_Avoid_: Simulator, simulation, model

**Object**:
A real body or structure in space that a catalogue lists, such as a star, a planet or a nebula.
_Avoid_: Source (Gaia's own word for this), entity, body

**Synthetic object**:
An object that no catalogue lists, generated to fill in what has not been observed. The atlas has none; if they are ever added they form a separate, labelled layer.
_Avoid_: Simulated star, filler, procedural star

**Marker**:
A schematic helper that is not data, such as the Sun's position, the galactic centre, a distance ring or a label. Always visibly schematic and can be switched off.
_Avoid_: Overlay, guide, decoration

### Where it comes from

**Catalogue**:
A published set of observed objects with their measured values, such as Gaia DR3 or Hipparcos.
_Avoid_: Dataset, database, source

**Provenance**:
For one object: the catalogue and record it came from, and the values that catalogue published for it. Every object has it and it can always be looked up.
_Avoid_: Source, metadata, attribution

### Where it is

**Placement**:
An object's position in three-dimensional space, worked out from its direction on the sky and its distance.
_Avoid_: Location, coordinates

**Measured placement**:
A placement whose distance comes from a measurement good enough to trust by itself: a parallax at least ten times its allowed error.
_Avoid_: Good star, clean star, high quality, verified

**Uncertain placement**:
A placement from a parallax alone whose error is too large to trust by itself. The atlas draws it only for a naked-eye star, and only when the allowed error is smaller than the parallax, so its range has a far end (Betelgeuse, Rigel, Alnilam, R CrB): it stays in the Measured layer, labelled uncertain, its range showing how wide it is. A naked-eye star whose range has no far end is drawn at its estimated placement instead, still in the Measured layer, labelled estimated; one with no estimate either is not drawn. Any other star is drawn at its estimated placement in the Estimated layer, or not at all. For a Hipparcos star the better of its two records is used: the one that passes the bar, else the one whose parallax is the larger multiple of its allowed error.
_Avoid_: Estimated, approximate, guessed

**Member placement**:
A star of a star cluster or a galaxy beyond the disc, drawn at that object's distance rather than its own: its proper motion and parallax agree with the object's, and the object's distance is known far better than any one star's. Globular clusters, rich open clusters farther than 500 pc, the Magellanic Clouds, Sagittarius and the Milky Way's dwarf galaxies out to Leo I (pipeline/clusters.py). Only objects whose agreeing stars are at least four fifths its own, measured against its surroundings, are placed. Its range is the object's distance and depth; its card names the object. It stays in the Measured layer when its own parallax passes the bar, else it is in the Estimated layer. Without it a cluster is smeared into a streak pointing at the Sun, and a dwarf galaxy's stars are put where a model of the Milky Way has stars.
_Avoid_: Cluster star (any star may be in a cluster), moved, corrected

**Layer**:
The stars of one kind of placement, switched on and off as a whole. **Measured** holds the measured placements and the naked-eye stars that miss the bar, at their estimated or uncertain placement and labelled so, and is what the atlas opens on; **Estimated** holds the estimated placements, and the visitor adds it. Each is its own tree of tiles.
_Avoid_: Tier, level, dataset, Verified

**Estimated placement**:
A placement whose distance leans on a model of the galaxy because the measurement alone is too uncertain. The object is real; its distance is partly inferred. Always labelled as estimated.
_Avoid_: Simulated, guessed, low quality

**Allowed error**:
The error a measured parallax is taken to have: its stated error widened by what is known about how far stated errors fall short. For Gaia 1.3 times the stated error, 2.6 times for a poor fit or a solution Gaia flags, with the uncertainty of the bias correction added; for Hipparcos twice the stated error. It is the atlas's best account of one standard deviation, and what a measured placement is tested with.
_Avoid_: Stated error (that is the catalogue's own, unwidened), tolerance

**Distance range**:
The span an object's distance lies in with about two chances in three, as well as that is known. One meaning, two routes: for a measured placement it is 1000 ÷ (parallax ± its allowed error), the range the atlas vouches for; for an estimated placement it is the catalogue's own bounds, the 16th and 84th percentiles of its estimate, which cannot be widened the same way. When the parallax minus its allowed error is not positive the range has no far end. Drawn on every star's card and sheet, from the Sun to twice the distance, so its width shows how sure the distance is.
_Avoid_: Error bar, confidence interval

### How the stars are held

**Tile**:
A cube of space and the brightest stars in it that no larger cube above it took, read and drawn brightest first. Every star is in exactly one tile; the tiles form an octree.
_Avoid_: Chunk, block, cell

**Page**:
The 8,192 stars of a tile that are read and drawn together; a tile is one or more pages from its start.
_Avoid_: Batch

**Short card**:
What is kept for a star new in 1.4, beside its tile: its Gaia id and its distance range, 12 bytes. With its record (place, brightness, colour) and its layer it makes the star's card. A star of the atlas before 1.4 keeps its full card.
_Avoid_: Mini card, stub

**Tile order**:
The stars of every tile laid end to end, tiles in the order of their index. A star's row in tile order is what the viewer knows it by when it reads tiles; it changes with every build, as a row of `stars.bin` does.
_Avoid_: Tile row number, star id

**Cut**:
The pages drawn from where the camera is: pages in order of how bright the brightest star of each can look from there, until the star budget is full, and always every page of every tile that holds the camera. It depends on where the camera is, not where it looks.
_Avoid_: Level of detail, LOD

**Light map**:
The summed light of the catalogued stars in a tile's cube, its own and those of every tile below it, cell by cell of a grid over the cube, by colour, with where in each cell that light sits. It is the catalogue's light added up and nothing else: nothing is invented, guessed or filled in, and a cell with no catalogued star in it has no light. Where the stars of a tile are not all drawn, the light map's light less that of the stars drawn shows, in the cell it belongs to, as glow.
_Avoid_: Background, haze, texture, impostor, fill

**Kept picture**:
While the camera rests, the stars past the cut that are in view, drawn brightest first, a share each frame with what the frame has left of its budget, into a picture the viewer keeps and adds to every frame. A star in the kept picture is taken out of its tile's light map, so it is counted once. The picture belongs to one place and one direction: turned, it is shown turned until one for the new direction is drawn; moved, or with another exposure, look or layers, it fades out and the light maps carry its light again.
_Avoid_: Cache, accumulation buffer, still frame
