import os

import numpy as np
import pytest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("PYVISTA_OFF_SCREEN", "true")


def test_view_can_be_constructed():
    pytest.importorskip("PyQt6")
    from PyQt6.QtGui import QGuiApplication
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

        # QVTKRenderWindowInteractor requires QOpenGLWidget, which Qt's
        # offscreen platform plugin does not implement.  This is the only
        # case in which this test may skip: every other rendering problem is
        # a real failure.
        if QGuiApplication.platformName().lower() == "offscreen":
            pytest.skip(
                "Qt offscreen platform does not support QOpenGLWidget "
                "('QOpenGLWidget is not supported on this platform.'); "
                "run this test with a display or xvfb to exercise rendering"
            )

        frame = view.plotter.screenshot(return_img=True)
        assert frame is not None
        assert frame.ndim == 3
        assert frame.shape[2] >= 3
        assert frame.size > 0
        assert float(frame.std()) > 0.0, "screenshot is uniformly blank"

        background = frame[0, 0, :3].astype(np.float64)
        deltas = np.linalg.norm(
            frame[:, :, :3].astype(np.float64) - background, axis=2
        )
        assert np.any(deltas > 20.0), "screenshot contains no rendered scene"
    finally:
        view.plotter.close()
