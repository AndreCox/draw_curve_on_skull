"""Randomized JS-vs-Python geometry cross-check across all spline branches.

The repo fixture only exercises the 4+-point cubic branch. This script
generates random triangle meshes and random click sets that hit every
branch of fit_curve (2 points -> linear, 3 -> PCHIP, 4+ -> not-a-knot
cubic) plus edge cases (duplicate clicks, near-straight chains), runs both
implementations, and asserts agreement.

Usage (from the repo root):  uv run python scripts/crosscheck_random.py
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from curve_on_skull import geometry  # noqa: E402

MAX_POINT_DIFF_MM = 1e-4
MAX_LENGTH_DIFF_MM = 1e-4
N_CASES = 40


def random_mesh(rng: np.random.Generator, n_faces: int) -> tuple[np.ndarray, np.ndarray]:
    """Random triangle soup: scattered vertices, random facets."""
    n_verts = n_faces * 3
    vertices = rng.uniform(-50, 50, size=(n_verts, 3))
    faces = np.arange(n_verts).reshape(n_faces, 3)
    return vertices, faces


def random_clicks(rng: np.random.Generator, mesh: geometry.SkullMesh, n: int) -> np.ndarray:
    """Clicks near the surface: facet centroids + small jitter."""
    centroids = mesh.centroids
    picks = rng.choice(len(centroids), size=n, replace=False)
    pts = centroids[picks] + rng.normal(0, 1.5, size=(n, 3))
    return pts


def run_case(rng: np.random.Generator, case_id: int) -> list[str]:
    n_faces = int(rng.integers(30, 400))
    vertices, faces = random_mesh(rng, n_faces)
    mesh = geometry.SkullMesh(vertices.astype(np.float64), faces.astype(np.int64))

    n_clicks = int(rng.choice([2, 3, 4, 5, 8]))
    clicks = random_clicks(rng, mesh, n_clicks)

    # Sprinkle exact duplicates and sub-0.1mm neighbours sometimes.
    if rng.random() < 0.5 and len(clicks) >= 2:
        dup = clicks[-1] + rng.normal(0, 0.02, size=3)
        clicks = np.vstack([clicks, dup])
    if rng.random() < 0.5:
        clicks = np.vstack([clicks, clicks[0]])

    fit = geometry.fit_curve(clicks, mesh)

    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        csv = td / "points.csv"
        np.savetxt(csv, clicks, delimiter=",", fmt="%.17g")
        mesh_json = td / "mesh.json"
        mesh_json.write_text(
            json.dumps(
                {
                    "vertices": vertices.reshape(-1).tolist(),
                    "faces": faces.reshape(-1).tolist(),
                }
            )
        )
        out = subprocess.run(
            [
                "node",
                str(ROOT / "web" / "tests" / "crosscheck_mesh.mjs"),
                str(csv),
                str(mesh_json),
            ],
            capture_output=True,
            text=True,
        )
        if out.returncode != 0:
            return [f"case {case_id}: node failed: {out.stderr.strip()[:200]}"]
        js = json.loads(out.stdout)

    js_curve = np.asarray(js["curve"], dtype=np.float64).reshape(-1, 3)
    failures = []
    diag = (
        f"case {case_id}: n_clicks={n_clicks} n_faces={n_faces} "
        f"n_unique_after_dedup={len(np.unique(np.round(clicks, 6), axis=0))}"
    )
    if js_curve.shape != fit.points.shape:
        failures.append(f"{diag}: shape js {js_curve.shape} vs py {fit.points.shape}")
        return failures
    diff = np.linalg.norm(js_curve - fit.points, axis=1)
    length_diff = abs(float(js["lengthMm"]) - fit.length_mm)
    if diff.max() > MAX_POINT_DIFF_MM:
        failures.append(
            f"{diag}: max point diff {diff.max():.2e} mm > {MAX_POINT_DIFF_MM} "
            f"(at sample {int(diff.argmax())})"
        )
    if length_diff > MAX_LENGTH_DIFF_MM:
        failures.append(f"{diag}: length diff {length_diff:.2e} mm > {MAX_LENGTH_DIFF_MM}")
    return failures


def main() -> int:
    rng = np.random.default_rng(20261211)
    all_failures: list[str] = []
    for case_id in range(N_CASES):
        all_failures.extend(run_case(rng, case_id))
    if all_failures:
        print(f"FAIL ({len(all_failures)} issues over {N_CASES} cases):")
        for f in all_failures[:20]:
            print(f"  - {f}")
        return 1
    print(f"PASS: {N_CASES} random cases agree across all spline branches "
          f"(tol {MAX_POINT_DIFF_MM} mm).")
    return 0


if __name__ == "__main__":
    sys.exit(main())