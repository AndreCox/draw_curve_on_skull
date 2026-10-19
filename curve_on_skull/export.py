"""Result export: timestamped output directory, CSV, MAT and camera JSON."""

from __future__ import annotations

import json
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path

import numpy as np
from scipy.io import savemat

from .geometry import CurveFit

# Units are millimetres; keep full double precision in text output.
_CSV_FMT = "%.15g"


def create_result_dir(root: str | Path, *, now: datetime | None = None) -> Path:
    """Create ``root/curve_YYYYmmdd_HHMMSS`` and return it.

    If the directory already exists, ``_1``, ``_2``, ... are appended until
    a free name is found, so existing results are never overwritten.
    """
    root = Path(root)
    if now is None:
        now = datetime.now()
    stamp = now.strftime("%Y%m%d_%H%M%S")
    outdir = root / f"curve_{stamp}"
    counter = 1
    while outdir.exists():
        outdir = root / f"curve_{stamp}_{counter}"
        counter += 1
    outdir.mkdir(parents=True)
    return outdir


def save_curve_data(
    outdir: Path,
    clicked_points: np.ndarray,
    fit: CurveFit,
    stl_path: str | Path,
) -> dict[str, Path]:
    """Write curve_3d.csv, clicked_points.csv and curve.mat to ``outdir``.

    Returns the written paths keyed by ``curve_csv``, ``clicked_csv`` and
    ``mat``. The MAT file mirrors the MATLAB struct fields (millimetres).
    """
    outdir = Path(outdir)
    clicked = np.asarray(clicked_points, dtype=np.float64)
    if clicked.ndim != 2 or clicked.shape[1] != 3:
        raise ValueError("clicked_points must have shape (n, 3)")
    if clicked.shape[0] == 0:
        raise ValueError("clicked_points must contain at least one point")

    curve_points = np.asarray(fit.points, dtype=np.float64)
    s_mm = np.asarray(fit.s_mm, dtype=np.float64)

    curve_csv = outdir / "curve_3d.csv"
    np.savetxt(
        curve_csv,
        np.column_stack((s_mm, curve_points)),
        delimiter=",",
        fmt=_CSV_FMT,
        header="s_mm,X_mm,Y_mm,Z_mm",
        comments="",
    )

    clicked_csv = outdir / "clicked_points.csv"
    np.savetxt(clicked_csv, clicked, delimiter=",", fmt=_CSV_FMT)

    mat = outdir / "curve.mat"
    savemat(
        mat,
        {
            "clicked_points": clicked,
            "burr_hole": clicked[:1],
            "curve_3d": curve_points,
            "s_mm": s_mm.reshape(-1, 1),
            "length_mm": np.array([[fit.length_mm]], dtype=np.float64),
            "stl_file": np.array([str(stl_path)]),
        },
    )

    return {"curve_csv": curve_csv, "clicked_csv": clicked_csv, "mat": mat}


def save_camera(
    outdir: Path, camera_position: Sequence[Sequence[float]]
) -> Path:
    """Write camera position, focal point and view-up vector as JSON."""
    rows = [[float(value) for value in row] for row in camera_position]
    if len(rows) != 3:
        raise ValueError("camera_position must hold position, focal_point and view_up")
    outdir = Path(outdir)
    path = outdir / "camera.json"
    with path.open("w", encoding="utf-8") as handle:
        json.dump(
            {
                "position": rows[0],
                "focal_point": rows[1],
                "view_up": rows[2],
            },
            handle,
            indent=2,
        )
        handle.write("\n")
    return path
