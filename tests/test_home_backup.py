"""Offline stopped-volume backup tests. Nothing contacts a Docker engine."""
from __future__ import annotations

import hashlib
import io
import os
from pathlib import Path
import sqlite3
import stat
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import Mock
import zipfile

import pytest

from castwell.library import Library
from scripts import home_backup as backup


@pytest.fixture
def case(tmp_path, monkeypatch):
    if os.name == "nt":
        # The actual helper container is always Linux.
        monkeypatch.setitem(sys.modules, "fcntl", SimpleNamespace(LOCK_NB=1, LOCK_SH=2, flock=Mock()))
    monkeypatch.setattr(backup, "ROOT", tmp_path / "project")
    (backup.ROOT / ".local").mkdir(parents=True)
    volume = tmp_path / "volume"
    library = Library(volume)
    (volume / "runtime").mkdir()
    (volume / "runtime/backend.lock").write_bytes(b"0")
    (volume / "runtime/backend-owner.json").write_bytes(b"demo owner")
    library.import_entries([{"id": "example", "title": "Test", "podcast": "Show", "duration": 12}])
    episode = library.directory("example")
    (episode / "original.wav").write_bytes(b"audio fixture")
    (episode / "cleaned.mp3").write_bytes(b"second fixture")
    (episode / "fast-analysis.json").write_bytes(b"{}")
    library.update("example", audio="/data/episodes/example/original.wav",
                   cleaned="/data/episodes/example/cleaned.mp3", position=4.5)
    for name in ("runtime/login", "password.txt", "private.key"):
        (volume / name).write_text("must be excluded")
    destination = tmp_path / "private backup.zip"
    monkeypatch.setattr(backup, "_stopped", Mock())
    monkeypatch.setattr(backup.subprocess, "run", Mock(side_effect=AssertionError("Unexpected live command")))
    monkeypatch.setattr(backup.subprocess, "check_output", Mock(side_effect=AssertionError("Unexpected inspection")))
    monkeypatch.setattr(backup, "_private_workspace", Mock())
    return SimpleNamespace(volume=volume, destination=destination)


def fake_run(case, monkeypatch):
    def stream(command, *, input, stdout, check):
        assert input == Path(backup.__file__).read_bytes() and check is True
        backup._archive(case.volume, stdout)

    runner = Mock(side_effect=stream)
    monkeypatch.setattr(backup.subprocess, "run", runner)
    return runner


def test_backup_streams_only_library_with_no_new_persistent_volumes(case, monkeypatch, capsys):
    runner = fake_run(case, monkeypatch)
    backup.backup_library(case.destination)
    command = runner.call_args.args[0]
    assert command[:3] == ["docker", "run", "--rm"]
    assert {"--read-only", "--pull=never", "--no-healthcheck", "--cap-drop=ALL"} <= set(command)
    assert command[command.index("--network") + 1] == "none"
    assert command[command.index("--user") + 1] == "10001:10001"
    assert command[command.index("--tmpfs") + 1].startswith("/models:ro")
    assert command.count("--mount") == 1
    assert command[command.index("--mount") + 1] == (
        "type=volume,source=castwell-home_library,target=/data,readonly,volume-nocopy")
    assert "--gpus" not in command and "NVIDIA_VISIBLE_DEVICES=void" in command
    assert command[command.index("--entrypoint") + 1:] == ["python", "castwell:home", "-I", "-B", "-", "--archive"]
    assert backup._stopped.call_count == 2
    with zipfile.ZipFile(case.destination) as archive:
        assert set(archive.namelist()) == {"library.sqlite3", "episodes/example/original.wav",
                                          "episodes/example/cleaned.mp3", "episodes/example/fast-analysis.json"}
        assert archive.read("episodes/example/original.wav") == b"audio fixture"
    if os.name != "nt":
        assert stat.S_IMODE(case.destination.stat().st_mode) == 0o600
    output = capsys.readouterr().out
    assert "Episodes  1" in output
    assert hashlib.sha256(case.destination.read_bytes()).hexdigest() in output
    assert "must be excluded" not in output
    assert not list(case.destination.parent.glob(".castwell-backup-*"))


def test_streaming_zip_preserves_uncheckpointed_wal(case, tmp_path):
    class Pipe(io.BytesIO):
        def seek(self, *args):
            raise io.UnsupportedOperation("Not a seekable output")

    db = sqlite3.connect(case.volume / "library.sqlite3")
    try:
        db.execute("INSERT INTO episodes(id,metadata) VALUES('extra','{}')")
        db.commit()
        stream = Pipe()
        backup._archive(case.volume, stream)
        assert backup._verify(io.BytesIO(stream.getvalue()), tmp_path) == 2
    finally:
        db.close()


@pytest.mark.parametrize("result", ["", "another-volume", "active"])
def test_refuse_wrong_missing_or_busy_volume(result, monkeypatch):
    inspect = Mock(side_effect=([backup.VOLUME, "running-id"] if result == "active" else [result]))
    monkeypatch.setattr(backup.subprocess, "check_output", inspect)
    with pytest.raises(RuntimeError):
        backup._stopped()
    assert inspect.call_args_list[0].args[0][:3] == ["docker", "volume", "inspect"]
    if result == "active":
        assert "volume=" + backup.VOLUME in inspect.call_args.args[0]


def test_reject_unsafe_destination_before_export(case):
    case.destination.write_bytes(b"keep me")
    for path in (case.destination, backup.ROOT / "backup.zip", backup.ROOT / ".local" / "../visible.zip",
                 case.destination.with_suffix(".txt")):
        with pytest.raises(ValueError):
            backup.backup_library(path)
    backup._stopped.assert_not_called()
    assert case.destination.read_bytes() == b"keep me"


def test_private_project_output_is_allowed(case, monkeypatch):
    fake_run(case, monkeypatch)
    destination = backup.ROOT / ".local" / "backup.zip"
    backup.backup_library(destination)
    assert zipfile.is_zipfile(destination)


def test_live_backend_lock_prevents_reading(case, monkeypatch):
    import fcntl

    locked = Mock(side_effect=BlockingIOError)
    monkeypatch.setattr(fcntl, "flock", locked)
    stream = io.BytesIO()
    with pytest.raises(BlockingIOError):
        backup._archive(case.volume, stream)
    assert stream.getvalue() == b""
    assert locked.call_args.args[1] == fcntl.LOCK_SH | fcntl.LOCK_NB


def test_rechecks_stopped_state_before_publishing(case, monkeypatch):
    fake_run(case, monkeypatch)
    backup._stopped.side_effect = [None, RuntimeError("volume busy")]
    with pytest.raises(RuntimeError, match="busy"):
        backup.backup_library(case.destination)
    assert not case.destination.exists()


@pytest.mark.parametrize("damage", ["bad_db", "wrong_schema", "bad_crc", "truncated", "traversal", "link"])
def test_verification_failure_never_publishes_archive(case, monkeypatch, damage):
    def export(destination):
        with destination.open("wb") as data:
            backup._archive(case.volume, data)
        if damage in ("bad_db", "wrong_schema"):
            with zipfile.ZipFile(destination, "w") as archive:
                info = zipfile.ZipInfo(backup.DATABASE)
                info.external_attr = (stat.S_IFREG | 0o600) << 16
                archive.writestr(info, b"not SQLite" if damage == "bad_db" else b"")
        if damage in ("bad_crc", "truncated"):
            blob = destination.read_bytes()
            destination.write_bytes(blob[:40] if damage == "truncated" else blob.replace(b"audio fixture", b"audio changed"))
        if damage in ("traversal", "link"):
            with zipfile.ZipFile(destination, "a") as archive:
                info = zipfile.ZipInfo("episodes/../private" if damage == "traversal" else "episodes/link")
                info.external_attr = ((stat.S_IFREG if damage == "traversal" else stat.S_IFLNK) | 0o600) << 16
                archive.writestr(info, b"unsafe")

    monkeypatch.setattr(backup, "_stream", export)
    with pytest.raises((RuntimeError, ValueError)):
        backup.backup_library(case.destination)
    assert not case.destination.exists()
    assert not list(case.destination.parent.glob(".castwell-backup-*"))


def test_racing_file_is_preserved(case, monkeypatch):
    fake_run(case, monkeypatch)
    link = os.link

    def compete(source, destination):
        destination.write_bytes(b"other file")
        link(source, destination)

    monkeypatch.setattr(os, "link", compete)
    with pytest.raises(FileExistsError):
        backup.backup_library(case.destination)
    assert case.destination.read_bytes() == b"other file"


def test_failed_docker_export_removes_partial_archive(case, monkeypatch):
    runner = Mock(side_effect=subprocess.CalledProcessError(1, "docker"))
    monkeypatch.setattr(backup.subprocess, "run", runner)
    with pytest.raises(subprocess.CalledProcessError):
        backup.backup_library(case.destination)
    assert not case.destination.exists()
    assert not list(case.destination.parent.glob(".castwell-backup-*"))
