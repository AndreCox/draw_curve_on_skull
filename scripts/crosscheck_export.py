"""Validate the browser export layer (MAT writer + ZIP writer + CSV format).

Runs the JS export bridge on the repo fixture and checks with scipy and
zipfile that:
  1. out.mat loads with scipy.io.loadmat and matches the Python fit
     (same keys, shapes, values, and the stl_file string).
  2. out.zip is a valid store-mode zip (testzip passes) containing all six
     files, and curve_3d.csv round-trips to the Python curve within %.15g
     precision.
  3. camera.json matches the expected structure.

Usage (from the repo root):  uv run python scripts/crosscheck_export.py
"""

from __future__ import annotations

import io
import json
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import numpy as np
from scipy.io import loadmat

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from curve_on_skull import geometry  # noqa: E402

FIXTURE = ROOT / "results" / "curve_20261007_170830"
STL = ROOT / "Sagittal_ver1_2.5mm_thick_rev2.stl"
STL_NAME = "Sagittal_ver1_2.5mm_thick_rev2.stl"


def main() -> int:
    points = np.loadtxt(FIXTURE / "clicked_points.csv", delimiter=",")
    mesh = geometry.SkullMesh.from_stl(STL)
    fit = geometry.fit_curve(points, mesh)

    camera = {"position": [1.0, 2.0, 3.0], "up": [0.0, 0.0, 1.0]}
    target = [4.0, 5.0, 6.0]

    failures: list[str] = []
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        input_json = td / "input.json"
        input_json.write_text(
            json.dumps(
                {
                    "points": points.tolist(),
                    "stlPath": str(STL),
                    "stlName": STL_NAME,
                    "camera": camera,
                }
            )
        )
        out = subprocess.run(
            [
                "node",
                str(ROOT / "web" / "tests" / "crosscheck_export.mjs"),
                str(input_json),
                str(td / "out"),
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        outdir = td / "out"

        # --- MAT ---
        mat = loadmat(outdir / "out.mat")
        expected = {
            "clicked_points": points,
            "burr_hole": points[:1],
            "curve_3d": fit.points,
            "s_mm": fit.s_mm.reshape(-1, 1),
            "length_mm": np.array([[fit.length_mm]]),
        }
        for key, exp in expected.items():
            if key not in mat:
                failures.append(f"mat: missing key {key}")
                continue
            got = np.asarray(mat[key], dtype=np.float64)
            if got.shape != exp.shape:
                failures.append(f"mat[{key}]: shape {got.shape} != {exp.shape}")
                continue
            diff = float(np.abs(got - exp).max())
            if diff > 1e-9:
                failures.append(f"mat[{key}]: max abs diff {diff:.3e}")
        stl_file = str(np.asarray(mat.get("stl_file", [""])).ravel()[0])
        if stl_file != STL_NAME:
            failures.append(f"mat[stl_file]: {stl_file!r} != {STL_NAME!r}")

        # --- ZIP ---
        with zipfile.ZipFile(io.BytesIO((outdir / "out.zip").read_bytes())) as zf:
            bad = zf.testzip()
            if bad is not None:
                failures.append(f"zip: corrupt entry {bad}")
            names = zf.namelist()
            prefix = "curve_"
            required = [
                "curve_3d.csv",
                "clicked_points.csv",
                "curve.mat",
                "camera.json",
                "fig_curve_on_skull.png",
                "fig_curve_only.png",
            ]
            for req in required:
                if not any(n.split("/", 1)[-1] == req and n.startswith(prefix) for n in names):
                    failures.append(f"zip: missing {req} (got {names})")
            csv_text = zf.read([n for n in names if n.endswith("curve_3d.csv")][0]).decode()
        rows = np.loadtxt(io.StringIO(csv_text), delimiter=",", skiprows=1)
        if rows.shape != (400, 4):
            failures.append(f"zip csv: shape {rows.shape} != (400, 4)")
        else:
            diff = float(np.abs(rows[:, 1:] - fit.points).max())
            if diff > 1e-9:
                failures.append(f"zip csv: max abs diff {diff:.3e}")

        # --- camera.json ---
        cam = json.loads((outdir / "camera.json").read_text())
        if cam.get("position") != camera["position"] or cam.get("focal_point") != target:
            failures.append(f"camera.json: {cam}")

    if failures:
        print("FAIL:")
        for f in failures:
            print(f"  - {f}")
        return 1
    print("PASS: MAT, ZIP and CSV exports match the Python reference.")
    return 0


if __name__ == "__main__":
    sys.exit(main())