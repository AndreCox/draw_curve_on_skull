"""PyVista/Qt scene wrapper for the skull, clicked points and fitted curve."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path

import numpy as np
import pyvista as pv
from PyQt6.QtWidgets import QVBoxLayout, QWidget
from pyvistaqt import QtInteractor

from .geometry import CurveFit, SkullMesh

_SKULL_COLOR = "#EBD9BF"
_POINT_COLOR = "yellow"
_BURR_HOLE_COLOR = "#005EB8"
_BURR_LABEL_COLOR = "#004A91"
_CURVE_COLOR = "blue"
_END_COLOR = "red"

# Leave this much framing margin around the curve-only screenshot so the
# "Burr hole" and "End" labels are not clipped at the viewport edge. PyVista
# zooms out for factors below 1.
_CURVE_ONLY_ZOOM = 0.9


class SkullView(QWidget):
    """Widget embedding the interactive PyVista scene.

    The skull is the only pickable actor; every overlay (points, labels,
    curve) has ``pickable=False`` so picking is always restricted to bone.
    """

    def __init__(self, parent: QWidget | None = None) -> None:
        super().__init__(parent)
        self.skull_actor = None
        self._curve_points: np.ndarray | None = None
        self._mesh_visible = True

        # Force an interactor even when PYVISTA_OFF_SCREEN is set: the Qt
        # view is always interactive, and MainWindow wires its pointer
        # observers to ``plotter.iren``, which PyVistaQt leaves as None for
        # off-screen plotters.
        self.plotter = QtInteractor(
            parent=self, multi_samples=8, off_screen=False
        )
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        layout.addWidget(self.plotter.interactor)

        self.plotter.set_background("white")
        self.plotter.enable_lightkit()
        self.plotter.show_grid(color="#d0d0d0")
        self.axes_actor = self.plotter.add_axes()
        self.axes_actor.SetPickable(False)

        # The grid/bounds axes are a scene actor too; keep every non-skull
        # actor out of the picking pipeline.
        cube_axes = getattr(self.plotter.renderer, "cube_axes_actor", None)
        if cube_axes is not None:
            cube_axes.SetPickable(False)
        # ``add_axes`` also registers an internal border actor when an
        # interactor is present; sweep the renderer so the (future) skull
        # actor stays the only pickable one.
        for actor in self.plotter.renderer.actors.values():
            actor.SetPickable(False)

    def set_mesh(self, mesh: SkullMesh) -> None:
        """Add or replace the skull surface."""
        vertices = np.asarray(mesh.vertices, dtype=np.float64)
        faces = np.asarray(mesh.faces, dtype=np.int64)
        if vertices.ndim != 2 or vertices.shape[1] != 3:
            raise ValueError("mesh vertices must have shape (n, 3)")
        if faces.ndim != 2 or faces.shape[1] != 3:
            raise ValueError("mesh must be triangular")

        # PyVista expects the padded VTK connectivity format; a ``(n, 3)``
        # array would be interpreted as a flat cell array.
        padded_faces = np.hstack(
            (np.full((len(faces), 1), 3, dtype=np.int64), faces)
        ).ravel()
        polydata = pv.PolyData(vertices, padded_faces)

        self.skull_actor = self.plotter.add_mesh(
            polydata,
            color=_SKULL_COLOR,
            smooth_shading=True,
            specular=0.15,
            specular_power=15,
            ambient=0.25,
            opacity=0.96,
            name="skull",
            reset_camera=False,
        )
        self.skull_actor.visibility = self._mesh_visible
        self.plotter.reset_camera()

    def set_points(self, points: Sequence[np.ndarray]) -> None:
        """Draw clicked points; the first one is the medical-blue burr hole."""
        values = self._as_points(points)
        self._remove_actor(
            "clicked_points", "burr_hole", "burr_label", render=False
        )
        if len(values) == 0:
            self.plotter.render()
            return

        self.plotter.add_points(
            values,
            color=_POINT_COLOR,
            render_points_as_spheres=True,
            point_size=13,
            name="clicked_points",
            pickable=False,
            reset_camera=False,
            render=False,
        )
        self.plotter.add_points(
            values[:1],
            color=_BURR_HOLE_COLOR,
            render_points_as_spheres=True,
            point_size=20,
            name="burr_hole",
            pickable=False,
            reset_camera=False,
            render=False,
        )
        label = self.plotter.add_point_labels(
            values[:1],
            ["Burr hole"],
            name="burr_label",
            text_color=_BURR_LABEL_COLOR,
            font_size=12,
            bold=True,
            shape=None,
            show_points=False,
            always_visible=True,
            pickable=False,
            reset_camera=False,
            render=False,
        )
        if hasattr(label, "SetPickable"):
            label.SetPickable(False)
        self.plotter.render()

    def set_curve(
        self, fit: CurveFit | None, points: Sequence[np.ndarray]
    ) -> None:
        """Draw a fitted curve, or clear it when ``fit`` is ``None``.

        ``points`` mirrors the session API; the raw clicked markers are drawn
        separately by :meth:`set_points`.
        """
        del points
        if fit is None:
            self._remove_actor("curve", render=False)
            self._curve_points = None
            self.plotter.render()
            return

        curve_points = np.asarray(fit.points, dtype=np.float64)
        if curve_points.ndim != 2 or curve_points.shape[1] != 3:
            raise ValueError("fit.points must have shape (n, 3)")
        if len(curve_points) < 2:
            raise ValueError("fit.points must contain at least two points")

        self._remove_actor("curve", render=False)
        self._curve_points = curve_points.copy()
        self.plotter.add_mesh(
            pv.lines_from_points(curve_points),
            color=_CURVE_COLOR,
            line_width=4,
            name="curve",
            pickable=False,
            reset_camera=False,
        )

    def set_title(self, text: str) -> None:
        """Set the title shown at the top of the scene."""
        add_title = getattr(self.plotter, "add_title", None)
        if add_title is not None:
            # ``reset_camera`` exists on newer PyVista releases; older ones
            # already never move the camera from add_title.
            try:
                actor = add_title(text, reset_camera=False)
            except TypeError:
                actor = add_title(text)
        else:
            # PyVista 0.49's QtInteractor inherits BasePlotter while
            # add_title lives on Plotter; mirror Plotter.add_title.
            actor = self.plotter.add_text(
                f"\n{text}",
                position="upper_edge",
                font_size=18,
                name="title",
                viewport=False,
            )

        if hasattr(actor, "SetPickable"):
            actor.SetPickable(False)

    def set_mesh_visible(self, visible: bool) -> None:
        """Show or hide the skull surface."""
        self._mesh_visible = bool(visible)
        if self.skull_actor is not None:
            self.skull_actor.visibility = self._mesh_visible
            self._update_bounds_axes()
            self.plotter.render()

    def reset_view(self) -> None:
        """Frame the whole scene with the default camera."""
        self.plotter.reset_camera()

    def camera_position(self) -> list[list[float]]:
        """Return camera position, focal point and view-up as plain lists."""
        return [
            [float(value) for value in row]
            for row in self.plotter.camera_position
        ]

    def save_screenshot(self, path: str | Path) -> None:
        """Save the current scene to ``path``."""
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        self.plotter.screenshot(str(path))

    def save_curve_only(self, path: str | Path) -> None:
        """Save a curve-only screenshot, restoring the scene afterwards."""
        if self._curve_points is None or len(self._curve_points) == 0:
            raise RuntimeError(
                "save_curve_only requires a curve; call set_curve() first"
            )

        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)

        camera = self.camera_position()
        camera_view_angle = self.plotter.camera.view_angle
        camera_parallel_scale = self.plotter.camera.parallel_scale
        skull_visible = (
            bool(self.skull_actor.GetVisibility())
            if self.skull_actor is not None
            else False
        )
        end = self._curve_points[-1]

        if self.skull_actor is not None:
            self.skull_actor.visibility = False
        try:
            self._update_bounds_axes()
            end_point = np.asarray([end], dtype=np.float64)
            self.plotter.add_points(
                end_point,
                color=_END_COLOR,
                render_points_as_spheres=True,
                point_size=18,
                name="curve_end",
                pickable=False,
                reset_camera=False,
                render=False,
            )
            end_label = self.plotter.add_point_labels(
                end_point,
                ["End"],
                name="curve_end_label",
                text_color=_END_COLOR,
                font_size=12,
                bold=True,
                shape=None,
                show_points=False,
                always_visible=True,
                pickable=False,
                reset_camera=False,
                render=False,
            )
            if hasattr(end_label, "SetPickable"):
                end_label.SetPickable(False)

            self.plotter.reset_camera()
            self.plotter.camera.zoom(_CURVE_ONLY_ZOOM)
            # Render explicitly: the screenshot path may reuse the current
            # buffer instead of re-rendering the zoomed frame.
            self.plotter.render()
            self.plotter.screenshot(str(path), scale=2)
        finally:
            # Restore the skull before recomputing bounds so the grid expands
            # back to the full scene, not just the curve.
            if self.skull_actor is not None:
                self.skull_actor.visibility = skull_visible
            self._remove_actor(
                "curve_end", "curve_end_label", render=False
            )
            self._update_bounds_axes()
            self.plotter.camera_position = camera
            # ``camera_position`` does not carry the projection settings that
            # ``Camera.zoom`` changes, so restore them separately.
            self.plotter.camera.view_angle = camera_view_angle
            self.plotter.camera.parallel_scale = camera_parallel_scale
            self.plotter.render()

    def _update_bounds_axes(self) -> None:
        """Keep the grid bounds in sync with the visible scene."""
        update = getattr(self.plotter.renderer, "update_bounds_axes", None)
        if callable(update):
            update()

    def _remove_actor(self, *names: str, render: bool = True) -> None:
        """Remove named actors, including point-label suffixed actors."""
        for name in names:
            if self._has_actor(name):
                self.plotter.remove_actor(name, render=render)

    def _has_actor(self, name: str) -> bool:
        return name in self.plotter.actors or any(
            key.startswith(f"{name}-") for key in self.plotter.actors
        )

    @staticmethod
    def _as_points(points: Sequence[np.ndarray]) -> np.ndarray:
        values = np.asarray(points, dtype=np.float64)
        if values.size == 0:
            return np.empty((0, 3), dtype=np.float64)
        if values.ndim != 2 or values.shape[1] != 3:
            raise ValueError("points must be a sequence of 3D coordinates")
        return values
