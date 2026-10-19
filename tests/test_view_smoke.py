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

    app = QApplication.instance() or QApplication([])  # noqa: F841
    mesh = SkullMesh(
        vertices=np.array([[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]),
        faces=np.array([[0, 1, 2]], dtype=np.int64),
    )
    view = SkullView(None)
    try:
        view.set_mesh(mesh)
        view.set_points([np.array([0.2, 0.2, 0.0])])
        assert view.skull_actor is not None

        # Constructing actors does not require OpenGL.  Render one real frame so
        # this smoke test cannot pass on a host where VTK has no usable context.
        try:
            frame = view.plotter.screenshot(return_img=True)
        except Exception as exc:  # pragma: no cover - depends on the host
            pytest.skip(
                "VTK cannot create an OpenGL context for the Qt offscreen "
                f"render window: {type(exc).__name__}: {exc}"
            )
        if frame is None or frame.size == 0 or not np.any(frame):
            pytest.skip(
                "VTK returned an empty/blank frame for the Qt offscreen render "
                "window (QOpenGLWidget is not supported by the offscreen "
                "platform); the GUI needs manual verification"
            )
    finally:
        view.plotter.close()
