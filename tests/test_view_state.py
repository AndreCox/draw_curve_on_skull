import os

import numpy as np
import pytest

from curve_on_skull.geometry import CurveFit

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("PYVISTA_OFF_SCREEN", "true")


@pytest.fixture
def view_and_mesh():
    pytest.importorskip("PyQt6")
    from PyQt6.QtWidgets import QApplication

    from curve_on_skull.geometry import SkullMesh
    from curve_on_skull.view import SkullView

    app = QApplication.instance() or QApplication([])  # noqa: F841
    mesh = SkullMesh(
        vertices=np.array(
            [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [1.0, 1.0, 0.0]]
        ),
        faces=np.array([[0, 1, 2], [1, 3, 2]], dtype=np.int64),
    )
    view = SkullView(None)
    try:
        yield view, mesh
    finally:
        view.plotter.close()


def test_overlays_are_replaced_and_unpickable(view_and_mesh):
    view, mesh = view_and_mesh
    points = [np.array([0.2, 0.2, 0.0]), np.array([0.5, 0.4, 0.0])]
    fit = CurveFit(
        points=np.array(
            [[0.2, 0.2, 0.0], [0.35, 0.3, 0.0], [0.5, 0.4, 0.0]]
        ),
        s_mm=np.array([0.0, 0.3, 0.6]),
    )

    view.set_mesh(mesh)
    view.set_mesh(mesh)
    view.set_points(points)
    view.set_points(points)
    view.set_curve(fit, points)
    view.set_curve(fit, points)
    view.set_title("A title")
    view.set_title("Another title")

    names = list(view.plotter.actors)
    assert names.count("skull") == 1
    assert names.count("clicked_points") == 1
    assert names.count("burr_hole") == 1
    assert sum(name.startswith("burr_label") for name in names) == 1
    assert names.count("curve") == 1
    assert names.count("title") == 1

    for name, actor in view.plotter.actors.items():
        if name == "skull":
            assert actor.GetPickable() == 1
        else:
            assert actor.GetPickable() == 0, name


def test_save_curve_only_restores_camera_and_skull(view_and_mesh, tmp_path):
    view, mesh = view_and_mesh
    points = [np.array([0.2, 0.2, 0.0]), np.array([0.5, 0.4, 0.0])]
    fit = CurveFit(
        points=np.array(
            [[0.2, 0.2, 0.0], [0.35, 0.3, 0.0], [0.5, 0.4, 0.0]]
        ),
        s_mm=np.array([0.0, 0.3, 0.6]),
    )
    view.set_mesh(mesh)
    view.set_points(points)
    view.set_curve(fit, points)
    view.reset_view()

    camera = view.camera_position()
    observed = {}

    def fake_screenshot(*args, **kwargs):
        observed["args"] = args
        observed["kwargs"] = kwargs
        observed["actors"] = set(view.plotter.actors)
        observed["skull_visible"] = view.skull_actor.GetVisibility()

    view.plotter.screenshot = fake_screenshot

    view.save_curve_only(tmp_path / "curve_only.png")

    assert observed["kwargs"]["scale"] == 2
    assert observed["skull_visible"] == 0
    assert "curve_end" in observed["actors"]
    assert "curve_end_label-labels" in observed["actors"]

    assert "curve_end" not in view.plotter.actors
    assert "curve_end_label-labels" not in view.plotter.actors
    assert view.skull_actor.GetVisibility() == 1
    np.testing.assert_allclose(
        np.asarray(view.camera_position()), np.asarray(camera)
    )
