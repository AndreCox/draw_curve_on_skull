from datetime import datetime
from pathlib import Path

import numpy as np
from scipy.io import loadmat

from curve_on_skull.export import create_result_dir, save_camera, save_curve_data
from curve_on_skull.geometry import CurveFit


def make_fit():
    points = np.linspace([0.0, 0.0, 0.0], [10.0, 0.0, 0.0], 400)
    s_mm = np.linspace(0.0, 10.0, 400)
    return CurveFit(points=points, s_mm=s_mm)


def test_create_result_dir_uses_timestamp_and_avoids_collision(tmp_path):
    now = datetime(2026, 10, 19, 12, 30, 45)
    first = create_result_dir(tmp_path, now=now)
    second = create_result_dir(tmp_path, now=now)
    assert first.name == "curve_20261019_123045"
    assert second.name == "curve_20261019_123045_1"


def test_save_curve_data_writes_expected_files_and_mat_keys(tmp_path):
    fit = make_fit()
    clicked = np.array([[0.0, 0.0, 0.0], [10.0, 0.0, 0.0]])
    paths = save_curve_data(tmp_path, clicked, fit, "skull.stl")
    assert paths["curve_csv"].read_text().splitlines()[0] == "s_mm,X_mm,Y_mm,Z_mm"
    assert np.loadtxt(paths["clicked_csv"], delimiter=",").shape == (2, 3)
    data = loadmat(paths["mat"])
    for key in ("clicked_points", "burr_hole", "curve_3d", "s_mm", "length_mm", "stl_file"):
        assert key in data
    assert data["curve_3d"].shape == (400, 3)
    assert data["s_mm"].shape == (400, 1)
    assert data["length_mm"].shape == (1, 1)
    assert data["length_mm"][0, 0] == 10.0


def test_save_camera_writes_json(tmp_path):
    path = save_camera(tmp_path, [[1, 2, 3], [4, 5, 6], [0, 0, 1]])
    assert path.name == "camera.json"
    assert "focal_point" in path.read_text()
