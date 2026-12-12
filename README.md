# draw-curve-on-skull

Interactive curve drawing on a skull STL — a Python port of the MATLAB tool
`draw_curve_on_skull.m`.

Click points on a 3D skull surface (the first point is the burr hole), fit a
smooth curve through them, project it back onto the bone, inspect the result,
and save it as CSV, MAT and PNG files. Units are millimetres throughout.

## Prerequisites

- [uv](https://docs.astral.sh/uv/) installed.
- No Python needs to be installed manually: uv fetches the pinned Python 3.12
  (see `.python-version`) and manages the virtual environment.

## Setup

```bash
uv sync
```

This creates `.venv/`, installs the locked dependencies (`numpy`, `scipy`,
`pyvista`, `pyvistaqt`, `PyQt6`) and the dev dependency `pytest`.

## Running

```bash
# File dialog: choose the STL when the app starts
uv run draw_curve_on_skull.py

# Open a specific skull directly
uv run draw_curve_on_skull.py path/to/skull.stl

# Same app through the installed console script (stl path still optional)
uv run draw-curve-on-skull
uv run draw-curve-on-skull path/to/skull.stl
```

The example skull in this repository is
`Sagittal_ver1_2.5mm_thick_rev2.stl`:

```bash
uv run draw_curve_on_skull.py Sagittal_ver1_2.5mm_thick_rev2.stl
```

`uv run` always executes the project environment, so no manual activation is
needed.

### Where results are written (`--results-root`)

Results go to a new timestamped folder inside the results root. The default
root is computed **relative to the installed package/repository checkout**:
`curve_on_skull/app.py` is two levels below the repository root, so a normal
uv/editable checkout defaults to `<repository>/results`. In a non-editable
install (e.g. `pip install` / `uv tool install` into site-packages) the same
computation would default to `<site-packages>/results`, somewhere unrelated to
your data.

If you work with a mounted data directory (or any directory other than the
checkout), pass the root explicitly:

```bash
uv run draw_curve_on_skull.py skull.stl --results-root /mnt/data/results
```

## Controls

The scene is interactive in every mode, so you can rotate before, between and
after point placements.

| Action | How |
| --- | --- |
| Rotate | Left-drag in the scene |
| Zoom | Right-drag, or mouse wheel |
| Draw | Click **Start Drawing**, then left-click on the bone |
| Finish drawing | Right-click, or click **Finish Drawing** |
| Move a point | Click **Move Point**, left-click near the point, then left-click the new location |
| Delete a point | Click **Delete Point**, then left-click near the point |
| Undo last point | **Undo** button, or press `Z` |
| Clear all points | **Clear All** |
| Show curve | **Show Curve**, or press `Enter` |
| Save curve | **Save Curve**, or press `Ctrl+S` |
| Cancel current operation | `Esc` |
| Delete selected list item | Select a row in the POINTS list, press `Delete` |

Notes:

- The first clicked point is the burr hole: it is medical blue in the scene
  and marked `(BH)` and listed first in the sidebar.
- A click only counts when the release is within 4 logical pixels of the
  press, scaled by the display's device-pixel ratio on HiDPI screens;
  left-drag rotation never adds points.
- Clicking off the bone adds nothing and shows `Missed the skull — click on
  the surface.` in the status bar.

## Curve method

The Python code reproduces the MATLAB algorithm sample for sample:

1. Consecutive clicked points closer than 0.1 mm are dropped.
2. At least two distinct points are required, otherwise the tool reports a
   clear error instead of producing NaNs.
3. Points are parameterised by cumulative chord length and resampled to 400
   samples between 0 and the total chord length.
4. Interpolation depends on the point count:
   - 4+ points: not-a-knot cubic spline (`scipy.interpolate.CubicSpline`),
   - 3 points: shape-preserving PCHIP (`scipy.interpolate.PchipInterpolator`),
   - 2 points: linear (`numpy.interp`).
5. Each sample is projected onto the mesh: the triangle with the nearest
   centroid is found with a KD-tree, the sample is projected onto that
   triangle's plane, and clamped to the nearest triangle edge when it falls
   outside.
6. The projected curve is smoothed with a centred moving average of up to 21
   samples (the window shrinks at the ends).
7. Cumulative Euclidean arc length of the smoothed curve gives `s_mm` in
   millimetres; the reported length is the last value.

The regression test fits the supplied MATLAB reference points
(`results/curve_20261007_170830/clicked_points.csv`) on
`Sagittal_ver1_2.5mm_thick_rev2.stl` and requires the length to be within
1 mm of the MATLAB value of 150.8 mm. The Python implementation produces
150.75384937484702 mm.

## Output

**Save Curve** refits the curve, captures screenshots and writes a new
timestamped folder `results/curve_YYYYmmdd_HHMMSS/` (if that folder already
exists, `_1`, `_2`, ... are appended, so earlier results are never
overwritten). The folder contains:

| File | Content |
| --- | --- |
| `fig_curve_on_skull.png` | Scene screenshot: skull, clicked points (burr hole in medical blue) and the fitted curve |
| `fig_curve_only.png` | The curve alone at 2x scale with framing margin, the "Burr hole" and "End" labels, and a red end marker |
| `fig_drawing_window.png` | Screenshot of the whole application window |
| `curve_3d.csv` | `s_mm,X_mm,Y_mm,Z_mm` of the 400 curve samples |
| `clicked_points.csv` | `X,Y,Z` of the clicked points |
| `curve.mat` | SciPy/MATLAB loadable struct: `clicked_points`, `burr_hole`, `curve_3d`, `s_mm`, `length_mm`, `stl_file` |
| `camera.json` | Camera `position`, `focal_point` and `view_up` of the saved scene |

Text output uses `%.15g` (full double precision). The MATLAB `.fig` figure
files are **not** reproduced: they are replaced by the PNG screenshots above
plus `camera.json`, which records the camera needed to reproduce a saved view.
Loading `curve.mat` in SciPy:

```python
from scipy.io import loadmat
data = loadmat("results/curve_20261007_170830/curve.mat")
print(sorted(k for k in data if not k.startswith("__")))
print(data["length_mm"][0, 0])
```

## Running the tests

```bash
uv run pytest        # add -v for one line per test
```

Notes:

- The MATLAB regression test skips with a reason if the STL or the reference
  `clicked_points.csv` is not present.
- The PyVista rendering smoke test skips with an explicit reason on hosts
  without a display, because Qt's `offscreen` platform does not support
  `QOpenGLWidget`. All non-rendering tests still run everywhere.
- A syntax check of the package is available with
  `uv run python -m compileall -q curve_on_skull draw_curve_on_skull.py`.

## Manual GUI checklist

Run on a machine with a display and OpenGL support:

```bash
uv run draw_curve_on_skull.py Sagittal_ver1_2.5mm_thick_rev2.stl
```

1. Left-drag rotates smoothly; right-drag zooms; the wheel zooms.
2. **Start Drawing**, left-click 3–10 points; a left-drag must not add a
   point; right-click finishes.
3. The first point is medical blue and listed as `1 (BH)`; the others are
   yellow and numbered.
4. **Move Point**, **Delete Point**, **Undo**, **Clear All** and **Show
   Curve** all behave as described above.
5. **Save Curve** creates a new timestamped folder containing the seven files
   listed in [Output](#output).
6. `curve.mat` loads in SciPy with the six expected keys, and the curve length
   is close to the MATLAB reference (150.8 mm; Python: 150.75 mm).
7. The curve visually follows the bone surface and does not float through
   air.
