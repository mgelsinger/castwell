"""Offline checks for anonymous, resumable downloads using tiny model stand-ins."""
import hashlib
import io
import os
from pathlib import Path
from types import SimpleNamespace

import pytest

from castwell import home
from scripts import home_models as models


class Reply(io.BytesIO):
    def __init__(self, data=b"", status=200, **headers):
        super().__init__(data)
        self.status = status
        self.headers = headers

    def getheader(self, name, default=None):
        return self.headers.get(name, default)


@pytest.fixture
def setup(tmp_path, monkeypatch):
    calls, replies = [], []

    class HTTPS:
        def __init__(self, host, timeout):
            self.host = host
            assert 0 < timeout <= 120

        def request(self, method, path, headers):
            assert method == "GET"
            calls.append((self.host, path, headers))

        def getresponse(self):
            assert replies, "Unexpected HTTP request"
            return replies.pop(0)

        def close(self):
            pass

    monkeypatch.setattr(models, "HTTPSConnection", HTTPS)
    data = {name: ("sample " + name).encode() for name in home.FILES}
    monkeypatch.setattr(home, "FILES", {key: hashlib.sha256(blob).hexdigest() for key, blob in data.items()})
    monkeypatch.setattr(models, "SIZES", {key: len(blob) for key, blob in data.items()})
    gguf = tmp_path / "cache" / "custom.gguf"
    whisper = tmp_path / "speech"
    whisper.mkdir()
    for name, blob in data.items():
        if name != home.GGUF:
            (whisper / Path(name).name).write_bytes(blob)
    return SimpleNamespace(gguf=gguf, whisper=whisper, data=data[home.GGUF],
                           partial=gguf.with_name(gguf.name + ".castwell-partial"),
                           run=lambda: models.ensure_models(gguf, whisper), calls=calls, replies=replies)


def test_complete_manifest():
    assert models.SIZES.keys() == home.FILES.keys()
    assert sum(models.SIZES.values()) == 20_197_610_710
    assert models.QWEN_URL.endswith("/2c80088ea5e6033bed6a180e28a6573d98e8c0cf/Qwen3.8-27B-Q4_K_M.gguf")
    assert models.WHISPER_URL.endswith("/edaa852ec7e145841d8ffdb056a99866b5f0a478/")


def test_anonymous_redirects_subset_download_and_offline_reuse(setup, monkeypatch):
    for key in ("HF_TOKEN", "CASTWELL_AI_KEY", "HTTPS_PROXY"):
        monkeypatch.setenv(key, "secret")
    config = setup.whisper / "config.json"
    blob = config.read_bytes()
    config.unlink()
    setup.replies.extend([Reply(status=302, Location="https://us.aws.cdn.hf.co/test?signed=1"),
                          Reply(setup.data), Reply(status=307, Location="/api/cache/file"), Reply(blob)])
    setup.run()
    setup.run()
    assert setup.gguf.read_bytes() == setup.data and config.read_bytes() == blob
    assert [call[:2] for call in setup.calls] == [
        ("huggingface.co", models.urlsplit(models.QWEN_URL).path),
        ("us.aws.cdn.hf.co", "/test?signed=1"),
        ("huggingface.co", models.urlsplit(models.WHISPER_URL).path + "config.json"),
        ("huggingface.co", "/api/cache/file"),
    ]
    assert all(set(headers) == {"User-Agent", "Accept-Encoding"} for _, _, headers in setup.calls)
    assert "secret" not in str(setup.calls)
    assert not setup.partial.exists()


def test_refuse_bad_final_file_before_any_download(setup):
    destination = setup.whisper / "vocabulary.json"
    bad = b"x" * destination.stat().st_size
    destination.write_bytes(bad)
    with pytest.raises(ValueError, match="SHA256"):
        setup.run()
    assert not setup.calls and destination.read_bytes() == bad


def test_custom_destination_cannot_collide_with_any_speech_file(setup):
    with pytest.raises(ValueError, match="separate"):
        models.ensure_models(setup.whisper / "model.bin.castwell-partial", setup.whisper)
    assert not setup.calls


def test_short_download_resumes_correct_range_and_checks_complete_file(setup):
    size = len(setup.data)
    setup.replies.extend([Reply(setup.data[:4]), Reply(setup.data[4:], 206, **{
        "Content-Range": f"bytes 4-{size - 1}/{size}", "Content-Length": str(size - 4)})])
    with pytest.raises(RuntimeError, match="resume"):
        setup.run()
    assert not setup.gguf.exists() and setup.partial.read_bytes() == setup.data[:4]
    setup.run()
    assert setup.calls[1][2]["Range"] == "bytes=4-"
    assert setup.gguf.read_bytes() == setup.data


def test_range_ignored_restarts_without_appending(setup):
    setup.gguf.parent.mkdir()
    setup.partial.write_bytes(b"prefix")
    setup.replies.append(Reply(setup.data))
    setup.run()
    assert setup.calls[0][2]["Range"] == "bytes=6-"
    assert setup.gguf.read_bytes() == setup.data


def test_broken_partial_restarts_once_after_checksum_mismatch(setup):
    size = len(setup.data)
    setup.gguf.parent.mkdir()
    setup.partial.write_bytes(b"bad")
    setup.replies.extend([Reply(setup.data[3:], 206, **{"Content-Range": f"bytes 3-{size - 1}/{size}"}),
                          Reply(setup.data)])
    setup.run()
    assert "Range" not in setup.calls[1][2]
    assert setup.gguf.read_bytes() == setup.data


def test_verified_complete_partial_is_published_without_network(setup):
    setup.gguf.parent.mkdir()
    setup.partial.write_bytes(setup.data)
    setup.run()
    assert not setup.calls and setup.gguf.read_bytes() == setup.data


@pytest.mark.parametrize("reply", [
    Reply(b"xx", 206, **{"Content-Range": "bytes 0-1/9"}),
    Reply(**{"Content-Length": "4000000"}),
    Reply(**{"Content-Encoding": "gzip"}),
    Reply(status=403),
])
def test_bad_server_response_preserves_partial_and_never_publishes(setup, reply):
    setup.gguf.parent.mkdir()
    setup.partial.write_bytes(b"abc")
    setup.replies.append(reply)
    with pytest.raises(RuntimeError):
        setup.run()
    assert setup.partial.read_bytes() == b"abc" and not setup.gguf.exists()


def test_wrong_bytes_and_excess_data_fail_before_publication(setup):
    setup.replies.extend([Reply(b"x" * len(setup.data)), Reply(setup.data + b"x")])
    with pytest.raises(RuntimeError, match="Checksum mismatch"):
        setup.run()
    with pytest.raises(RuntimeError, match="exceeds"):
        setup.run()
    assert not setup.gguf.exists()


@pytest.mark.parametrize("url", ["http://huggingface.co/file", "https://huggingface.co.invalid/",
                                  "https://customer@cdn.hf.co/", "https://huggingface.co:4443/"])
def test_untrusted_redirect_is_never_followed(setup, url):
    setup.replies.append(Reply(status=302, Location=url + "?token=private"))
    with pytest.raises(RuntimeError, match="redirect") as error:
        setup.run()
    assert len(setup.calls) == 1 and "private" not in str(error.value)
    assert not setup.gguf.exists()


def test_partial_hard_link_cannot_overwrite_another_file(setup):
    setup.gguf.parent.mkdir()
    victim = setup.whisper / "config.json"
    original = victim.read_bytes()
    os.link(victim, setup.partial)
    with pytest.raises(RuntimeError, match="shared"):
        setup.run()
    assert not setup.calls and victim.read_bytes() == original


def test_concurrent_publisher_keeps_its_file(setup, monkeypatch):
    link = os.link

    def race(partial, destination):
        destination.write_bytes(b"other")
        link(partial, destination)

    monkeypatch.setattr(os, "link", race)
    setup.replies.append(Reply(setup.data))
    with pytest.raises(RuntimeError, match="FileExistsError"):
        setup.run()
    assert setup.gguf.read_bytes() == b"other" and setup.partial.read_bytes() == setup.data
