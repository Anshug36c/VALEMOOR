#!/usr/bin/env python3
"""Compose a game-ready leaf cluster from ambientCG LeafSet004 (CC0).

Usage: python3 prepare-leaves.py /directory/with/source-jpegs output.webp
The input directory must contain the 1K Color and Opacity JPEG files. The
composition and order are deterministic; Pillow 13.0.0 was used. No network
access is performed and the input files are not changed.
"""
import argparse
import math
import random
from pathlib import Path
from PIL import Image

parser = argparse.ArgumentParser()
parser.add_argument("source", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
color = Image.open(args.source / "LeafSet004_1K-JPG_Color.jpg").convert("RGB")
opacity = Image.open(args.source / "LeafSet004_1K-JPG_Opacity.jpg").convert("L")
if color.size != (1024, 1024) or opacity.size != color.size:
    raise ValueError("expected the ambientCG 1K colour and opacity maps")
color.putalpha(opacity)
boxes = [(0, 0, 340, 510), (340, 0, 680, 510), (680, 0, 1024, 510),
         (0, 510, 340, 1024), (340, 510, 680, 1024), (680, 510, 1024, 1024)]
leaves = [color.crop(box) for box in boxes]
cluster = Image.new("RGBA", (1024, 1024))
rng = random.Random(714)
for i in range(52):
    angle = i * 2.39996323 + rng.uniform(-.2, .2)
    radius = 30 + 340 * math.sqrt((i + .5) / 52)
    leaf = leaves[i % len(leaves)]
    width = rng.randint(155, 235)
    height = round(width * leaf.height / leaf.width)
    leaf = leaf.resize((width, height), Image.Resampling.LANCZOS)
    leaf = leaf.rotate(-math.degrees(angle) - 90 + rng.uniform(-35, 35), Image.Resampling.BICUBIC, expand=True)
    x = round(512 + math.cos(angle) * radius - leaf.width / 2)
    y = round(512 + math.sin(angle) * radius - leaf.height / 2)
    cluster.alpha_composite(leaf, (x, y))
# Green colour under transparent pixels reduces black fringes in mipmaps.
alpha = cluster.getchannel("A")
result = Image.new("RGB", cluster.size, (45, 80, 25))
result.paste(cluster, mask=alpha)
result.putalpha(alpha)
result = result.resize((512, 512), Image.Resampling.LANCZOS)
args.output.parent.mkdir(parents=True, exist_ok=True)
result.save(args.output, lossless=True, method=6)
print("wrote", args.output)
