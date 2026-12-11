"""Cross-validate the JavaScript geometry port against the Python core.

Runs both implementations on the repo's regression fixture (the MATLAB
reference curve in results/curve_20261007_170830/) and asserts:

  1. Python fit_curve length is within 1 mm of the MATLAB reference
     (the spec's regression criterion, 150.8 mm).
  2. JS fitCurve matches Python point-for-point (< 0.05 mm max deviation)
     and in length (< 0.01 mm).

Usage (from the repo root):  uv run python scripts/crosscheck_geometry.py
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from curve_on_skull import geometry  # noqa: E402

FIXTURE = ROOT / "results" / "curve_20261007_170830"
STL = ROOT / "Sagittal_ver1_2.5mm_thick_rev2.stl"
MATLAB_LENGTH_MM = 150.8

# Tolerances: the two spline/kd-tree implementations differ only in floating
# point noise and rare centroid ties; anything larger is a real divergence.
MAX_POINT_DIFF_MM = 0.05
MAX_LENGTH_DIFF_MM = 0.01
MATLAB_TOL_MM = 1.0


def main() -> int:
    points = np.loadtxt(FIXTURE / "clicked_points.csv", delimiter=",")
    mesh = geometry.SkullMesh.from_stl(STL)
    fit = geometry.fit_curve(points, mesh)

    out = subprocess.run(
        [
            "node",
            str(ROOT / "web" / "tests" / "crosscheck.mjs"),
            str(FIXTURE / "clicked_points.csv"),
            str(STL),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    js = json.loads(out.stdout)
    js_curve = np.asarray(js["curve"], dtype=np.float64).reshape(-1, 3)

    failures: list[str] = []

    # 1. Python vs MATLAB reference fixture.
    fixture_curve = np.loadtxt(FIXTURE / "curve_3d.csv", delimiter=",", skiprows=1)
    fixture_length = float(fixture_curve[-1, 0])
    py_vs_matlab = abs(fit.length_mm - MATLAB_LENGTH_MM)
    print(f"python length      : {fit.length_mm:.4f} mm")
    print(f"fixture curve length: {fixture_length:.4f} mm")
    print(f"MATLAB reference   : {MATLAB_LENGTH_MM} mm (tol {MATLAB_TOL_MM})")
    if py_vs_matlab > MATLAB_TOL_MM:
        failures.append(f"python vs MATLAB: {py_vs_matlab:.4f} mm > {MATLAB_TOL_MM}")

    # 2. JS vs Python, point for point.
    if js_curve.shape != fit.points.shape:
        failures.append(
            f"shape mismatch: js {js_curve.shape} vs python {fit.points.shape}"
        )
    else:
        diff = np.linalg.norm(js_curve - fit.points, axis=1)
        max_diff = float(diff.max())
        mean_diff = float(diff.mean())
        length_diff = abs(float(js["lengthMm"]) - fit.length_mm)
        print(f"js length          : {js['lengthMm']:.4f} mm")
        print(f"js vs python points : max {max_diff:.6f} mm, mean {mean_diff:.6f} mm")
        print(f"js vs python length : {length_diff:.6f} mm")
        if max_diff > MAX_POINT_DIFF_MM:
            failures.append(f"max point diff {max_diff:.4f} mm > {MAX_POINT_DIFF_MM}")
        if length_diff > MAX_LENGTH_DIFF_MM:
            failures.append(f"length diff {length_diff:.4f} mm > {MAX_LENGTH_DIFF_MM}")

    if failures:
        print("\nFAIL:")
        for f in failures:
            print(f"  - {f}")
        return 1
    print("\nPASS: JS port matches the Python core and the MATLAB reference.")
    return 0


if __name__ == "__main__":
    sys.exit(main())