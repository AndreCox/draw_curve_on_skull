"""PyQt6 application window, surface picking and command-line entry point."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PyQt6.QtCore import Qt
from PyQt6.QtGui import QCloseEvent, QFont, QKeySequence, QShortcut
from PyQt6.QtWidgets import (
    QApplication,
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QListWidget,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QVBoxLayout,
    QWidget,
)
from vtkmodules.vtkRenderingCore import vtkCellPicker

from .export import create_result_dir, save_camera, save_curve_data
from .geometry import CurveFit, SkullMesh
from .model import (
    CLICK_TOLERANCE_LOGICAL_PX,
    CurveSession,
    Mode,
    device_pixel_tolerance,
    is_click,
)
from .view import SkullView

_PROJECT_ROOT = Path(__file__).resolve().parent.parent
_DEFAULT_RESULTS_ROOT = _PROJECT_ROOT / "results"

MISS_MESSAGE = "Missed the skull — click on the surface."

_INSTRUCTION_TEXT = "Left-drag: rotate · Right-drag: zoom · Wheel: zoom"
_INITIAL_TITLE = 'Rotate the skull, then click "Start Drawing".'
_DRAWING_TITLE = "DRAWING - right-click to finish"


@dataclass(frozen=True)
class PickResult:
    """Outcome of applying one surface pick to the session."""

    changed: bool = False
    message: str = ""
    ended: bool = False


def format_point_row(index: int, point: Sequence[float]) -> str:
    """Format one clicked point the way the sidebar list expects."""
    x, y, z = (float(value) for value in point)
    label = f"{index + 1} (BH)" if index == 0 else str(index + 1)
    return f"{label}: [ {x:.1f} {y:.1f} {z:.1f} ]"


def handle_pick(
    session: CurveSession, picked: np.ndarray | None
) -> PickResult:
    """Apply a left-click surface pick to ``session``.

    ``picked`` is ``None`` when the ray missed the skull; a miss never mutates
    the session. A pending move is completed before the mode is inspected so
    the stale-MOVE edge case from :class:`CurveSession` cannot start a second
    selection with the completion click.
    """
    if picked is None:
        return PickResult(message=MISS_MESSAGE)

    if session.pending_index is not None:
        index = session.complete_move(picked)
        if index is None:
            session.cancel()
            return PickResult(message="Move cancelled.", ended=True)
        return PickResult(
            changed=True, message=f"Point {index + 1} moved.", ended=True
        )

    if session.mode is Mode.MOVE:
        index = session.begin_move(picked)
        if index is None:
            return PickResult(message="No points to move.", ended=True)
        return PickResult(
            message=f"Point {index + 1} selected. Click the new location ..."
        )

    if session.mode is Mode.DRAW:
        index = session.add_point(picked)
        return PickResult(changed=True, message=f"Point {index + 1} added.")

    if session.mode is Mode.DELETE:
        index = session.remove_nearest(picked)
        if index is None:
            return PickResult(message="No points to delete.", ended=True)
        session.cancel()
        return PickResult(
            changed=True, message=f"Point {index + 1} deleted.", ended=True
        )

    return PickResult()


class MainWindow(QMainWindow):
    """Main application window: scene view, sidebar controls and save flow."""

    def __init__(
        self,
        mesh: SkullMesh,
        stl_path: Path,
        results_root: Path,
        parent: QWidget | None = None,
    ) -> None:
        super().__init__(parent)
        self.setWindowTitle("Draw curve on skull")
        self.resize(1350, 850)

        self.session = CurveSession(mesh)
        self.stl_path = Path(stl_path)
        self.results_root = Path(results_root)
        self._left_press_xy: tuple[float, float] | None = None
        self._right_press_xy: tuple[float, float] | None = None
        self._observer_ids: list[int] = []
        self._shortcuts: list[QShortcut] = []

        self.view = SkullView(self)
        self.view.set_mesh(mesh)

        central = QWidget(self)
        layout = QHBoxLayout(central)
        layout.addWidget(self.view, 4)
        layout.addWidget(self._build_sidebar(), 0)
        self.setCentralWidget(central)

        self._picker = vtkCellPicker()
        self._picker.AddPickList(self.view.skull_actor)
        self._picker.PickFromListOn()

        self._wire_observers()
        self._install_shortcuts()
        self._redraw()
        self._set_status("Ready.")

    # ------------------------------------------------------------------
    # Construction helpers
    # ------------------------------------------------------------------
    def _build_sidebar(self) -> QWidget:
        sidebar = QWidget(self)
        sidebar.setFixedWidth(300)
        layout = QVBoxLayout(sidebar)
        layout.setContentsMargins(4, 0, 4, 0)
        layout.setSpacing(8)

        instruction = QLabel(_INSTRUCTION_TEXT)
        instruction.setWordWrap(True)
        instruction.setAlignment(Qt.AlignmentFlag.AlignCenter)
        instruction.setStyleSheet("color: #555555;")
        layout.addWidget(instruction)

        burr_hole = QLabel("First point = burr hole")
        burr_hole.setAlignment(Qt.AlignmentFlag.AlignCenter)
        burr_hole.setStyleSheet("color: #004A91; font-weight: bold;")
        layout.addWidget(burr_hole)

        self.start_button = QPushButton("Start Drawing")
        self.start_button.setStyleSheet("font-weight: bold; padding: 7px;")
        layout.addWidget(self.start_button)

        move_row = QHBoxLayout()
        self.move_button = QPushButton("Move Point")
        self.delete_button = QPushButton("Delete Point")
        move_row.addWidget(self.move_button)
        move_row.addWidget(self.delete_button)
        layout.addLayout(move_row)

        history_row = QHBoxLayout()
        self.undo_button = QPushButton("Undo")
        self.clear_button = QPushButton("Clear All")
        history_row.addWidget(self.undo_button)
        history_row.addWidget(self.clear_button)
        layout.addLayout(history_row)

        self.show_button = QPushButton("Show Curve")
        layout.addWidget(self.show_button)

        self.save_button = QPushButton("Save Curve")
        self.save_button.setStyleSheet(
            "QPushButton { background-color: #4caf50; color: white; "
            "font-weight: bold; padding: 7px; }"
            "QPushButton:disabled { background-color: #bdbdbd; "
            "color: #f0f0f0; }"
        )
        layout.addWidget(self.save_button)

        points_label = QLabel("POINTS")
        points_label.setStyleSheet("font-weight: bold;")
        layout.addWidget(points_label)

        self.points_list = QListWidget()
        self.points_list.setFont(QFont("Monospace", 9))
        self.points_list.setAlternatingRowColors(True)
        layout.addWidget(self.points_list, 1)

        self.status_label = QLabel("Ready.")
        self.status_label.setWordWrap(True)
        self.status_label.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.status_label.setMinimumHeight(46)
        self.status_label.setStyleSheet(
            "background-color: #eef7ee; border: 1px solid #cfe6cf; "
            "padding: 6px;"
        )
        layout.addWidget(self.status_label)

        self.start_button.clicked.connect(self._toggle_drawing)
        self.move_button.clicked.connect(self._start_move)
        self.delete_button.clicked.connect(self._start_delete)
        self.undo_button.clicked.connect(self._undo)
        self.clear_button.clicked.connect(self._clear_all)
        self.show_button.clicked.connect(self.show_curve)
        self.save_button.clicked.connect(self.save_curve)
        return sidebar

    def _wire_observers(self) -> None:
        interactor = self.view.plotter.iren
        if interactor is None:
            raise RuntimeError(
                "The scene has no interactor (plotter.iren is None), so "
                "pointer events cannot be received. Create the view with "
                "off_screen=False."
            )
        self._observer_ids = [
            interactor.add_observer(
                "LeftButtonPressEvent", self._on_left_press
            ),
            interactor.add_observer(
                "LeftButtonReleaseEvent", self._on_left_release
            ),
            interactor.add_observer(
                "RightButtonPressEvent", self._on_right_press
            ),
            interactor.add_observer(
                "RightButtonReleaseEvent", self._on_right_release
            ),
        ]

    def _install_shortcuts(self) -> None:
        bindings = (
            ("Escape", self._cancel),
            ("Z", self._undo),
            ("Return", self.show_curve),
            ("Enter", self.show_curve),
            ("Ctrl+S", self.save_curve),
            ("Delete", self._delete_selected),
        )
        for sequence, slot in bindings:
            shortcut = QShortcut(QKeySequence(sequence), self)
            shortcut.setContext(Qt.ShortcutContext.WindowShortcut)
            shortcut.activated.connect(slot)
            self._shortcuts.append(shortcut)

    # ------------------------------------------------------------------
    # Picking and pointer events
    # ------------------------------------------------------------------
    def _on_left_press(self, *_args: object) -> None:
        self._left_press_xy = self._event_xy()

    def _on_left_release(self, *_args: object) -> None:
        press_xy = self._left_press_xy
        self._left_press_xy = None
        if press_xy is None:
            return
        release_xy = self._event_xy()
        if not is_click(
            press_xy, release_xy, max_distance_px=self._click_tolerance()
        ):
            return
        self._handle_left_click(*release_xy)

    def _on_right_press(self, *_args: object) -> None:
        self._right_press_xy = self._event_xy()

    def _on_right_release(self, *_args: object) -> None:
        press_xy = self._right_press_xy
        self._right_press_xy = None
        if press_xy is None:
            return
        release_xy = self._event_xy()
        if not is_click(
            press_xy, release_xy, max_distance_px=self._click_tolerance()
        ):
            return
        if self.session.mode is Mode.DRAW:
            self._finish_drawing()

    def _click_tolerance(self) -> float:
        """Click tolerance in device pixels for the current display."""
        return device_pixel_tolerance(
            CLICK_TOLERANCE_LOGICAL_PX, self.view.devicePixelRatioF()
        )

    def _event_xy(self) -> tuple[float, float]:
        x, y = self.view.plotter.iren.get_event_position()
        return float(x), float(y)

    def _handle_left_click(self, x: float, y: float) -> None:
        result = handle_pick(self.session, self._pick(x, y))
        if result.message:
            self._set_status(result.message)
        if result.changed:
            self._redraw()
        else:
            self._refresh_buttons()

    def _pick(self, x: float, y: float) -> np.ndarray | None:
        if self.view.skull_actor is None:
            return None
        if not self._picker.Pick(
            x, y, 0.0, self.view.plotter.renderer
        ):
            return None
        actor = self._picker.GetActor()
        if actor is None or not self._is_skull_actor(actor):
            return None
        position = np.asarray(
            self._picker.GetPickPosition(), dtype=np.float64
        )
        if position.shape != (3,) or not np.all(np.isfinite(position)):
            return None
        return position

    def _is_skull_actor(self, actor: object) -> bool:
        skull = self.view.skull_actor
        if actor is skull:
            return True
        if actor is None or skull is None:
            return False
        try:
            return actor.GetAddressAsString("") == skull.GetAddressAsString("")
        except AttributeError:
            return False

    # ------------------------------------------------------------------
    # Sidebar actions
    # ------------------------------------------------------------------
    def _toggle_drawing(self) -> None:
        if self.session.mode is Mode.DRAW:
            self._finish_drawing()
            return
        self.session.start_drawing()
        self._set_status(
            "DRAWING: left-click = add point | right-click = finish | Z = undo"
        )
        self.view.set_title(_DRAWING_TITLE)
        self._refresh_buttons()

    def _finish_drawing(self) -> None:
        self.session.stop_drawing()
        self._set_status(
            'Drawing finished. Press "Show Curve" or "Save Curve".'
        )
        self._refresh_title()
        self._refresh_buttons()

    def _start_move(self) -> None:
        if not self.session.points:
            self._set_status("Add at least one point first.")
            return
        self.session.cancel()
        self.session.mode = Mode.MOVE
        self._set_status("Click near the point to move ...")
        self._refresh_buttons()

    def _start_delete(self) -> None:
        if not self.session.points:
            self._set_status("Add at least one point first.")
            return
        self.session.cancel()
        self.session.mode = Mode.DELETE
        self._set_status("Click near the point to delete ...")
        self._refresh_buttons()

    def _cancel(self) -> None:
        if self.session.mode is Mode.IDLE:
            self._set_status("Ready.")
            return
        self.session.cancel()
        self._set_status("Cancelled.")
        self._refresh_title()
        self._refresh_buttons()

    def _undo(self) -> None:
        if not self.session.undo():
            self._set_status("Nothing to undo.")
            return
        self._cancel_stale_move()
        self._redraw()
        self._set_status("Point removed.")

    def _clear_all(self) -> None:
        self.session.clear()
        self._redraw()
        self._set_status("All points cleared.")

    def _delete_selected(self) -> None:
        row = self.points_list.currentRow()
        if row < 0 or row >= len(self.session.points):
            self._set_status("Select a point in the list to delete.")
            return
        removed = self.session.remove_nearest(self.session.points[row])
        if removed is None:
            self._refresh_points_list()
            self._set_status("No points to delete.")
            return
        self._cancel_stale_move()
        self._redraw()
        self._set_status(f"Point {removed + 1} deleted.")

    def _cancel_stale_move(self) -> None:
        """Leave MOVE mode if undo/delete removed its pending point."""
        if (
            self.session.mode is Mode.MOVE
            and self.session.pending_index is None
        ):
            self.session.cancel()

    # ------------------------------------------------------------------
    # Curve and save flow
    # ------------------------------------------------------------------
    def show_curve(self) -> None:
        """Fit and display the curve through the clicked points."""
        self._fit_and_show_curve()

    def _fit_and_show_curve(self) -> CurveFit | None:
        try:
            fit = self.session.show_curve()
        except ValueError as exc:
            self._set_status(str(exc))
            return None
        self._redraw()
        self._set_status(
            f"Curve: {fit.length_mm:.1f} mm long, {len(fit.points)} points."
        )
        return fit

    def save_curve(self) -> None:
        """Fit, capture screenshots and write all result files."""
        fit = self._fit_and_show_curve()
        if fit is None:
            return

        self._set_status("Saving curve ...")
        try:
            outdir = create_result_dir(self.results_root)
            self.view.save_screenshot(outdir / "fig_curve_on_skull.png")
            self.view.save_curve_only(outdir / "fig_curve_only.png")

            window_path = outdir / "fig_drawing_window.png"
            if not self.grab().save(str(window_path)):
                raise OSError(f"Could not write {window_path}")

            save_curve_data(
                outdir,
                np.asarray(self.session.points, dtype=np.float64),
                fit,
                self.stl_path,
            )
            save_camera(outdir, self.view.camera_position())
        except (OSError, RuntimeError) as exc:
            self._set_status(f"Save failed: {exc}")
            QMessageBox.critical(
                self, "Save failed", f"Could not save the curve:\n{exc}"
            )
            return

        self._set_status(f"Saved to {outdir}")
        QMessageBox.information(
            self, "Curve saved", f"Curve saved to:\n{outdir}"
        )

    # ------------------------------------------------------------------
    # UI refresh helpers
    # ------------------------------------------------------------------
    def _redraw(self) -> None:
        self.view.set_points(self.session.points)
        self.view.set_curve(self.session.fit, self.session.points)
        self._refresh_title()
        self._refresh_points_list()
        self._refresh_buttons()

    def _refresh_title(self) -> None:
        if self.session.mode is Mode.DRAW:
            title = _DRAWING_TITLE
        elif self.session.fit is not None:
            title = f"Curve length = {self.session.fit.length_mm:.1f} mm"
        elif self.session.points:
            count = len(self.session.points)
            suffix = "" if count == 1 else "s"
            title = f"{count} point{suffix}."
        else:
            title = _INITIAL_TITLE
        self.view.set_title(title)

    def _refresh_points_list(self) -> None:
        current = self.points_list.currentRow()
        self.points_list.clear()
        for index, point in enumerate(self.session.points):
            self.points_list.addItem(format_point_row(index, point))
        rows = self.points_list.count()
        if rows and 0 <= current < rows:
            self.points_list.setCurrentRow(current)

    def _refresh_buttons(self) -> None:
        drawing = self.session.mode is Mode.DRAW
        has_points = bool(self.session.points)
        can_show = len(self.session.points) >= 2
        self.start_button.setText(
            "Finish Drawing" if drawing else "Start Drawing"
        )
        self.undo_button.setEnabled(has_points)
        self.clear_button.setEnabled(has_points)
        self.move_button.setEnabled(has_points)
        self.delete_button.setEnabled(has_points)
        self.show_button.setEnabled(can_show)
        self.save_button.setEnabled(can_show)

    def _set_status(self, message: str) -> None:
        self.status_label.setText(message)

    def closeEvent(self, event: QCloseEvent) -> None:
        for observer in self._observer_ids:
            self.view.plotter.iren.remove_observer(observer)
        self._observer_ids.clear()
        super().closeEvent(event)


def parse_args(argv: list[str]) -> argparse.Namespace:
    """Parse command-line arguments."""
    parser = argparse.ArgumentParser(
        description="Draw a curve on a skull STL and save the results."
    )
    parser.add_argument(
        "stl", nargs="?", default=None, help="skull STL file"
    )
    parser.add_argument(
        "--results-root",
        default=str(_DEFAULT_RESULTS_ROOT),
        help="directory for timestamped result folders (default: %(default)s)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    """Launch the application and return the Qt event-loop exit code."""
    args = parse_args(sys.argv[1:] if argv is None else argv)

    app = QApplication.instance()
    if app is None:
        app = QApplication([sys.argv[0]])
    app.setApplicationName("Draw curve on skull")

    stl_path = Path(args.stl) if args.stl else None
    if stl_path is None:
        filename, _ = QFileDialog.getOpenFileName(
            None,
            "Select skull STL",
            str(Path.cwd()),
            "STL files (*.stl);;All files (*)",
        )
        if not filename:
            QMessageBox.warning(None, "No STL selected", "No STL selected.")
            return 1
        stl_path = Path(filename)

    try:
        mesh = SkullMesh.from_stl(stl_path)
    except (OSError, ValueError) as exc:
        QMessageBox.critical(
            None,
            "Failed to load STL",
            f"Could not load {stl_path}:\n{exc}",
        )
        return 1

    window = MainWindow(mesh, stl_path, Path(args.results_root))
    window.show()
    return int(app.exec())
