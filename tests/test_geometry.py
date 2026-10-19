import warnings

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


def test_fit_curve_three_points_uses_pchip_with_exact_endpoints():
    mesh = plane_mesh()
    clicked = np.array(
        [
            [1.0, 2.0, 0.0],
            [5.0, 7.0, 0.0],
            [9.0, 3.0, 0.0],
        ]
    )

    fit = fit_curve(clicked, mesh)

    assert fit.points.shape == (400, 3)
    assert np.all(np.isfinite(fit.points))
    assert np.all(np.isfinite(fit.s_mm))
    assert np.all(np.diff(fit.s_mm) > 0)
    np.testing.assert_allclose(fit.points[0], clicked[0], atol=1e-6)
    np.testing.assert_allclose(fit.points[-1], clicked[-1], atol=1e-6)
    assert fit.length_mm >= float(np.linalg.norm(clicked[-1] - clicked[0]))


def test_project_point_clamps_outside_triangle():
    mesh = plane_mesh()
    projected = project_point_to_mesh(np.array([12.0, -3.0, 4.0]), mesh)
    assert projected[2] == pytest.approx(0.0)
    assert 0.0 <= projected[0] <= 10.0
    assert 0.0 <= projected[1] <= 10.0


def test_from_stl_missing_file_raises_filenotfound(tmp_path):
    with pytest.raises(FileNotFoundError):
        SkullMesh.from_stl(tmp_path / "missing.stl")


def test_from_stl_empty_file_raises_value_error(tmp_path):
    path = tmp_path / "empty.stl"
    path.write_text("")

    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        with pytest.raises(ValueError, match="no triangles"):
            SkullMesh.from_stl(path)


def test_from_stl_non_triangular_faces_raise_value_error(tmp_path, monkeypatch):
    pyvista = pytest.importorskip("pyvista")
    quad = pyvista.PolyData(
        np.array(
            [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [0.0, 1.0, 0.0]]
        ),
        [4, 0, 1, 2, 3],
    )
    monkeypatch.setattr(pyvista, "read", lambda _path: quad)

    with pytest.raises(ValueError, match="triangular"):
        SkullMesh.from_stl(tmp_path / "quad.stl")
