from pathlib import Path

import numpy as np
import pytest

from curve_on_skull.geometry import SkullMesh, fit_curve

ROOT = Path(__file__).resolve().parents[1]
STL = ROOT / "Sagittal_ver1_2.5mm_thick_rev2.stl"
POINTS = ROOT / "results/curve_20261007_170830/clicked_points.csv"


def test_matches_matlab_reference_length():
    if not STL.exists() or not POINTS.exists():
        pytest.skip("reference data not available")
    mesh = SkullMesh.from_stl(STL)
    clicked = np.loadtxt(POINTS, delimiter=",")
    fit = fit_curve(clicked, mesh)
    assert fit.points.shape == (400, 3)
    assert fit.length_mm == pytest.approx(150.8, abs=1.0)
