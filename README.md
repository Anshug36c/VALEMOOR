# VALEMOOR

An original open-world 3D driving sandbox for the browser, built with JavaScript and three.js. Explore procedural terrain, drive a range of cars, and play with keyboard or touch controls.

[Play VALEMOOR](https://anshug36c.github.io/VALEMOOR/) · [Graphics settings and controls](site/README.md)

The world uses seeded Perlin terrain, spline roads, lofted vehicles, a racing-line autopilot, wheel suspension, a procedural lake, instanced vegetation and terrain streaming. The quality-first renderer includes a procedural HDR sky, cascaded shadows, real-time road and car reflections, clearcoat flakes, parallax-mapped asphalt, volumetric smoke and per-object motion blur. Optional CC0 scanned rocks are bundled locally; see [asset credits](site/assets/photoscans/README.md). These effects use real-time approximations and can be demanding. For a lighter configuration, open the game with `?q=low&fx=0`.

## Run locally

```sh
cd site
python3 -m http.server 8080
```

Open `http://localhost:8080/` in a WebGL 2-capable browser.

## Documentation

- [Game guide and controls](site/README.md)
- [Project progress](site/PROGRESS.md)
- [Known limitations and unverified items](site/UNVERIFIED.md)
