from pathlib import Path

import numpy as np
import pytest

from curve_on_skull.geometry import SkullMesh, fit_curve

ROOT = Path(__file__).resolve().parents[1]
STL = ROOT / "Sagittal_ver1_2.5mm_thick_rev2.stl"
POINTS = ROOT / "results/curve_20261007_170830/clicked_points.csv"
REFERENCE = ROOT / "results/curve_20261007_170830/curve_3d.csv"


def test_matches_matlab_reference_length():
    if not STL.exists() or not POINTS.exists():
        pytest.skip("reference data not available")
    mesh = SkullMesh.from_stl(STL)
    clicked = np.loadtxt(POINTS, delimiter=",")
    fit = fit_curve(clicked, mesh)
    assert fit.points.shape == (400, 3)
    assert fit.length_mm == pytest.approx(150.8, abs=1.0)


def test_matches_matlab_reference_pointwise():
    if not STL.exists() or not POINTS.exists() or not REFERENCE.exists():
        pytest.skip("reference data not available")
    mesh = SkullMesh.from_stl(STL)
    clicked = np.loadtxt(POINTS, delimiter=",")
    fit = fit_curve(clicked, mesh)
    reference = np.loadtxt(REFERENCE, delimiter=",", skiprows=1)

    assert reference.shape == (400, 4)
    assert fit.points.shape == (400, 3)
    # The final reviewer measured a max deviation of 1.48e-13 mm; this
    # tolerance stays far below the required 1e-6 mm.
    np.testing.assert_allclose(fit.s_mm, reference[:, 0], atol=1e-9, rtol=0)
    np.testing.assert_allclose(
        fit.points, reference[:, 1:], atol=1e-9, rtol=0
    )
