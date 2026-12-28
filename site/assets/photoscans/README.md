# Namaqualand boulders — optional CC0 photoscan

- Asset: **Namaqualand Boulders 01**, photography by Greg Zaal, modeling by
  Jenelle van Heerden, published by Poly Haven: <https://polyhaven.com/a/namaqualand_boulders_01>.
- License: **CC0 1.0 Universal**, <https://polyhaven.com/license>. Attribution
  is not required by the license, but we gratefully provide it here.
- Capture context: Poly Haven's [Namaqualand collection article](https://blog.polyhaven.com/namaqualand/)
  lists this exact asset and describes photogrammetric scanning of the collection's
  rocks. The source mesh names are `realCap_Model_2.003` and `.004`. The article
  documents the collection's process; it does not provide a separate per-mesh
  capture log.
- Source: Poly Haven's 1K glTF download from
  <https://api.polyhaven.com/files/namaqualand_boulders_01>. The source glTF's
  SHA-256 is `993be7eab67d98741968d0fa74e32792f6f53437f86c1fba4563c5acce30d94f`;
  its source geometry `.bin` SHA-256 is
  `0c37e75570ec72a1e8b76fdfc1fa7d5ae62cc4ff1363f244fe06892d12618b78`.
- Local adaptation: downsampled the three 1K JPEG texture maps to 512×512,
  welded and simplified the meshes with glTF-Transform and Meshoptimizer, then
  embedded everything in the one GLB. The original 40,850 triangles become
  2,446 triangles across two meshes. The result is instanced near the road.
- Bundled `namaqualand_boulders_01_optimized.glb` SHA-256:
  `5273102326355c7bba3ca8d71c7ca917174b157495efcd610b27fbca72f12c38`.

The game works without this optional file: generated rocks remain in place if
it cannot be loaded or when `?fx=0` is used. No external asset service is
contacted at runtime.
