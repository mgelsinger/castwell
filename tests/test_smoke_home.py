"""Check the home source download without a network, GPU or library."""
from io import BytesIO
from pathlib import Path
import stat
from types import SimpleNamespace
import wave
import zipfile

import pytest

from scripts import smoke_home as smoke


def archive(files):
    data = BytesIO()
    with zipfile.ZipFile(data, "w") as output:
        for name, payload in files.items():
            output.writestr(name, payload)
    return data.getvalue()


@pytest.fixture(scope="module")
def source():
    root = Path(__file__).resolve().parents[1]
    return {name: (root / name).read_bytes() for name in smoke.REQUIRED_SOURCE}


def test_source_includes_real_build_inputs_and_allows_additional_modules_and_docs(source):
    files = {**source, "scripts/new_tool.py": b"pass", "castwell/feeds.py": b"pass",
             "docs/evaluations/example.md": b"# Report"}
    assert smoke.check_source_zip(archive({**files, "castwell/": b"", "docs/evaluations/": b""})) == len(files)


def test_local_documentation_link_targets_must_ship_in_the_archive(source):
    files = {**source, "docs/example.md": b"[details](evaluations/missing.json)"}
    with pytest.raises(smoke.SmokeFailure, match="documentation link"):
        smoke.check_source_zip(archive(files))


@pytest.mark.parametrize("name", [
    "compose.yaml", ".dockerignore", "scripts/home_models.py", "packaging/docker-requirements.lock",
    "packaging/Caddyfile", "castwell/home_runtime.py", "castwell/static/app.js", "docs/media/castwell-tour.gif",
    "docs/images/suite-batches.png", "README.md", "LICENSE",
])
def test_missing_rebuild_input_fails(source, name):
    files = dict(source)
    del files[name]
    with pytest.raises(smoke.SmokeFailure, match="Incomplete"):
        smoke.check_source_zip(archive(files))


@pytest.mark.parametrize("name", [
    "login", "server.json", ".env", ".local/password.txt", "packaging/root.key", "castwell/credentials.py",
    "scripts/private_config.py", "docs/images/personal.png", "docs/media/original.mp3", "data/library.sqlite3",
    "weights/model.gguf", "castwell/desktop.py", "castwell/__main__.py", "outside.py", "docs/../README.md",
    "/scripts/home.py", "castwell/APP.py", "unexpected/",
])
def test_private_unexpected_and_ambiguous_paths_fail_without_echoing_them(source, name):
    with pytest.raises(smoke.SmokeFailure) as error:
        smoke.check_source_zip(archive({name: b"" if name.endswith("/") else b"private", **source}))
    assert name not in str(error.value)


@pytest.mark.parametrize(("name", "payload"), [
    ("docs/home.md", b"-----BEGIN PRIVATE KEY-----"),
    ("castwell/static/app.js", b"apikey_" + b"a" * 32),
    ("scripts/home.py", b"castwell $2a$14$" + b"b" * 53),
    ("LICENSE", b"placeholder"), ("castwell/app.py", b"# TODO"),
    ("docs/media/castwell-tour.mp4", b"missing video"), ("Dockerfile", b""),
])
def test_embedded_credentials_and_placeholders_fail(source, name, payload):
    with pytest.raises(smoke.SmokeFailure) as error:
        smoke.check_source_zip(archive({**source, name: payload}))
    assert not payload or payload.decode() not in str(error.value)


def test_invalid_zip_and_symlink_fail(source):
    with pytest.raises(smoke.SmokeFailure, match="corrupt"):
        smoke.check_source_zip(b"<html>please log in</html>")
    link = zipfile.ZipInfo("castwell/link.py")
    link.external_attr = (stat.S_IFLNK | 0o777) << 16
    with pytest.raises(smoke.SmokeFailure, match="Unsafe"):
        smoke.check_source_zip(archive({**source, link: b"../login"}))


@pytest.mark.parametrize("anonymous_status", [200, 401])
def test_source_must_be_private_and_valid_before_upload(tmp_path, monkeypatch, anonymous_status):
    args = SimpleNamespace(url="https://example.invalid", ca=tmp_path / "test.crt",
                           password_file=tmp_path / "test.txt", audio=tmp_path / "test.wav")
    args.ca.touch()
    args.password_file.write_text("fake-password", encoding="ascii")
    with wave.open(str(args.audio), "wb") as clip:
        clip.setparams((1, 1, 8000, 0, "NONE", ""))
        clip.writeframes(bytes(20 * 8000))
    downloads = []

    def fake_request(self, method, url, **kwargs):
        assert method == "GET" and kwargs["allow_redirects"] is False
        if url == args.url + smoke.SOURCE_URL:
            downloads.append(bool(self.auth))
            return SimpleNamespace(status_code=200 if self.auth else anonymous_status, content=b"invalid")
        if not self.auth:
            return SimpleNamespace(status_code=401)
        assert url == args.url + "/"
        return SimpleNamespace(status_code=200, text="Castwell " + smoke.SOURCE_URL)

    monkeypatch.setattr(smoke.requests.Session, "request", fake_request)
    with pytest.raises(smoke.SmokeFailure, match="corrupt" if anonymous_status == 401 else "expected 401"):
        smoke.run(args)
    assert downloads == ([False, True] if anonymous_status == 401 else [False])
