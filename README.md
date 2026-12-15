# Race Replay 3D

The 2026 Abu Dhabi Grand Prix, all 58 laps and 22 cars, rebuilt in 3D from the real timing and position data.

**Play it: https://4d1t-codezz.github.io/race-replay-3d-web/** (a computer with a real graphics card helps; about 85 MB to load)

![Turn 5 at night](docs/turn5-night.jpg)

Pick a grandstand seat, ride on board, follow a car or let the TV director cut between cameras. Jump to lap 57 to see Verstappen go past Piastri into turn 9.

| | |
|---|---|
| ![First lap at sunset](docs/grid.jpg) | ![Turn 9](docs/turn9.jpg) |
| ![On board](docs/onboard.jpg) | ![From the stand](docs/seat.jpg) |

## How it is made
- **Cars**: position, speed and gear come from [OpenF1](https://openf1.org), resampled to 4 times a second (`scripts/build-race.mjs`, `scripts/refine-motion.mjs`). Sideways positions are reconstructed, because the feed puts every car on one line.
- **Track**: the edges of the road, the kerbs and the turquoise paint are measured from a satellite photo (`scripts/align-track.py`).
- **Picture**: [three.js](https://threejs.org) with custom shaders for asphalt, paint, turf, water and sky; the light follows the real clock from sunset to floodlights.
- **Sound**: engines, pass-bys and crowd are generated in the browser (`src/audio.js`). The broadcast and team radio clips of the private desktop version are not included.

## Run it yourself
```bash
npm ci
npm run dev
npm test
```

## Credits
- 2026 car models by [Tyler_Dave](https://sketchfab.com/Tyler_Dave) on Sketchfab, CC BY 4.0 (Alpine and Racing Bulls are repainted stand-ins).
- Spectators: RenderPeople scans (Eric, Carla, Claudia, Nathan, Sophia, Manuel), CC BY 4.0 via Sketchfab.
- Satellite imagery: Esri World Imagery (Esri, Maxar, Earthstar Geographics). Buildings and grandstand footprints: © OpenStreetMap contributors (ODbL).
- Textures and HDR sky: [Poly Haven](https://polyhaven.com), CC0.
- Timing, position and telemetry: [OpenF1](https://openf1.org) / F1 live timing.

Unofficial fan project, not associated with Formula 1. Team, sponsor and driver names belong to their owners.
