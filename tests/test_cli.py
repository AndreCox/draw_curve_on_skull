import subprocess
import sys


def test_cli_help_runs():
    result = subprocess.run(
        [sys.executable, "draw_curve_on_skull.py", "--help"],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0
    assert "skull" in result.stdout.lower()
