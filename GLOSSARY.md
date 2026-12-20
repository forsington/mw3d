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
A placement whose distance comes from a measurement good enough to trust by itself.
_Avoid_: Good star, clean star, high quality

**Uncertain placement**:
A placement whose distance comes from a measurement alone, like a measured placement, but whose error is too large to trust by itself. Always shown with how uncertain it is.
_Avoid_: Estimated, approximate, guessed

**Estimated placement**:
A placement whose distance leans on a model of the galaxy because the measurement alone is too uncertain. The object is real; its distance is partly inferred. Always labelled as estimated.
_Avoid_: Simulated, guessed, low quality
