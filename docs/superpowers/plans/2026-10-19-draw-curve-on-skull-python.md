# Draw Curve on Skull (Python) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the MATLAB interactive skull-curve tool to a modular Python application with smooth PyVista 3D interaction, a PyQt6 control panel, and uv-managed dependencies.

**Architecture:** A pure NumPy/SciPy geometry core handles fitting, projection, smoothing, and arc length. A session model owns points and interaction state. A PyVista view handles scene rendering and screenshots; a PyQt6 window handles buttons, picking, shortcuts, and save orchestration. Export code writes MATLAB-compatible data files.

**Tech Stack:** Python 3.12 (uv), NumPy, SciPy, PyVista 0.49, PyVistaQt 0.13, PyQt6, pytest.

**Spec:** `docs/superpowers/specs/2026-10-19-draw-curve-on-skull-python-design.md`

## Global Constraints

- All dependency and run commands use `uv`; no `pip install` into the system interpreter.
- Python version is pinned to 3.12 in `.python-version`; `requires-python = ">=3.12"`.
- Units are millimetres; output precision is `%.15g`.
- Curve fitting must match the MATLAB algorithm: 400 samples, not-a-knot cubic spline for 4+ points, PCHIP for 3, linear for 2, nearest-centroid triangle projection with edge clamping, 21-sample centred moving average, cumulative arc length.
- The first clicked point is the burr hole.
- GUI interaction must allow left-drag rotation, right-drag zoom, and left-click point placement without adding points after a drag.
- Do not modify or delete `draw_curve_on_skull.m` or the existing `results/` directory.
- This workspace is not a git repository. Do not initialise one; use each task's test/verification command in place of a commit step.
- Every GUI command is run as `uv run ...`; tests run with `uv run pytest`.

## Review Focus

- **Click versus drag:** rotating the skull and releasing over a new location must not add a point. Tested in Task 3.
- **Clicks off the skull or through a hole:** no point is added and a status message is shown. Covered by the picking guard in Task 6 and its manual check.
- **Duplicate or near-duplicate clicked points:** points within 0.1 mm are dropped; fewer than two unique points raises a clear error instead of producing NaNs. Tested in Task 2.
- **Large STL responsiveness:** 400 projections must use a KD-tree, not a full 400 × face-count distance matrix. Tested indirectly by the MATLAB regression test in Task 2.
- **Existing or unwritable result directory:** a new timestamped directory is chosen instead of overwriting; save failures surface in a dialog. Tested in Task 4 and manually checked in Task 7.

---

### Task 1: Bootstrap the uv project

**Files:**
- Create: `pyproject.toml`
- Create: `.python-version`
- Create: `.gitignore`
- Create: `curve_on_skull/__init__.py`
- Create: `README.md` (skeleton)
- Create: `tests/__init__.py`

**Interfaces:**
- Produces: importable package `curve_on_skull`.
- Produces: `uv run pytest` and `uv run python` working in the project environment.

- [ ] **Step 1: Pin Python and create the project metadata**

Run `uv python pin 3.12`. Write `pyproject.toml`:

```toml
[project]
name = "draw-curve-on-skull"
version = "0.1.0"
description = "Interactive curve drawing on a skull STL"
requires-python = ">=3.12"
dependencies = [
    "numpy>=2.0",
    "scipy>=1.13",
    "pyvista>=0.49",
    "pyvistaqt>=0.13",
    "PyQt6>=6.7",
]

[project.scripts]
draw-curve-on-skull = "curve_on_skull.app:main"

[dependency-groups]
dev = ["pytest>=8.3"]

[tool.pytest.ini_options]
testpaths = ["tests"]
```

Write `.gitignore` with `.venv/`, `__pycache__/`, `*.pyc`, `.pytest_cache/`, and `results/curve_*/`.

- [ ] **Step 2: Resolve and lock dependencies**

Run: `uv sync`
Expected: `uv.lock` is created, `.venv` is created, and packages resolve without errors.

- [ ] **Step 3: Verify imports and versions**

Run:

```bash
uv run python -c "import numpy, scipy, pyvista, pyvistaqt, PyQt6; print(numpy.__version__, scipy.__version__, pyvista.__version__)"
```

Expected: prints version numbers, no traceback.

- [ ] **Step 4: Verify the test runner**

Create `tests/test_bootstrap.py`:

```python
def test_package_imports():
    import curve_on_skull
    assert curve_on_skull is not None
```

Run: `uv run pytest tests/test_bootstrap.py -v`
Expected: PASS.

---

### Task 2: Geometry core

**Files:**
- Create: `curve_on_skull/geometry.py`
- Create: `tests/test_geometry.py`
- Create: `tests/test_regression_matlab.py`

**Interfaces:**
- Produces: `SkullMesh(vertices: np.ndarray, faces: np.ndarray)` dataclass with `centroids` property and `SkullMesh.from_stl(path: str | Path) -> SkullMesh`.
- Produces: `CurveFit(points: np.ndarray, s_mm: np.ndarray)` dataclass with `length_mm` property.
- Produces: `fit_curve(clicked_points: np.ndarray, mesh: SkullMesh, *, n_samples: int = 400, smooth_window: int = 21) -> CurveFit`.
- Produces: `project_point_to_mesh(point: np.ndarray, mesh: SkullMesh, tree: cKDTree | None = None) -> np.ndarray`.
- Produces: `arclength(points: np.ndarray) -> np.ndarray`.

- [ ] **Step 1: Write failing geometry tests**

Create `tests/test_geometry.py` with a two-triangle plane mesh helper and these tests:

```python
import numpy as np
import pytest

from curve_on_skull.geometry import SkullMesh, fit_curve, project_point_to_mesh


def plane_mesh():
    vertices = np.array([
        [0.0, 0.0, 0.0],
        [10.0, 0.0, 0.0],
        [10.0, 10.0, 0.0],
        [0.0, 10.0, 0.0],
    ])
    faces = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.int64)
    return SkullMesh(vertices, faces)


def test_fit_curve_through_plane_points():
    mesh = plane_mesh()
    clicked = np.array([[1.0, 5.0, 0.0], [4.0, 5.0, 0.0], [7.0, 5.0, 0.0], [9.0, 5.0, 0.0]])
    fit = fit_curve(clicked, mesh)
    assert fit.points.shape == (400, 3)
    assert fit.s_mm.shape == (400,)
    assert np.all(np.diff(fit.s_mm) > 0)
    assert np.allclose(fit.points[:, 2], 0.0, atol=1e-9)
    assert np.allclose(fit.points[0], clicked[0], atol=1e-6)
    assert np.allclose(fit.points[-1], clicked[-1], atol=1e-6)
    assert fit.length_mm == pytest.approx(8.0, abs=0.05)


def test_duplicate_points_are_removed():
    mesh = plane_mesh()
    clicked = np.array([[1.0, 5.0, 0.0], [1.0, 5.0, 0.0], [9.0, 5.0, 0.0]])
    fit = fit_curve(clicked, mesh)
    assert fit.length_mm == pytest.approx(8.0, abs=0.05)


def test_too_few_unique_points_raises():
    mesh = plane_mesh()
    clicked = np.array([[1.0, 5.0, 0.0], [1.0, 5.0, 0.0]])
    with pytest.raises(ValueError, match="at least 2"):
        fit_curve(clicked, mesh)


def test_project_point_clamps_outside_triangle():
    mesh = plane_mesh()
    projected = project_point_to_mesh(np.array([12.0, -3.0, 4.0]), mesh)
    assert projected[2] == pytest.approx(0.0)
    assert 0.0 <= projected[0] <= 10.0
    assert 0.0 <= projected[1] <= 10.0
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_geometry.py -v`
Expected: FAIL with `ModuleNotFoundError: curve_on_skull.geometry`.

- [ ] **Step 3: Implement `geometry.py`**

Implement the interfaces above. Use `scipy.interpolate.CubicSpline` (`bc_type="not-a-knot"`), `PchipInterpolator`, `numpy.interp`, `scipy.spatial.cKDTree`, and `numpy.cross`. `SkullMesh.from_stl` imports PyVista lazily, reads the file, and uses `mesh.regular_faces`; reject non-triangular meshes. Build the KD-tree once per `fit_curve` call and pass it to each projection. Use `tree.query(point)[1]` for the nearest centroid. `CurveFit.length_mm` returns `float(self.s_mm[-1])`.

- [ ] **Step 4: Run geometry tests to verify they pass**

Run: `uv run pytest tests/test_geometry.py -v`
Expected: all PASS.

- [ ] **Step 5: Add the MATLAB regression test**

Create `tests/test_regression_matlab.py`:

```python
from pathlib import Path

import numpy as np

from curve_on_skull.geometry import SkullMesh, fit_curve

ROOT = Path(__file__).resolve().parents[1]
STL = ROOT / "Sagittal_ver1_2.5mm_thick_rev2.stl"
POINTS = ROOT / "results/curve_20261007_170830/clicked_points.csv"


def test_matches_matlab_reference_length():
    if not STL.exists() or not POINTS.exists():
        import pytest
        pytest.skip("reference data not available")
    mesh = SkullMesh.from_stl(STL)
    clicked = np.loadtxt(POINTS, delimiter=",")
    fit = fit_curve(clicked, mesh)
    assert fit.points.shape == (400, 3)
    assert fit.length_mm == pytest.approx(150.8, abs=1.0)
```

Add `import pytest` at the top rather than inside the function.

Run: `uv run pytest tests/test_regression_matlab.py -v`
Expected: PASS with length in `[149.8, 151.8]`. If it fails by more than 1 mm, compare against the MATLAB algorithm before loosening the tolerance.

---

### Task 3: Session model and click helpers

**Files:**
- Create: `curve_on_skull/model.py`
- Create: `tests/test_model.py`

**Interfaces:**
- Produces: `Mode` enum with values `IDLE`, `DRAW`, `MOVE`, `DELETE`.
- Produces: `nearest_point_index(points: Sequence[np.ndarray], target: np.ndarray) -> int | None`.
- Produces: `is_click(press_xy: tuple[float, float], release_xy: tuple[float, float], *, max_distance_px: float = 4.0) -> bool`.
- Produces: `CurveSession(mesh: SkullMesh, *, n_samples: int = 400)` with attributes `points: list[np.ndarray]`, `fit: CurveFit | None`, `mode: Mode`, `pending_index: int | None`; methods `add_point`, `undo`, `clear`, `start_drawing`, `stop_drawing`, `begin_move`, `complete_move`, `remove_nearest`, `show_curve`, `cancel`.
- Consumes: `SkullMesh`, `CurveFit`, `fit_curve` from Task 2.

- [ ] **Step 1: Write failing model tests**

Create `tests/test_model.py` with tests that verify:

```python
def test_is_click_distinguishes_drag():
    assert is_click((100, 100), (102, 101))
    assert not is_click((100, 100), (140, 100))


def test_nearest_point_index_returns_none_for_empty():
    assert nearest_point_index([], np.zeros(3)) is None


def test_session_add_undo_clear_and_invalidate_fit():
    session = make_session()
    assert session.fit is None
    assert session.add_point(np.array([1.0, 5.0, 0.0])) == 0
    assert session.add_point(np.array([9.0, 5.0, 0.0])) == 1
    fit = session.show_curve()
    assert fit.length_mm == pytest.approx(8.0, abs=0.05)
    assert session.undo() is True
    assert session.fit is None
    assert session.undo() is True
    assert session.undo() is False
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.clear()
    assert session.points == []
    assert session.fit is None


def test_move_uses_pending_index_then_replaces_point():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    index = session.begin_move(np.array([1.5, 5.0, 0.0]))
    assert index == 0
    assert session.complete_move(np.array([2.0, 5.0, 0.0])) == 0
    assert np.allclose(session.points[0], [2.0, 5.0, 0.0])
    assert session.pending_index is None
    assert session.mode == Mode.IDLE


def test_remove_nearest_and_cancel():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    assert session.remove_nearest(np.array([8.5, 5.0, 0.0])) == 1
    assert len(session.points) == 1
    session.start_drawing()
    session.cancel()
    assert session.mode == Mode.IDLE
```

Use a module-level helper `make_session()` that builds the same plane mesh used in Task 2.

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_model.py -v`
Expected: FAIL with `ModuleNotFoundError: curve_on_skull.model`.

- [ ] **Step 3: Implement `model.py`**

Keep state transitions explicit: any point change sets `self.fit = None`; `show_curve()` raises `ValueError("Need at least 2 distinct points.")` when fitting fails; `begin_move()` returns `None` and leaves mode `IDLE` when there are no points; `complete_move()` without a pending index returns `None`; `remove_nearest()` returns the removed index or `None`.

- [ ] **Step 4: Run model tests to verify they pass**

Run: `uv run pytest tests/test_model.py -v`
Expected: all PASS.

---

### Task 4: Result export

**Files:**
- Create: `curve_on_skull/export.py`
- Create: `tests/test_export.py`

**Interfaces:**
- Produces: `create_result_dir(root: str | Path, *, now: datetime | None = None) -> Path`.
- Produces: `save_curve_data(outdir: Path, clicked_points: np.ndarray, fit: CurveFit, stl_path: str | Path) -> dict[str, Path]`.
- Produces: `save_camera(outdir: Path, camera_position: Sequence[Sequence[float]]) -> Path`.
- Consumes: `CurveFit` from Task 2.

- [ ] **Step 1: Write failing export tests**

Create `tests/test_export.py`:

```python
from datetime import datetime
from pathlib import Path

import numpy as np
from scipy.io import loadmat

from curve_on_skull.export import create_result_dir, save_camera, save_curve_data
from curve_on_skull.geometry import CurveFit


def make_fit():
    points = np.linspace([0.0, 0.0, 0.0], [10.0, 0.0, 0.0], 400)
    s_mm = np.linspace(0.0, 10.0, 400)
    return CurveFit(points=points, s_mm=s_mm)


def test_create_result_dir_uses_timestamp_and_avoids_collision(tmp_path):
    now = datetime(2026, 10, 19, 12, 30, 45)
    first = create_result_dir(tmp_path, now=now)
    second = create_result_dir(tmp_path, now=now)
    assert first.name == "curve_20261019_123045"
    assert second.name == "curve_20261019_123045_1"


def test_save_curve_data_writes_expected_files_and_mat_keys(tmp_path):
    fit = make_fit()
    clicked = np.array([[0.0, 0.0, 0.0], [10.0, 0.0, 0.0]])
    paths = save_curve_data(tmp_path, clicked, fit, "skull.stl")
    assert paths["curve_csv"].read_text().splitlines()[0] == "s_mm,X_mm,Y_mm,Z_mm"
    assert np.loadtxt(paths["clicked_csv"], delimiter=",").shape == (2, 3)
    data = loadmat(paths["mat"])
    for key in ("clicked_points", "burr_hole", "curve_3d", "s_mm", "length_mm", "stl_file"):
        assert key in data
    assert data["curve_3d"].shape == (400, 3)
    assert data["s_mm"].shape == (400, 1)
    assert data["length_mm"].shape == (1, 1)
    assert data["length_mm"][0, 0] == 10.0


def test_save_camera_writes_json(tmp_path):
    path = save_camera(tmp_path, [[1, 2, 3], [4, 5, 6], [0, 0, 1]])
    assert path.name == "camera.json"
    assert "focal_point" in path.read_text()
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `uv run pytest tests/test_export.py -v`
Expected: FAIL with `ModuleNotFoundError: curve_on_skull.export`.

- [ ] **Step 3: Implement `export.py`**

Use `np.savetxt` with `delimiter=","` and `fmt="%.15g"`; write the `curve_3d.csv` header exactly as above; write `clicked_points.csv` without a header. Use `scipy.io.savemat` and reshape `s_mm` to `(-1, 1)`, `length_mm` to `(1, 1)`, and `stl_file` to `np.array([str(stl_path)])`. `save_camera` writes `{"position": ..., "focal_point": ..., "view_up": ...}` with `json.dump(..., indent=2)`. `create_result_dir` creates parents and handles collisions with `_1`, `_2`, etc.

- [ ] **Step 4: Run export tests to verify they pass**

Run: `uv run pytest tests/test_export.py -v`
Expected: all PASS.

---

### Task 5: PyVista scene view

**Files:**
- Create: `curve_on_skull/view.py`

**Interfaces:**
- Produces: `SkullView(parent: QWidget)` with attributes `plotter: QtInteractor` and `skull_actor`; methods:
  - `set_mesh(mesh: SkullMesh) -> None`
  - `set_points(points: Sequence[np.ndarray]) -> None`
  - `set_curve(fit: CurveFit | None, points: Sequence[np.ndarray]) -> None`
  - `set_title(text: str) -> None`
  - `set_mesh_visible(visible: bool) -> None`
  - `reset_view() -> None`
  - `camera_position() -> list[list[float]]`
  - `save_screenshot(path: str | Path) -> None`
  - `save_curve_only(path: str | Path) -> None`
- Consumes: `SkullMesh`, `CurveFit` from Task 2.

- [ ] **Step 1: Implement the scene wrapper**

Use `QtInteractor(parent=parent, multi_samples=8)`, a white background, `enable_lightkit()`, `show_grid(color="#d0d0d0")`, and `add_axes()`. Build `pyvista.PolyData` from the mesh arrays. Add the skull with:

```python
self.skull_actor = self.plotter.add_mesh(
    polydata,
    color="#EBD9BF",
    smooth_shading=True,
    specular=0.15,
    specular_power=15,
    ambient=0.25,
    opacity=0.96,
    name="skull",
)
```

Use actor names for replacement: `clicked_points`, `burr_hole`, `burr_label`, `curve`, `curve_end`, `curve_end_label`. Set `pickable=False` on every actor except the skull. Points use yellow spheres (`render_points_as_spheres=True`, `point_size=13`); the burr hole uses magenta and a larger size. `set_title` calls `plotter.add_title(...)` with `reset_camera=False`.

`save_curve_only` must save the current camera, hide the skull, add a red end marker and "End" label, call `plotter.reset_camera()`, save the screenshot, then remove the end actors and restore the camera and skull visibility. Use `scale=2` in `screenshot()`.

- [ ] **Step 2: Add an offscreen smoke test**

Create `tests/test_view_smoke.py`:

```python
import os

import numpy as np
import pytest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("PYVISTA_OFF_SCREEN", "true")


def test_view_can_be_constructed():
    pytest.importorskip("PyQt6")
    from PyQt6.QtWidgets import QApplication
    from curve_on_skull.geometry import SkullMesh
    from curve_on_skull.view import SkullView

    app = QApplication.instance() or QApplication([])
    mesh = SkullMesh(
        vertices=np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]),
        faces=np.array([[0, 1, 2]], dtype=np.int64),
    )
    view = SkullView(None)
    view.set_mesh(mesh)
    view.set_points([np.array([0.2, 0.2, 0.0])])
    assert view.skull_actor is not None
    view.plotter.close()
```

Run: `QT_QPA_PLATFORM=offscreen PYVISTA_OFF_SCREEN=true uv run pytest tests/test_view_smoke.py -v`
Expected: PASS. If VTK cannot create an OpenGL context in this environment, mark the test skipped with a clear reason and record that the GUI needs manual verification; do not claim it passed.

---

### Task 6: PyQt6 application window and entry point

**Files:**
- Create: `curve_on_skull/app.py`
- Create: `draw_curve_on_skull.py`
- Create: `tests/test_app_helpers.py`

**Interfaces:**
- Produces: `MainWindow(mesh: SkullMesh, stl_path: Path, results_root: Path, parent=None)`.
- Produces: `main(argv: list[str] | None = None) -> int`.
- Produces: `parse_args(argv: list[str]) -> argparse.Namespace`.
- Consumes: `CurveSession` (Task 3), `SkullView` (Task 5), export functions (Task 4).

- [ ] **Step 1: Implement `MainWindow`**

Window title "Draw curve on skull", size 1350×850. Layout: `QHBoxLayout` with `SkullView` (stretch 4) and a fixed-width 300 px sidebar.

Sidebar, top to bottom:
- Instruction label: "Left-drag: rotate · Right-drag: zoom · Wheel: zoom".
- "First point = burr hole" label in dark magenta.
- "Start Drawing" button (text switches to "Finish Drawing" while drawing).
- Row: "Move Point" and "Delete Point".
- Row: "Undo" and "Clear All".
- "Show Curve" button.
- "Save Curve" button (green).
- "POINTS" label and a `QListWidget` showing `1 (BH): [ x y z ]` or `2: [ x y z ]`.
- Status label at the bottom with a pale background.

Connect buttons to session methods and update the view. Disable Undo/Clear when there are no points, and Show Curve/Save when fewer than two points. `Esc` cancels pending moves/drawing; `Z` undoes; `Enter` shows the curve; `Ctrl+S` saves; `Delete` removes the selected list row.

Picking:
- Use a dedicated `vtkCellPicker` restricted to `view.skull_actor`; return `None` when no actor was hit.
- Observe left/right button press and release through `view.plotter.iren.add_observer`.
- On release, call `is_click(press_xy, release_xy)`; ignore drags.
- In drawing mode, a left click adds a picked point or shows "Missed the skull — click on the surface." A right click finishes drawing.
- In move mode, the first left click calls `session.begin_move(picked)`; the second calls `session.complete_move(picked)`.
- In delete mode, a left click calls `session.remove_nearest(picked)`.
- In idle mode, clicks only rotate.

`save_curve` must:
1. Call `session.show_curve()` and catch `ValueError` into a status message.
2. Create the result directory.
3. Save `fig_curve_on_skull.png`, `fig_curve_only.png`, and `self.grab().save(...)` as `fig_drawing_window.png`.
4. Call `save_curve_data(...)` and `save_camera(...)`.
5. Show the output path in the status label and a `QMessageBox.information`.
Catch `OSError` and show `QMessageBox.critical` without crashing.

- [ ] **Step 2: Implement the entry point**

`parse_args` accepts an optional positional `stl` and `--results-root` defaulting to the directory containing `draw_curve_on_skull.py` plus `results`. `main` creates/uses a `QApplication`, opens `QFileDialog.getOpenFileName` when no STL was supplied, loads the mesh, constructs `MainWindow`, shows it, and returns `app.exec()`.

Write `draw_curve_on_skull.py`:

```python
from curve_on_skull.app import main

if __name__ == "__main__":
    raise SystemExit(main())
```

- [ ] **Step 3: Add helper tests**

Create `tests/test_app_helpers.py`:

```python
from pathlib import Path

from curve_on_skull.app import parse_args


def test_parse_args_accepts_stl_and_results_root(tmp_path):
    args = parse_args(["skull.stl", "--results-root", str(tmp_path)])
    assert args.stl == "skull.stl"
    assert args.results_root == str(tmp_path)


def test_parse_args_defaults_results_root():
    args = parse_args([])
    assert args.stl is None
    assert Path(args.results_root).name == "results"
```

Run: `uv run pytest tests/test_app_helpers.py -v`
Expected: PASS.

- [ ] **Step 4: Run the full suite**

Run: `uv run pytest -v`
Expected: all non-skipped tests PASS. The view smoke test is skipped only if this environment cannot create an OpenGL context; record the reason.

---

### Task 7: Documentation and end-to-end verification

**Files:**
- Modify: `README.md`
- Create: `tests/test_cli.py`

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: Write the README**

Include:
- What the tool does.
- Prerequisites: `uv` installed; Python 3.12 is fetched by uv.
- `uv sync`.
- Run: `uv run draw_curve_on_skull.py` or `uv run draw_curve_on_skull.py path/to/skull.stl`.
- Controls: rotate, zoom, draw, finish, move, delete, undo, shortcuts.
- Curve method summary.
- Output folder contents and the note that MATLAB `.fig` files are replaced by PNGs.
- Running tests: `uv run pytest`.
- Manual GUI checklist.

- [ ] **Step 2: Add a CLI smoke test**

Create `tests/test_cli.py`:

```python
import subprocess
import sys


def test_cli_help_runs():
    result = subprocess.run(
        [sys.executable, "draw_curve_on_skull.py", "--help"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0
    assert "skull" in result.stdout.lower()
```

Run: `uv run pytest tests/test_cli.py -v`
Expected: PASS.

- [ ] **Step 3: Run all automated checks**

Run: `uv run pytest -v`
Expected: all pass (skips only for unavailable GUI/regression inputs, with reasons).

Run: `uv run python -m compileall -q curve_on_skull draw_curve_on_skull.py`
Expected: exit code 0.

- [ ] **Step 4: Attempt a headless GUI smoke test**

Run:

```bash
QT_QPA_PLATFORM=offscreen PYVISTA_OFF_SCREEN=true uv run python - <<'PY'
from pathlib import Path
from PyQt6.QtWidgets import QApplication
from curve_on_skull.app import MainWindow
from curve_on_skull.geometry import SkullMesh

app = QApplication([])
mesh = SkullMesh.from_stl(Path("Sagittal_ver1_2.5mm_thick_rev2.stl"))
window = MainWindow(mesh, Path("Sagittal_ver1_2.5mm_thick_rev2.stl"), Path("/tmp/opencode/results"))
window.show()
app.processEvents()
print("window created", window.windowTitle())
window.close()
PY
```

Expected: prints `window created Draw curve on skull`. If OpenGL/display support is missing, report the exact error and rely on the manual checklist; do not claim the GUI passed.

- [ ] **Step 5: Manual acceptance check**

Run `uv run draw_curve_on_skull.py Sagittal_ver1_2.5mm_thick_rev2.stl` and verify:
1. Left-drag rotates smoothly; right-drag zooms; wheel zooms.
2. Start Drawing; left-click 3–10 points; a drag does not add a point; right-click finishes.
3. First point is magenta and listed as BH.
4. Move, Delete, Undo, Clear, Show Curve work.
5. Save creates a timestamped folder with all expected files.
6. `curve.mat` loads in SciPy with the six expected keys and a curve length close to the reference.
7. The curve visually follows the bone and does not float through air.

Record the observed curve length for the reference point set; it should match the regression test.

---

## Self-Review

- Spec coverage: workflow (Tasks 5–6), curve mathematics (Task 2), outputs/formats (Task 4), GUI smoothness and click/drag behaviour (Tasks 3 and 6), uv management (Task 1), verification (Tasks 2, 4, 7).
- Review Focus items each map to a test or manual check: click/drag (Task 3), off-skull pick (Task 6), duplicate points (Task 2), KD-tree performance (Task 2 regression), result-directory collisions (Task 4).
- Interfaces are defined once and reused consistently across tasks: `SkullMesh`, `CurveFit`, `CurveSession`, `SkullView`, and the export functions.
- No git commit steps are included because the workspace is not a git repository.
