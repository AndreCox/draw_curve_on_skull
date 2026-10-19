"""GUI-independent session state and pointer-click helpers."""

from __future__ import annotations

import math
from collections.abc import Sequence
from enum import Enum, auto

import numpy as np

from .geometry import CurveFit, SkullMesh, fit_curve


class Mode(Enum):
    """Current pointer interaction mode."""

    IDLE = auto()
    DRAW = auto()
    MOVE = auto()
    DELETE = auto()


def nearest_point_index(
    points: Sequence[np.ndarray], target: np.ndarray
) -> int | None:
    """Return the index of the point nearest ``target``, or ``None`` if empty."""
    if len(points) == 0:
        return None
    target = np.asarray(target, dtype=np.float64)
    distances = [
        float(np.linalg.norm(np.asarray(point, dtype=np.float64) - target))
        for point in points
    ]
    return int(np.argmin(distances))


def is_click(
    press_xy: tuple[float, float],
    release_xy: tuple[float, float],
    *,
    max_distance_px: float = 4.0,
) -> bool:
    """Return whether release is close enough to press to count as a click."""
    return math.dist(press_xy, release_xy) <= max_distance_px


# A click may drift up to this many logical pixels between press and release.
CLICK_TOLERANCE_LOGICAL_PX = 4.0


def device_pixel_tolerance(
    logical_px: float, device_pixel_ratio: float
) -> float:
    """Return the tolerance ``logical_px`` in device pixels.

    VTK reports pointer event positions in device pixels, so a tolerance
    expressed in logical pixels must be multiplied by the widget's
    device-pixel ratio (``QWidget.devicePixelRatioF()``) before comparing
    it with those positions; otherwise HiDPI clicks are rejected as drags.
    """
    if device_pixel_ratio <= 0.0:
        raise ValueError("device_pixel_ratio must be positive")
    return logical_px * device_pixel_ratio


class CurveSession:
    """Own the clicked points, fitted curve, and current interaction mode."""

    def __init__(self, mesh: SkullMesh, *, n_samples: int = 400) -> None:
        self.mesh = mesh
        self.n_samples = n_samples
        self.points: list[np.ndarray] = []
        self.fit: CurveFit | None = None
        self.mode = Mode.IDLE
        self.pending_index: int | None = None

    def add_point(self, point: np.ndarray) -> int:
        """Append a clicked point and return its index."""
        self.points.append(np.asarray(point, dtype=np.float64).copy())
        self.fit = None
        return len(self.points) - 1

    def undo(self) -> bool:
        """Remove the last point. Return ``True`` if a point was removed."""
        if not self.points:
            return False
        self.points.pop()
        self.fit = None
        self._discard_stale_pending_index()
        return True

    def clear(self) -> None:
        """Remove all points and leave any active interaction mode."""
        self.points.clear()
        self.fit = None
        self.pending_index = None
        self.mode = Mode.IDLE

    def start_drawing(self) -> None:
        """Enter drawing mode."""
        self.mode = Mode.DRAW
        self.pending_index = None

    def stop_drawing(self) -> None:
        """Leave drawing mode."""
        self.mode = Mode.IDLE
        self.pending_index = None

    def begin_move(self, target: np.ndarray) -> int | None:
        """Select the nearest point and return its index."""
        index = nearest_point_index(self.points, target)
        if index is None:
            self.pending_index = None
            self.mode = Mode.IDLE
            return None
        self.pending_index = index
        self.mode = Mode.MOVE
        return index

    def complete_move(self, point: np.ndarray) -> int | None:
        """Replace the selected point and return its index."""
        if self.pending_index is None or self.pending_index >= len(self.points):
            self.pending_index = None
            return None
        index = self.pending_index
        self.points[index] = np.asarray(point, dtype=np.float64).copy()
        self.pending_index = None
        self.mode = Mode.IDLE
        self.fit = None
        return index

    def remove_nearest(self, target: np.ndarray) -> int | None:
        """Remove the point nearest ``target`` and return its index."""
        index = nearest_point_index(self.points, target)
        if index is None:
            return None
        del self.points[index]
        self.fit = None
        if self.pending_index is not None:
            if self.pending_index == index:
                self.pending_index = None
            elif self.pending_index > index:
                self.pending_index -= 1
        return index

    def show_curve(self) -> CurveFit:
        """Fit and store a curve through the current points."""
        self.fit = None
        try:
            fit = fit_curve(
                np.asarray(self.points, dtype=np.float64),
                self.mesh,
                n_samples=self.n_samples,
            )
        except ValueError as exc:
            raise ValueError("Need at least 2 distinct points.") from exc
        self.fit = fit
        return fit

    def cancel(self) -> None:
        """Abandon the current interaction and return to idle mode."""
        self.pending_index = None
        self.mode = Mode.IDLE

    def _discard_stale_pending_index(self) -> None:
        if self.pending_index is not None and self.pending_index >= len(self.points):
            self.pending_index = None
