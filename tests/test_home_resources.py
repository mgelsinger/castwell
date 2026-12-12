import io
from unittest.mock import Mock

import pytest

from castwell import home_resources as resources


@pytest.mark.parametrize("quota,memory,expected", [
    ("max 100000", "max", ("none", "none")),
    ("250000 100000", "8589934592", ("2.5 CPUs", "8.0 GiB")),
    (None, None, ("unknown", "unknown")),
])
def test_container_limits(tmp_path, monkeypatch, quota, memory, expected):
    monkeypatch.setattr(resources.os, "sched_getaffinity", lambda _: set(range(24)), raising=False)
    if quota:
        (tmp_path / "cpu.max").write_text(quota)
        (tmp_path / "memory.max").write_text(memory)
    info = tmp_path / "meminfo"
    info.write_text("MemTotal:    65746944 kB\n")
    cpu, ram = resources.limits(tmp_path, info).splitlines()
    assert "24" in cpu and cpu.endswith(expected[0])
    assert "62.7 GiB" in ram and ram.endswith(expected[1])


def test_status_does_not_wake_classifier(monkeypatch):
    opener = Mock()
    opener.open.return_value = io.BytesIO(b'{"is_sleeping":true}')
    monkeypatch.setattr(resources, "build_opener", lambda *_: opener)
    assert resources.classifier_state() == "sleeping"
    opener.open.assert_called_once_with("http://127.0.0.1:8089/props", timeout=2)
    opener.open.side_effect = TimeoutError
    assert resources.classifier_state() == "unavailable"
