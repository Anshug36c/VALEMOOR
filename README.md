# VALEMOOR

An original open-world 3D driving sandbox for the browser, built with JavaScript and three.js. Explore procedural terrain, drive a range of cars, and play with keyboard or touch controls.

[Play VALEMOOR](https://anshug36c.github.io/VALEMOOR/) · [Graphics settings and controls](site/README.md)

The world uses seeded Perlin terrain, spline roads, terrain-following wheel suspension, splat-mapped surfaces, a procedural lake, Poisson-spaced vegetation, wind, volumetric clouds, atmospheric scattering and terrain chunk streaming. The quality-first renderer also includes HDR sky lighting, soft shadows, road reflections, particles and screen-space effects. For a lighter configuration, open the game with `?q=low&fx=0`.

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
