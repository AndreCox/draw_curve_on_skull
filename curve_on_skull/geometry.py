"""Pure geometry core: skull mesh, curve fitting, projection, arc length."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.spatial import cKDTree

# MATLAB fit_curve removes consecutive clicked points closer than this (mm).
_MIN_CLICK_SPACING_MM = 0.1


@dataclass
class SkullMesh:
    """Triangular surface mesh in millimetres."""

    vertices: np.ndarray
    faces: np.ndarray

    @property
    def centroids(self) -> np.ndarray:
        """Centroid of every triangle, shape ``(n_faces, 3)``."""
        return self.vertices[self.faces].mean(axis=1)

    @classmethod
    def from_stl(cls, path: str | Path) -> "SkullMesh":
        """Load a triangular STL file. PyVista is imported lazily."""
        import pyvista as pv

        try:
            surface = pv.read(str(path))
        except FileNotFoundError:
            raise
        except (RuntimeError, ValueError) as exc:
            raise ValueError(f"could not read STL file: {exc}") from exc
        if surface.n_points == 0 or surface.n_cells == 0:
            raise ValueError("STL file contains no triangles")
        try:
            faces = np.asarray(surface.regular_faces, dtype=np.int64)
        except (AttributeError, ValueError) as exc:
            raise ValueError("mesh must be triangular") from exc
        if faces.ndim != 2 or faces.shape[1] != 3:
            raise ValueError("mesh must be triangular")
        vertices = np.asarray(surface.points, dtype=np.float64)
        return cls(vertices, faces)


@dataclass
class CurveFit:
    """A fitted curve and its cumulative arc length in millimetres."""

    points: np.ndarray
    s_mm: np.ndarray

    @property
    def length_mm(self) -> float:
        return float(self.s_mm[-1])


def arclength(points: np.ndarray) -> np.ndarray:
    """Cumulative Euclidean arc length along ``points``, starting at zero."""
    points = np.asarray(points, dtype=np.float64)
    if len(points) == 0:
        return np.empty(0, dtype=np.float64)
    steps = np.linalg.norm(np.diff(points, axis=0), axis=1)
    return np.concatenate(([0.0], np.cumsum(steps)))


def _segment_closest(
    point: np.ndarray, a: np.ndarray, b: np.ndarray
) -> np.ndarray:
    """Closest point to ``point`` on the segment ``a``-``b``."""
    ab = b - a
    t = np.dot(point - a, ab) / (np.dot(ab, ab) + 1e-30)
    t = min(1.0, max(0.0, t))
    return a + t * ab


def project_point_to_mesh(
    point: np.ndarray,
    mesh: SkullMesh,
    tree: cKDTree | None = None,
) -> np.ndarray:
    """Project a point onto the mesh triangle whose centroid is nearest.

    The point is projected onto the triangle plane; if it falls outside the
    triangle it is clamped to the closest edge. This mirrors the MATLAB
    ``project_to_mesh`` helper.
    """
    q = np.asarray(point, dtype=np.float64)
    if tree is None:
        tree = cKDTree(mesh.centroids)
    _, index = tree.query(q)
    va, vb, vc = mesh.vertices[mesh.faces[index]]

    normal = np.cross(vb - va, vc - va)
    normal_norm = np.linalg.norm(normal)
    if normal_norm > 0.0:
        normal = normal / normal_norm
        projected = q + np.dot(normal, va - q) * normal
    else:  # Degenerate triangle: fall back to edge clamping.
        projected = q

    ab = vb - va
    ac = vc - va
    ap = projected - va
    d00 = np.dot(ab, ab)
    d01 = np.dot(ab, ac)
    d02 = np.dot(ab, ap)
    d11 = np.dot(ac, ac)
    d12 = np.dot(ac, ap)
    inv = 1.0 / (d00 * d11 - d01 * d01 + 1e-30)
    u = (d11 * d02 - d01 * d12) * inv
    v = (d00 * d12 - d01 * d02) * inv

    if not (u >= 0.0 and v >= 0.0 and u + v <= 1.0):
        edges = (
            _segment_closest(projected, va, vb),
            _segment_closest(projected, vb, vc),
            _segment_closest(projected, vc, va),
        )
        distances = [np.linalg.norm(edge - projected) for edge in edges]
        projected = edges[int(np.argmin(distances))]

    return projected


def fit_curve(
    clicked_points: np.ndarray,
    mesh: SkullMesh,
    *,
    n_samples: int = 400,
    smooth_window: int = 21,
) -> CurveFit:
    """Fit a smooth curve through clicked points and project it onto ``mesh``.

    Matches the MATLAB tool: remove near-duplicate clicks, interpolate by
    chord length (not-a-knot cubic spline for 4+ points, PCHIP for 3, linear
    for 2), project each sample onto the nearest-centroid triangle, then apply
    a centred moving average before computing cumulative arc length.
    """
    pts = np.asarray(clicked_points, dtype=np.float64)
    if pts.ndim != 2 or pts.shape[1] != 3:
        raise ValueError("clicked_points must have shape (n, 3)")
    if n_samples < 2:
        raise ValueError("n_samples must be at least 2")
    if smooth_window < 1:
        raise ValueError("smooth_window must be at least 1")

    if len(pts) > 0:
        keep = np.concatenate(
            (
                [True],
                np.linalg.norm(np.diff(pts, axis=0), axis=1)
                > _MIN_CLICK_SPACING_MM,
            )
        )
        pts = pts[keep]
    if len(pts) < 2:
        raise ValueError("at least 2 unique points are required")

    dd = arclength(pts)
    td = np.linspace(0.0, dd[-1], n_samples)

    if len(pts) >= 4:
        raw = np.column_stack(
            [
                CubicSpline(dd, pts[:, axis], bc_type="not-a-knot")(td)
                for axis in range(3)
            ]
        )
    elif len(pts) == 3:
        raw = np.column_stack(
            [PchipInterpolator(dd, pts[:, axis])(td) for axis in range(3)]
        )
    else:
        raw = np.column_stack(
            [np.interp(td, dd, pts[:, axis]) for axis in range(3)]
        )

    tree = cKDTree(mesh.centroids)
    projected = np.empty_like(raw)
    for i, point in enumerate(raw):
        projected[i] = project_point_to_mesh(point, mesh, tree=tree)

    half = smooth_window // 2
    smoothed = np.empty_like(projected)
    for i in range(n_samples):
        h = min(half, i, n_samples - 1 - i)
        smoothed[i] = projected[i - h : i + h + 1].mean(axis=0)

    return CurveFit(smoothed, arclength(smoothed))
