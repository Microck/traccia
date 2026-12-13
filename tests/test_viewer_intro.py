"""Exercise the exported intro JavaScript against in-memory browser surfaces."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

from traccia.viewer_assets import VIEWER_JS


def test_viewer_intro_runtime(tmp_path: Path) -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is required to exercise the exported viewer JavaScript")
    script = tmp_path / "viewer.js"
    script.write_text(VIEWER_JS)
    harness = Path(__file__).parent / "browser" / "intro-runtime.mjs"

    result = subprocess.run(
        [node, str(harness), str(script)],
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )

    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["tests"] == 3
