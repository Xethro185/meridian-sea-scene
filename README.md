# Meridian: open-sea scene in three.js

[![Meridian: a fishing boat on the open sea, with an island behind it](docs/preview.jpg)](https://github.com/Xethro185/meridian-sea-scene/releases/latest)

Run `start.bat`, or `npm install && node serve.mjs` and open http://localhost:5173.
Needs a desktop GPU with WebGL2. three.js is the only dependency.

The rendered film is attached to the [latest release](https://github.com/Xethro185/meridian-sea-scene/releases/latest). Panel > Film render > Render the full film makes it again.

## Controls
- Drag: take over the camera (orbit and zoom). `C` returns to the cinematic camera.
- `N` next shot, `H` hide the panel
- `W`/`S` throttle, `A`/`D` rudder
- Panel: weather presets, wind, swell, sun, clouds, camera

## Film render (offline, highest quality)
Panel > Film render. Each frame is built from many samples across a 180 degree shutter,
an f/5.6 lens, sub-pixel positions and the sun's disc. Frames are written to `renders/`.
`node encode.mjs <folder>` turns a sequence into an MP4 (needs ffmpeg: `winget install ffmpeg`).

## How it works
| Part | Method | File |
|---|---|---|
| Waves | JONSWAP wind sea + swell, 4 FFT cascades of 256x256 on the GPU | `src/ocean.js` |
| Whitecaps | Surface folding (Jacobian) with persistence, wind gusts, streaks | `src/ocean.js`, `src/water.js` |
| Lapping and wake | 512x512 wave-equation simulation with the hull as a moving obstacle | `src/interaction.js` |
| Ray tracing | BVH of the boat: reflections, sun shadows on water, hull seen through water | `src/raytrace.js` |
| Sky | Rayleigh, Mie and ozone scattering with ray-marched clouds | `src/sky.js` |
| Buoyancy | 18 hull points sampling the same sea that is drawn | `src/boat.js` |
| Spray | Bow splashes and wind-torn spindrift | `src/spray.js` |

## Limits
- Ray tracing covers the boat. Waves reflect the sky, not each other, and the boat
  itself is lit with three.js shadow maps and sky lighting.
- The fluid simulations are spectral waves and a height field, so water cannot
  overturn into breaking barrels or wash across the deck.

