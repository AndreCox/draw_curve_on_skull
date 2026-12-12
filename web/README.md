# Draw Curve on Skull — Web UI

Browser interface for drawing and measuring curves on skull STL slices.
Vite + React + Tailwind app; the curve math is a byte-faithful JS port of
the Python core (`curve_on_skull/`), validated against the MATLAB
reference (150.8 mm ± 1.0) and the Python implementation (0.000000 mm on
the regression fixture).

## Setup

Requires Node ≥ 20.19 and pnpm.

```sh
# 1. Provide the default skull (gitignored — copy from the repo root):
mkdir -p web/public/data
cp Sagittal_ver1_2.5mm_thick_rev2.stl web/public/data/skull.stl

# 2. Install and run the dev server (http://127.0.0.1:8230):
cd web
pnpm install
pnpm dev
```

`pnpm build` produces a static bundle in `web/dist/` (try it with
`pnpm preview`, or serve it with any static server). Any other STL can be
loaded at runtime with **Load STL…** or by dragging it onto the viewport.

## Usage

- **Draw** — click the skull to add points (first point = burr hole,
  medical blue). Right-click finishes; the curve is fitted immediately.
- **Move / Delete** — click near a point to reposition or remove it.
- Shortcuts: **Z** undo · **Enter** show/hide curve · **Delete** remove
  nearest point · **Esc** back to idle · **Ctrl/Cmd+S** save.
- **Save** downloads one ZIP: `curve_3d.csv`, `clicked_points.csv`,
  `curve.mat` (MATLAB v5, same keys/shapes as the Python tool),
  `camera.json`, and two titled PNG captures.

### Shrink-wrap drawing

The skull slices are thin shells with small holes. A click whose ray
passes through a hole would normally land on the inner or far wall;
instead the point is shrink-wrapped back onto the nearest surface of the
skull (centroid kd-tree projection), so drawing stays on the near side.
Snapped points are reported in the status bar and the hover ghost turns
amber before you click.

## Architecture

- `src/` — framework-free core, unit-tested with node:test:
  - `geometry.js`, `spline.js`, `kdtree.js` — curve math with semantics
    identical to `curve_on_skull/geometry.py` (0.1 mm dedup, chord-length
    parameterisation, 400 samples, not-a-knot cubic / PCHIP / linear,
    mesh projection, moving-average smoothing).
  - `session.js` — editing state machine (modes, undo stack, refit).
  - `matwrite.js`, `export.js` — MATLAB v5 writer + result ZIP.
  - `pickfilter.js` — shrink-wrap hit classification (pure function).
  - `viewer.js`, `interact.js` — imperative three.js scene + picking.
- `src/react/` — React shell: `App.jsx` (state, STL loading, saving,
  shortcuts), `components/` (Toolbar, Viewport, Sidebar, StatusBar),
  `saveflow.js`, `hooks.js`.
- `tests/` — node:test unit tests + crosscheck bridges (`crosscheck*.mjs`)
  driven by `scripts/crosscheck_*.py` from the repo root.

## Tests

```sh
cd web
node --test tests/spline.test.mjs tests/kdtree.test.mjs \
  tests/geometry.test.mjs tests/session.test.mjs tests/pickfilter.test.mjs

# From the repo root (needs uv + the regression fixture):
uv run python scripts/crosscheck_geometry.py
uv run python scripts/crosscheck_random.py
uv run python scripts/crosscheck_export.py
```