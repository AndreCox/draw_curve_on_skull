# Draw Curve on Skull — Python Port Design

## Intent

Replace the interactive MATLAB tool `draw_curve_on_skull.m` with a Python
application that does the same job: load a skull STL, let the user mark a
burr hole and a series of surface points, fit a smooth curve through them,
project it onto the bone, and save the curve and figures.

The MATLAB code remains the behavioural reference. The Python version should
be easier to read and maintain, and should feel smoother to use.

## Goals

- Smooth, hardware-accelerated 3D rotation, panning, and zooming.
- Click directly on the skull surface to add points.
- Same curve mathematics as the MATLAB tool:
  - 400 samples over chord length.
  - Cubic spline for 4+ points, PCHIP for 3, linear interpolation for 2.
  - Projection onto the nearest mesh triangle, clamped to the triangle.
  - 21-sample moving-average smoothing.
  - Arc length in millimetres.
- Same workflow: start drawing, move/delete points, undo, clear, show curve,
  save curve.
- Same result formats where practical: CSV, MAT, PNG.
- Readable modules with a pure, testable geometry core.

## Non-goals

- Reproducing MATLAB `.fig` files. PNG screenshots and a saved camera position
  replace them.
- Robot or trajectory planning.
- Support for non-STL mesh formats.
- Automatic skull segmentation.

## Constraints and Decisions

- Python 3.12, managed with `uv`.
- GUI: PyVista rendering embedded in PyQt6 via PyVistaQt.
- Dependencies declared in `pyproject.toml`, locked with `uv.lock`; every
  command is run through `uv run`.
- Click-versus-drag detection: left-click adds a point, left-drag rotates,
  right-drag zooms. A drag must never add a point.
- The first point is the burr hole and is shown in magenta.
- Units are millimetres, matching the MATLAB tool and the supplied STL.
- Output directory: `results/curve_YYYYmmdd_HHMMSS/`.
  - `fig_curve_on_skull.png`
  - `fig_curve_only.png`
  - `fig_drawing_window.png` (full Qt window)
  - `curve_3d.csv`
  - `clicked_points.csv`
  - `curve.mat` with keys `clicked_points`, `burr_hole`, `curve_3d`,
    `s_mm`, `length_mm`, `stl_file`
  - `camera.json`
- If the timestamped result directory already exists, append `_1`, `_2`, ...
  rather than overwriting.

## Application Behaviour

1. Start with `uv run draw_curve_on_skull.py [skull.stl]`. Without a path,
   open a file dialog.
2. The skull is displayed with a light bone colour, axes, and a grid.
3. **Start Drawing** switches to drawing mode. Left-click adds a surface
   point; right-click finishes. `Z` undoes the last point.
4. **Move Point** selects the nearest existing point to a clicked surface
   location, then asks for the new location.
5. **Delete Point** removes the nearest existing point.
6. **Undo** and **Clear All** edit the point set.
7. **Show Curve** fits and displays the curve and reports its length.
8. **Save Curve** refits, writes all outputs, and reports the output folder.
9. The sidebar lists every point with its coordinates and highlights the
   burr hole.

Keyboard shortcuts: `Z` undo, `Delete` delete nearest, `Enter` show curve,
`Ctrl+S` save, `Esc` cancel the current operation.

## Curve Mathematics

Given clicked points `P`:

1. Drop consecutive duplicates closer than 0.1 mm.
2. Require at least two unique points; otherwise raise a clear error.
3. Parameterise by cumulative chord length.
4. Sample 400 positions from 0 to the total chord length.
5. Interpolate:
   - 4+ points: not-a-knot cubic spline (`scipy.interpolate.CubicSpline`).
   - 3 points: shape-preserving cubic (`PchipInterpolator`).
   - 2 points: linear (`numpy.interp`).
6. Project each sample onto the mesh:
   - Find the triangle with the nearest centroid using a KD-tree.
   - Project onto the triangle plane.
   - If the projection is outside the triangle, clamp to the nearest edge.
7. Smooth with a centred moving average of up to 21 samples, shrinking the
   window at the ends.
8. Compute cumulative arc length of the smoothed curve.

## Verification

- Unit tests for curve fitting, duplicate handling, edge clamping, nearest
  point selection, click detection, and export formats.
- Regression test against the supplied MATLAB result: fitting
  `results/curve_20261007_170830/clicked_points.csv` on
  `Sagittal_ver1_2.5mm_thick_rev2.stl` must produce a curve within 1 mm of the
  MATLAB length of 150.8 mm.
- Manual GUI checklist: rotate, zoom, add/remove/move/undo points, show curve,
  save, inspect outputs.

## What Is Left to the Builder

Names and internal structure are free as long as the workflow, formulas,
formats, and constraints above are preserved and the code stays modular.
