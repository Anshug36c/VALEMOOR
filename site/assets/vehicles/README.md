# Vehicle asset provenance

These player-car GLBs are bundled locally and loaded one at a time. The four
remaining fleet profiles and traffic use the original procedural vehicles. See
[visible in-game credits](../../CREDITS.html) for full attribution and licenses.
All models below are licensed **CC BY 4.0**; the original Car Concept license
also excludes logos and associated trademarks.

| Fleet ID | Original | Creator / source | Local GLB SHA-256 |
|---|---|---|---|
| `miravel` | [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept) | Eric Chadwick / Darmstadt Graphics Group GmbH; derived from a model by Unity Fan | `41a186ea24c400337d3d7cb76e98d19af184ec403924aa9715c93e861d063c69` |
| `kestrel` | [Grand Tourer](https://models.vinish.dev/realistic-cars/grand-tourer.glb) | vinish.dev, [realistic cars](https://vinish.dev/free-3d-models/realistic-cars) | `095ac2a4e6aec66e2911487fdc71411192d0faeef3f68c862d04b7b84cb06f4c` |
| `aeris` | [Widebody Drift Coupe](https://vinish-models.pages.dev/sports-cars/widebody-drift-coupe.glb) | vinish.dev, [sports cars](https://vinish.dev/free-3d-models/sports-cars) | `ef3986a1e2b890719a0c464d898cc0a73a85197886781a39b1d3b5292f21e22c` |
| `solace` | [Hypercar](https://vinish-models.pages.dev/sports-cars/hypercar.glb) | vinish.dev, [sports cars](https://vinish.dev/free-3d-models/sports-cars) | `8a004a6c2a8e80697ea971010752699306241ef130e71cfcc33ea1cce10debe2` |
| `strada` | [Sixties Sports Coupe](https://vinish-models.pages.dev/classic-cars-1950s-1970s/sixties-sports-coupe.glb) | vinish.dev, [classic cars](https://vinish.dev/free-3d-models/classic-cars-1950s-1970s) | `32560b371a2315b330fcb40af582720de427289c4dd6ee47b4f186e1673dbc10` |
| `lumen` | [Electric Sports Saloon](https://vinish-models.pages.dev/sports-cars/electric-sports-saloon.glb) | vinish.dev, [sports cars](https://vinish.dev/free-3d-models/sports-cars) | `1dbb51ae3d55f00efb4057ae6a2f5a1459ba4dad9fb67ad4466bb7fa99faa43d` |
| `bravado` | [Muscle Coupe](https://models.vinish.dev/realistic-cars/muscle-coupe.glb) | vinish.dev, [realistic cars](https://vinish.dev/free-3d-models/realistic-cars) | `fa710e31da12ed84c8f3a52fe6527feaa342af78fb5ac542c4e003eedc338c67` |
| `terra` | [Boxy Off-Roader](https://models.vinish.dev/realistic-cars/boxy-off-roader.glb) | vinish.dev, [realistic cars](https://vinish.dev/free-3d-models/realistic-cars) | `f5430178a10b10815104302b237033dadae419541d13ab30c01984899ff5bdbf` |

## Adaptations

Vinish models were repacked with palette textures and joined compatible
primitives; the editable paint and lamp materials and separate wheel and
steering nodes were retained. Caliper triangles were separated from the static
body by proximity to each wheel hub. At runtime, calipers follow steering and
suspension without rotating with the discs; paint and lamps are also adjusted.

Car Concept has the `License Plate` and `InteriorSteeringEmblem` nodes removed;
all uses of the identified logo emissive texture and the branded tyre-sidewall
colour and normal textures are removed, then unused textures are pruned.
Unused alternate material variants are removed. Rigid parts are flattened and
joined without joining the independently controlled wheels and steering wheel.
At runtime its brake calipers steer with the wheel but do not rotate with the
disc. Paint is recoloured. This is a modified derivative; the Khronos marks are
not licensed as part of it.

Preparation scripts, pinned dependencies and instructions are in
[`tools/vehicle-assets`](../../../tools/vehicle-assets/README.md). The scripts
operate on separately obtained source GLBs; no downloads occur at runtime.
