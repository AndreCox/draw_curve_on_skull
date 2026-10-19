import os
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("PYVISTA_OFF_SCREEN", "true")

from curve_on_skull.app import (  # noqa: E402
    MISS_MESSAGE,
    MainWindow,
    format_point_row,
    handle_pick,
    parse_args,
)
from curve_on_skull.geometry import SkullMesh  # noqa: E402
from curve_on_skull.model import CurveSession, Mode  # noqa: E402


def make_session() -> CurveSession:
    vertices = np.array(
        [
            [0.0, 0.0, 0.0],
            [10.0, 0.0, 0.0],
            [10.0, 10.0, 0.0],
            [0.0, 10.0, 0.0],
        ]
    )
    faces = np.array([[0, 1, 2], [0, 2, 3]], dtype=np.int64)
    return CurveSession(SkullMesh(vertices, faces))


def test_parse_args_accepts_stl_and_results_root(tmp_path):
    args = parse_args(["skull.stl", "--results-root", str(tmp_path)])
    assert args.stl == "skull.stl"
    assert args.results_root == str(tmp_path)


def test_parse_args_defaults_results_root():
    args = parse_args([])
    assert args.stl is None
    assert Path(args.results_root).name == "results"


def test_format_point_row_marks_the_burr_hole():
    point = np.array([1.25, -2.0, 3.0])
    assert format_point_row(0, point) == "1 (BH): [ 1.2 -2.0 3.0 ]"
    assert format_point_row(1, point) == "2: [ 1.2 -2.0 3.0 ]"


def test_missed_pick_does_not_mutate_session():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    fit = session.show_curve()
    session.start_drawing()
    before = [point.copy() for point in session.points]

    result = handle_pick(session, None)

    assert result.message == MISS_MESSAGE
    assert result.changed is False
    assert result.ended is False
    assert session.mode is Mode.DRAW
    assert len(session.points) == len(before)
    for current, expected in zip(session.points, before):
        np.testing.assert_allclose(current, expected)
    assert session.fit is fit
    assert session.pending_index is None


def test_missed_pick_keeps_pending_move():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    assert session.begin_move(np.array([1.5, 5.0, 0.0])) == 0

    result = handle_pick(session, None)

    assert result.message == MISS_MESSAGE
    assert result.changed is False
    assert session.mode is Mode.MOVE
    assert session.pending_index == 0


def test_pending_move_is_completed_before_mode_is_examined():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    assert session.begin_move(np.array([1.5, 5.0, 0.0])) == 0
    # Simulate the known Task 3 stale mode: pending index is authoritative.
    session.mode = Mode.IDLE

    result = handle_pick(session, np.array([2.0, 5.0, 0.0]))

    assert result.changed is True
    assert result.ended is True
    assert result.message == "Point 1 moved."
    np.testing.assert_allclose(session.points[0], [2.0, 5.0, 0.0])
    assert session.pending_index is None
    assert session.mode is Mode.IDLE


def test_delete_mode_removes_nearest_and_returns_to_idle():
    session = make_session()
    session.add_point(np.array([1.0, 5.0, 0.0]))
    session.add_point(np.array([9.0, 5.0, 0.0]))
    session.mode = Mode.DELETE

    result = handle_pick(session, np.array([8.5, 5.0, 0.0]))

    assert result.changed is True
    assert result.ended is True
    assert result.message == "Point 2 deleted."
    assert len(session.points) == 1
    assert session.mode is Mode.IDLE


def test_draw_mode_add_branch_appends_picked_points():
    session = make_session()
    session.start_drawing()

    first = handle_pick(session, np.array([2.0, 5.0, 0.0]))
    second = handle_pick(session, np.array([4.0, 5.0, 0.0]))

    assert first.changed is True
    assert first.ended is False
    assert first.message == "Point 1 added."
    assert second.changed is True
    assert second.ended is False
    assert second.message == "Point 2 added."
    assert session.mode is Mode.DRAW
    assert len(session.points) == 2
    np.testing.assert_allclose(session.points[0], [2.0, 5.0, 0.0])
    np.testing.assert_allclose(session.points[1], [4.0, 5.0, 0.0])


def test_wire_observers_requires_an_interactor():
    window = SimpleNamespace(
        view=SimpleNamespace(plotter=SimpleNamespace(iren=None))
    )

    with pytest.raises(RuntimeError, match="interactor"):
        MainWindow._wire_observers(window)


def test_main_window_wires_pointers_with_off_screen_env(tmp_path):
    pytest.importorskip("PyQt6")
    from PyQt6.QtWidgets import QApplication

    app = QApplication.instance() or QApplication([])  # noqa: F841

    session = make_session()
    window = MainWindow(
        session.mesh, tmp_path / "skull.stl", tmp_path / "results"
    )
    try:
        # PYVISTA_OFF_SCREEN is set to "true" for the whole test session and
        # used to leave plotter.iren as None, crashing MainWindow startup.
        assert window.view.plotter.iren is not None
        assert len(window._observer_ids) == 4
    finally:
        window.close()
