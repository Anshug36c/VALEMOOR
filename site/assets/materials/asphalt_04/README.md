# Asphalt 04 — optional CC0 road surface

- **Asset:** [Asphalt 04](https://polyhaven.com/a/asphalt_04), photography by
  Sergej Majboroda and processing by Jenelle van Heerden, published by Poly
  Haven. Its reported real-world footprint is approximately 4.04 × 4.04 m.
- **License:** [CC0 1.0](https://polyhaven.com/license). Attribution is not
  required, but is given here and in the in-game asset credits.
- **Source:** Poly Haven's 2K JPEG diffuse, OpenGL normal, roughness and
  displacement maps, available from its [asset file API](https://api.polyhaven.com/files/asphalt_04).
  SHA-256 of the originals:

  | Source map | SHA-256 |
  |---|---|
  | Diffuse | `e02ac16d23ea97008c2507cf58bfad7c18a3b5933b5bdea14f7f90f33a784976` |
  | `nor_gl` | `16ab393a8e9135ff1f30545bc0bc46b7b7f79da8db881bcb0da22cd12d528257` |
  | Rough | `4a5090564b400e481af564f97e2f8ba0db820a61f6b2d50d0cfe92160a7161ab` |
  | Displacement | `8cd3db77f2d618cb0c6ed46f043355541cc9e2b725fa335d10e0d2b0511f0aea` |

- **Adaptation:** colour and normal were recompressed as lossy WebP. Height
  (red) and roughness (green) were packed into a lossless WebP; blue is zero.
  A 1K version was Lanczos-downsampled from the 2K maps. The diffuse uses sRGB;
  normal and packed scalar data are sampled in linear space. The shader uses
  the height for UV-only parallax, not geometric displacement.
- **Local files and SHA-256:**

  | File | SHA-256 |
  |---|---|
  | `color-1k.webp` | `6e79e9d21ae1692cf0bc9c0daea5671ab37a98e24b8242f3b7304718047a748f` |
  | `normal-1k.webp` | `0a03ea0245b977cc4954b8c1fd203cb1f33a1986b84f839a910ce465399d053c` |
  | `height-roughness-1k.webp` | `be9d2ca1368364ac0775bf2a169cf8e85a8cc30d6be3a43c02cd077c822df8bc` |
  | `color-2k.webp` | `85c1fe2150c8d80a9215206daf006d019527d60548a5b8c0014c894e06feddde` |
  | `normal-2k.webp` | `fe7db69f256b1adc02f53ca6f420e4086cbbdeae5471d81d7abe183cff147f1d` |
  | `height-roughness-2k.webp` | `c4f621ea69de505ee732341e4e1a99088a899b6b8ed97ba4cfacc81a47f0c33c` |

`tools/material-assets/prepare-asphalt.py` reproduces the conversion from the
separately downloaded originals (Pillow 13.0.0 was used). The game requests only
the three local maps for the active tier: 1K on low/mid and 2K on high. If any
map fails to load or decode, the complete procedural road remains in place.
`?asphalt=0` opts out, and `?fx=0` does not request the maps. No external
service is contacted by the game. A full mip chain of three uncompressed RGBA
textures is roughly 16 MiB at 1K or 64 MiB at 2K on the GPU, before driver
and CPU-image overhead; the WebP download sizes are smaller.
