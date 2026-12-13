# Draw Curve on Skull — Web

Browser tool for drawing and measuring surgical trajectory curves on skull STL models. The curve you draw defines the path for a concentric push-pull robot (CPPR).

**Live demo**: https://andrecox.github.io/draw_curve_on_skull/

## What it does

Click points on the 3D skull surface (the first point is the burr hole), fit a smooth curve through them, and conform it to the bone surface. Inspect the result, then export CSV / MAT / PNG and fabrication outputs. Everything runs client-side (Vite + React + Tailwind + three.js); units are millimetres throughout. The curve math is a JS port of the original MATLAB and Python implementations, validated against the MATLAB reference (150.8 mm ± 1.0 on the regression fixture). UI controls and rendering details live in [web/README.md](web/README.md).

## Development

```bash
cd web
pnpm install
pnpm dev                          # http://127.0.0.1:8230
node --test tests/*.test.mjs   # test suite (86 tests)
pnpm exec vite build --base=/draw_curve_on_skull/
```

The default skull (`Sagittal_ver1_2.5mm_thick_rev2.stl` at the repo root) is gitignored inside `web/public/data/`; the deploy workflow stages a copy at build time.

## Deployment

A push to `web-ui` or `master` triggers `.github/workflows/deploy.yml`, which builds with the project Pages base path and publishes to GitHub Pages (`build_type=workflow`).

## Reference data

`results/curve_20261007_170830/` holds the original MATLAB run: clicked points, curve samples, and figures. Its `clicked_points.csv` on `Sagittal_ver1_2.5mm_thick_rev2.stl` is the golden fixture for curve-length validation (MATLAB reference: 150.8 mm).

## History

This repo started as a MATLAB tool (`draw_curve_on_skull.m`), then a Python port (`curve_on_skull/`, removed 2026-12-13 in favour of the web app), and the web application is now the implementation. The Python code, its tests, crosscheck scripts, and design docs remain available in the git history.
