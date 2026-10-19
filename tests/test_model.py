import numpy as np
import pytest

from curve_on_skull.geometry import SkullMesh
from curve_on_skull.model import (
    CurveSession,
    Mode,
    device_pixel_tolerance,
    is_click,
    nearest_point_index,
)


def make_session():
    vertices = np.array([
        [0.0, 0.0, 0.0],
        [10.0, 0.0, 0.0],
        [10.0, 10.0, 0.0],
        [0.0, 10.0, 0.0],
    ])
    faces = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.int64)
    return CurveSession(SkullMesh(vertices, faces))


def test_is_click_distinguishes_drag():
    assert is_click((100, 100), (102, 101))
    assert not is_click((100, 100), (140, 100))


def test_device_pixel_tolerance_scales_logical_pixels():
    assert device_pixel_tolerance(4.0, 1.0) == pytest.approx(4.0)
    assert device_pixel_tolerance(4.0, 2.0) == pytest.approx(8.0)
    assert device_pixel_tolerance(4.0, 1.5) == pytest.approx(6.0)


def test_device_pixel_tolerance_keeps_twitch_a_click_on_hidpi():
    tolerance = device_pixel_tolerance(4.0, 2.0)
    press, release = (100.0, 100.0), (107.0, 100.0)
    # 7 device pixels on a dpr=2 display is only 3.5 logical pixels.
    assert is_click(press, release, max_distance_px=tolerance)
    assert not is_click(press, release)


def test_device_pixel_tolerance_rejects_nonpositive_ratio():
    with pytest.raises(ValueError, match="positive"):
        device_pixel_tolerance(4.0, 0.0)


def test_nearest_point_index_returns_none_for_empty():
    assert nearest_point_index([], np.zeros(3)) is None


def test_nearest_point_index_returns_closest():
    points = [
        np.array([1.0, 5.0, 0.0]),
        np.array([5.0, 5.0, 0.0]),
        np.array([9.0, 5.0, 0.0]),
    ]
    assert nearest_point_index(points, np.array([4.0, 5.0, 0.0])) == 1


def test_session_add_undo_clear_and_invalidate_fit():
    session = make_session()
    assert session.fit is None
    assert session.add_point(np.array([1.0, 5.0, 0.0])) == 0
    assert session.add_point(np.array([9.0, 5.0, 0.0])) == 1
    fit = session.show_curve()
    assert fit.length_mm == pytest.approx(8.0, abs=0.05)
    assert session.undo() is True
    assert session.fit is None
    assert session.undo() is True
    assert session.undo() is False
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.clear()
    assert session.points == []
    assert session.fit is None


def test_move_uses_pending_index_then_replaces_point():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    index = session.begin_move(np.array([1.5, 5.0, 0.0]))
    assert index == 0
    assert session.complete_move(np.array([2.0, 5.0, 0.0])) == 0
    assert np.allclose(session.points[0], [2.0, 5.0, 0.0])
    assert session.pending_index is None
    assert session.mode == Mode.IDLE


def test_remove_nearest_and_cancel():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    assert session.remove_nearest(np.array([8.5, 5.0, 0.0])) == 1
    assert len(session.points) == 1
    session.start_drawing()
    session.cancel()
    assert session.mode == Mode.IDLE


def test_show_curve_requires_two_distinct_points():
    session = make_session()
    with pytest.raises(ValueError, match="Need at least 2 distinct points."):
        session.show_curve()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    with pytest.raises(ValueError, match="Need at least 2 distinct points."):
        session.show_curve()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    with pytest.raises(ValueError, match="Need at least 2 distinct points."):
        session.show_curve()


def test_begin_move_without_points_and_complete_move_without_pending():
    session = make_session()
    assert session.begin_move(np.zeros(3)) is None
    assert session.mode == Mode.IDLE
    assert session.complete_move(np.zeros(3)) is None


def test_add_move_and_delete_invalidate_fit():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))

    assert session.show_curve() is not None
    session.add_point(np.array([5.0, 5.0, 0.0]))
    assert session.fit is None

    assert session.show_curve() is not None
    assert session.begin_move(np.array([1.5, 5.0, 0.0])) == 0
    assert session.complete_move(np.array([2.0, 5.0, 0.0])) == 0
    assert session.fit is None

    assert session.show_curve() is not None
    assert session.remove_nearest(np.array([8.5, 5.0, 0.0])) == 1
    assert session.fit is None


def test_stop_drawing_returns_to_idle():
    session = make_session()
    session.start_drawing()
    assert session.mode == Mode.DRAW
    session.stop_drawing()
    assert session.mode == Mode.IDLE
