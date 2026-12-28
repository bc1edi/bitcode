# 3D assets and logo optimization

## Single implementation

The website's felt 3D world in [`site/src/felt-3d/`](../../site/src/felt-3d/) is the single active 3D implementation in this repository (bundled to `site/public/assets/site/felt-3d.js`). Its four Sat symbol SVGs (`hash`, `merkle`, `node`, `script`) are identical to the older prototype branch.

## What lives in `brand/3d/`

- `feltro/dist/sats-3d.opt.glb` (`982 KB`): meshopt + WebP optimized GLB of the Sats row (kept under the `10 MB` budget for `brand/3d/`).
- `optimize.mjs`: helper script wrapping `@gltf-transform/cli` to optimize newly generated `.glb` files.

## What stays out of Git

The older `feat/brand-design-tokens` branch committed `422 MB` of generated 3D artifacts that are excluded here:

- `*.three.json` scene dumps
- `*.mp4` turntable/loop exports
- raw unoptimized `*.glb` files
- full-resolution raster renders in `brand/sats-3d-feltro/` and `brand/3d/feltro/*/*.png`
- `strands.mjs` (long-fiber plush generator, superseded by short tennis-ball felt)

All generated previews and social renders belong outside Git under `artifacts/`.
