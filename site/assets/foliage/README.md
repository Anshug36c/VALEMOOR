# Leaf cluster — optional CC0 image-based foliage

- **Source:** [LeafSet004](https://ambientcg.com/a/LeafSet004) from ambientCG,
  distributed under [CC0 1.0](https://docs.ambientcg.com/license/). The source
  page describes its technique as an **approximation**; this is an image-based
  foliage atlas, not a verified photogrammetry scan.
- **Source archive:** `LeafSet004_1K-JPG.zip`, SHA-256
  `b9994984499c42cab9ac7327fe8c4821103b83f802dc76f133c5131af04372e6`.
  Source colour JPEG SHA-256
  `788e20c5394e9530ef91b6182caf104fc14d885131531416b12309a9469c1da6`;
  opacity JPEG SHA-256
  `008a7060faa53fd049ca63c85d059147098984df18c017a98ee2be3e260daadf`.
- **Adaptation:** 52 rotated and resized leaf images from the source's six
  atlas cells are composited into a deterministic 1024 × 1024 cluster, with
  the opacity map as alpha. The result is downsampled to 512 × 512 and saved
  as a lossless RGBA WebP, `leaf-cluster.webp` (about 203 KiB), SHA-256
  `2f80afd0d7071de274bd821bc321206d904dcc246afd407ed444bf1314f1d0b9`.
  The original files and this generated file are not interchangeable.
- **Reproduction:** download the above archive separately, extract its Color
  and Opacity 1K JPEGs, then run
  `python3 tools/material-assets/prepare-leaves.py SOURCE_DIR OUTPUT.webp`.
  Python Pillow 13.0.0 was used; no network access is needed by the script.
- **Runtime:** a single local sRGB atlas is asynchronously shared by the
  instanced broadleaf cards and the corresponding wind-deformed alpha-tested
  shadow material. If the image fails, the generated atlas remains in use.
  `?foliage=0` opts out; `?fx=0` does not request it. Low and mid keep depth-3
  branching, while high uses depth 4 when image-based foliage is enabled.
  This is still crossed-card geometry, not a full 3D scan. One uncompressed
  RGBA 512² texture with mipmaps is roughly 1.33 MiB of GPU storage before
  driver overhead, plus any decoded CPU image; actual allocations vary.

Created using LeafSet004 from ambientCG.com, licensed under the Creative
Commons CC0 1.0 Universal License. Attribution is appreciated but not required.
