import os

import numpy as np
import pytest

from curve_on_skull.geometry import CurveFit

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("PYVISTA_OFF_SCREEN", "true")


def _points():
    return [np.array([0.2, 0.2, 0.0]), np.array([0.5, 0.4, 0.0])]


def _fit():
    return CurveFit(
        points=np.array(
            [[0.2, 0.2, 0.0], [0.35, 0.3, 0.0], [0.5, 0.4, 0.0]]
        ),
        s_mm=np.array([0.0, 0.3, 0.6]),
    )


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
    points = _points()
    fit = _fit()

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

    assert view.axes_actor.GetPickable() == 0
    assert view.plotter.renderer.cube_axes_actor.GetPickable() == 0


def test_overlay_updates_preserve_camera(view_and_mesh):
    view, mesh = view_and_mesh
    points = _points()
    view.set_mesh(mesh)

    raw_camera = view.plotter.renderer.GetActiveCamera()
    raw_camera.SetPosition(7.0, -6.0, 4.0)
    raw_camera.SetFocalPoint(0.3, 0.3, 0.0)
    raw_camera.SetViewUp(0.0, 0.0, 1.0)
    raw_camera.Modified()
    before = view.camera_position()

    view.set_points(points)
    np.testing.assert_allclose(
        np.asarray(view.camera_position()), np.asarray(before)
    )

    view.set_curve(_fit(), points)
    np.testing.assert_allclose(
        np.asarray(view.camera_position()), np.asarray(before)
    )


def test_save_curve_only_restores_camera_skull_and_grid(
    view_and_mesh, tmp_path
):
    view, mesh = view_and_mesh
    points = _points()
    fit = _fit()
    view.set_mesh(mesh)
    view.set_points(points)
    view.set_curve(fit, points)
    view.reset_view()
    view.set_mesh_visible(True)

    camera = view.camera_position()
    view_angle_before = view.plotter.camera.view_angle
    parallel_scale_before = view.plotter.camera.parallel_scale
    grid_before = np.asarray(
        view.plotter.renderer.cube_axes_actor.GetBounds()
    ).copy()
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
    # ``Camera.zoom`` changes the view angle (perspective) or parallel scale
    # (parallel projection); the camera_position setter restores neither.
    assert view.plotter.camera.view_angle == view_angle_before
    assert view.plotter.camera.parallel_scale == parallel_scale_before
    np.testing.assert_allclose(
        np.asarray(view.plotter.renderer.cube_axes_actor.GetBounds()),
        grid_before,
    )


def test_save_curve_only_requires_curve(view_and_mesh, tmp_path):
    view, mesh = view_and_mesh
    view.set_mesh(mesh)
    path = tmp_path / "curve_only.png"

    with pytest.raises(RuntimeError, match="requires a curve"):
        view.save_curve_only(path)

    assert not path.exists()


def test_plotter_keeps_an_interactor_with_off_screen_env(view_and_mesh):
    view, _mesh = view_and_mesh
    # PYVISTA_OFF_SCREEN is set for the whole test session; the Qt view must
    # still create an interactor so pointer observers can be wired.
    assert view.plotter.iren is not None


def test_save_curve_only_zooms_out_before_screenshot(
    view_and_mesh, tmp_path, monkeypatch
):
    view, mesh = view_and_mesh
    points = _points()
    fit = _fit()
    view.set_mesh(mesh)
    view.set_points(points)
    view.set_curve(fit, points)

    from pyvista.plotting.camera import Camera

    original_zoom = Camera.zoom
    events: list[tuple[str, object]] = []

    def spy_zoom(self, value):
        events.append(("zoom", value))
        return original_zoom(self, value)

    monkeypatch.setattr(Camera, "zoom", spy_zoom)

    original_render = view.plotter.render

    def spy_render(*args, **kwargs):
        events.append(("render", None))
        return original_render(*args, **kwargs)

    view.plotter.render = spy_render

    def fake_screenshot(*args, **kwargs):
        events.append(("screenshot", None))

    view.plotter.screenshot = fake_screenshot

    view.save_curve_only(tmp_path / "curve_only.png")

    # The framing margin must be applied after reset_camera and rendered
    # before the screenshot, otherwise the End/Burr hole labels are clipped
    # away and the capture depends on the screenshot path to re-render.
    names = [name for name, _ in events]
    zoom_index = names.index("zoom")
    screenshot_index = names.index("screenshot")
    assert names[zoom_index + 1 : screenshot_index] == ["render"]
    assert screenshot_index == zoom_index + 2
    assert events[zoom_index][1] == pytest.approx(0.9)


def test_save_curve_only_failure_restores_state(view_and_mesh, tmp_path):
    view, mesh = view_and_mesh
    points = _points()
    fit = _fit()
    view.set_mesh(mesh)
    view.set_points(points)
    view.set_curve(fit, points)
    view.reset_view()

    camera = view.camera_position()

    def failing_screenshot(*args, **kwargs):
        raise RuntimeError("capture failed")

    view.plotter.screenshot = failing_screenshot

    with pytest.raises(RuntimeError, match="capture failed"):
        view.save_curve_only(tmp_path / "curve_only.png")

    assert "curve_end" not in view.plotter.actors
    assert "curve_end_label-labels" not in view.plotter.actors
    assert view.skull_actor.GetVisibility() == 1
    np.testing.assert_allclose(
        np.asarray(view.camera_position()), np.asarray(camera)
    )


def test_visibility_updates_and_restores_grid_bounds(view_and_mesh):
    view, mesh = view_and_mesh
    points = _points()
    view.set_mesh(mesh)
    view.set_points(points)
    view.set_curve(_fit(), points)
    view.set_mesh_visible(True)

    grid_visible = np.asarray(
        view.plotter.renderer.cube_axes_actor.GetBounds()
    ).copy()
    view.set_mesh_visible(False)
    grid_hidden = np.asarray(
        view.plotter.renderer.cube_axes_actor.GetBounds()
    ).copy()
    view.set_mesh_visible(True)
    grid_restored = np.asarray(
        view.plotter.renderer.cube_axes_actor.GetBounds()
    ).copy()

    assert not np.allclose(grid_visible, grid_hidden)
    np.testing.assert_allclose(grid_restored, grid_visible)


@pytest.mark.parametrize(
    ("points", "message"),
    [
        (np.zeros((1, 3)), "at least two points"),
        (np.zeros((2, 2)), "shape"),
    ],
)
def test_set_curve_rejects_malformed_fit(view_and_mesh, points, message):
    view, mesh = view_and_mesh
    clicked = _points()
    view.set_mesh(mesh)
    view.set_points(clicked)
    view.set_curve(_fit(), clicked)

    bad_fit = CurveFit(points=points, s_mm=np.array([0.0]))

    with pytest.raises(ValueError, match=message):
        view.set_curve(bad_fit, clicked)

    assert "curve" in view.plotter.actors
