# VALEMOOR

A playable open-world 3D driving sandbox for the browser, built with JavaScript and three.js. Explore seeded terrain, drive 12 cars and play with keyboard or touch controls.

[Play VALEMOOR](https://anshug36c.github.io/VALEMOOR/) · [Controls and graphics](site/README.md) · [Asset credits](site/CREDITS.html)

Eight player cars use individually credited local 3D models, with procedural cars as fallbacks; four profiles and traffic remain procedural. The world combines banked spline roads, streamed terrain, distant mountains, a lake and instanced vegetation. Optional locally bundled asphalt, leaf imagery and rock scans supplement the procedural materials. The renderer includes cascaded PCSS shadows, screen-space GTAO, planar and cube reflections, volumetric-light approximation, bloom and motion blur.

These are real-time approximations, not a claim of photorealistic parity with the supplied references. Graphics start with a conservative automatic recommendation; open **Pause → Graphics** to choose Performance, Balanced, High or Ultra, or adjust eight individual controls. Applying reloads the game and resets position while saving garage and credits. `?q=low&fx=0` remains a lighter diagnostic configuration, and `&hero=0` uses a procedural player car. Physical-GPU and mobile performance have not been verified.

## Run locally

```sh
cd site
python3 -m http.server 8080
```

Open `http://localhost:8080/` in a WebGL 2-capable browser.

## Documentation

- [Game guide, controls and test commands](site/README.md)
- [Reference interpretation and upgrade plan](site/PHOTOREALISM_PLAN.md)
- [Project progress](site/PROGRESS.md)
- [Known limitations and unverified items](site/UNVERIFIED.md)
