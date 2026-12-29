# Preparing the player vehicle GLBs

The published game does not need npm: it serves the prepared local GLBs from
`site/assets/vehicles/`. These **offline** scripts require Node 20+ and the
pinned glTF-Transform dependencies in this directory. From this directory:

```sh
npm ci
node prepare-vinish.mjs /path/to/source.glb /path/to/output.glb
node prepare-concept.mjs /path/to/CarConcept.glb /path/to/concept.glb
```

Obtain each original from the attribution table in
[`site/assets/vehicles/README.md`](../../site/assets/vehicles/README.md). The
scripts do not fetch anything and do not modify the original. Check output
visually and validate its rig, materials and license before shipping a changed
asset. Run `node site/test/node-test.mjs` and the browser vehicle regressions
from the repository root.

`prepare-vinish.mjs` first extracts brake-caliper triangles near each wheel hub
from the static body, preserving unrelated trim that happens to share a caliper
material. It protects paint and head/rear-light materials while applying a colour
palette, merges compatible primitives within a node, and prunes unused resources. `prepare-concept.mjs` removes specified excluded marks and unused
material variants, joins only stationary compatible parts and keeps the wheel
and steering hierarchies. This process is specific to the listed source files:
node names, texture assignments and transforms in different revisions may
change, and the scripts deliberately error when essential parts are missing.
Input provenance, observed adaptations, licenses and output hashes are recorded
in the site's asset README; model attribution is also visible from the game.
