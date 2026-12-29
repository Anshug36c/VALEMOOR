#!/usr/bin/env python3
"""Prepare the local Poly Haven Asphalt 04 textures (offline, requires Pillow).

Usage: python3 prepare-asphalt.py /directory/with/source-jpegs /output/directory
Input names: Diffuse.jpg, nor_gl.jpg, Rough.jpg, Displacement.jpg, all 2K.
Sources and hashes are documented in site/assets/materials/asphalt_04/README.md.
The original files are not modified. WebP lossless is used for the packed data
map so its height (red) and roughness (green) channels stay independent.
"""
from pathlib import Path
import argparse
from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
args.output.mkdir(parents=True, exist_ok=True)

source = {
    "color": Image.open(args.source / "Diffuse.jpg").convert("RGB"),
    "normal": Image.open(args.source / "nor_gl.jpg").convert("RGB"),
    "roughness": Image.open(args.source / "Rough.jpg").convert("L"),
    "height": Image.open(args.source / "Displacement.jpg").convert("L"),
}
if any(image.size != (2048, 2048) for image in source.values()):
    raise ValueError("expected the 2048 × 2048 source maps")
for name, size in [("2k", 2048), ("1k", 1024)]:
    def resize(image):
        return image if image.width == size else image.resize((size, size), Image.Resampling.LANCZOS)
    color, normal = resize(source["color"]), resize(source["normal"])
    height, roughness = resize(source["height"]), resize(source["roughness"])
    data = Image.merge("RGB", (height, roughness, Image.new("L", (size, size))))
    color.save(args.output / f"color-{name}.webp", quality=90, method=6)
    normal.save(args.output / f"normal-{name}.webp", quality=95, method=6)
    data.save(args.output / f"height-roughness-{name}.webp", lossless=True, method=6)
    print(name, "written")
