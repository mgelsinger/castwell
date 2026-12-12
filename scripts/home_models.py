"""Fetch only Castwell's pinned public models, without credentials or extra packages."""
from __future__ import annotations

from contextlib import contextmanager
import hashlib
from http.client import HTTPSConnection, HTTPException
import os
from pathlib import Path
import sys
import time
from urllib.parse import urljoin, urlsplit

if not __package__:  # python scripts/home.py
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from castwell import home


QWEN_URL = ("https://huggingface.co/unsloth/Qwen3.8-27B-GGUF/resolve/"
            "2c80088ea5e6033bed6a180e28a6573d98e8c0cf/Qwen3.8-27B-Q4_K_M.gguf")
WHISPER_URL = ("https://huggingface.co/Systran/faster-whisper-large-v3/resolve/"
               "edaa852ec7e145841d8ffdb056a99866b5f0a478/")
SIZES = {
    home.GGUF: 17_106_775_008,
    f"{home.SPEECH}/model.bin": 3_087_284_237,
    f"{home.SPEECH}/config.json": 2_394,
    f"{home.SPEECH}/preprocessor_config.json": 340,
    f"{home.SPEECH}/tokenizer.json": 2_480_617,
    f"{home.SPEECH}/vocabulary.json": 1_068_114,
}
CHUNK = 4 * 1024**2


@contextmanager
def _response(url, offset):
    # Direct TLS bypasses netrc, inherited HTTP proxies, cookies and API tokens.
    headers = {"User-Agent": "Castwell-home-setup/1", "Accept-Encoding": "identity"}
    if offset:
        headers["Range"] = f"bytes={offset}-"
    for _ in range(6):
        site = urlsplit(url)
        host = site.hostname or ""
        if (site.scheme != "https" or site.port not in (None, 443) or site.username is not None
                or site.fragment or "\\" in url or any(c.isspace() for c in url)
                or not (host == "huggingface.co" or host.endswith((".huggingface.co", ".hf.co")))):
            raise RuntimeError("Refused a model redirect outside Hugging Face HTTPS.")
        connection = HTTPSConnection(host, timeout=90)
        try:
            connection.request("GET", site.path + ("?" + site.query if site.query else ""), headers=headers)
            with connection.getresponse() as response:
                if response.status in (301, 302, 303, 307, 308):
                    location = response.getheader("Location")
                    if not location:
                        raise RuntimeError("Model redirect has no destination.")
                    url = urljoin(url, location)
                    continue
                if response.status not in (200, 206):
                    raise RuntimeError(f"Public model server returned HTTP {response.status}. Retry setup later.")
                yield response
                return
        finally:
            connection.close()
    raise RuntimeError("Too many public model redirects.")


def _digest(stream):
    stream.seek(0)
    digest = hashlib.sha256()
    for chunk in iter(lambda: stream.read(CHUNK), b""):
        digest.update(chunk)
    return digest.hexdigest()


def _transfer(stream, url, size, offset):
    with _response(url, offset) as response:
        if response.status == 200:
            offset = 0  # Some small metadata endpoints ignore Range.
            if response.getheader("Content-Range") is not None:
                raise RuntimeError("Unexpected range on a complete response.")
        elif response.getheader("Content-Range") != f"bytes {offset}-{size - 1}/{size}":
            raise RuntimeError("The model server returned the wrong byte range.")
        if (response.getheader("Content-Length") not in (None, str(size - offset))
                or response.getheader("Content-Encoding", "identity").lower() != "identity"):
            raise RuntimeError("Unexpected model size or encoding.")
        if not offset:
            stream.truncate(0)
        received, last = offset, time.monotonic()
        while chunk := response.read(min(CHUNK, size - received + 1)):
            received += len(chunk)
            if received > size:
                raise RuntimeError("Public model response exceeds its pinned size.")
            stream.write(chunk)
            if time.monotonic() - last >= 15:
                print(f"  {received:,} of {size:,} bytes downloaded", flush=True)
                last = time.monotonic()
        if received != size:
            raise RuntimeError("Incomplete model transfer. Run setup again to resume.")
        stream.flush()
        os.fsync(stream.fileno())
        return offset


def _lock(stream):
    # Held by the OS until close, so crashes cannot leave a stale lock.
    stream.seek(0)
    try:
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        raise RuntimeError("Cannot lock the partial model. Check for another setup process.") from None


def _partial(path):
    return path.with_name(path.name + ".castwell-partial")


def _download(path, url, size, expected):
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = _partial(path)
    if partial.is_symlink() or (partial.exists() and not partial.is_file()):
        raise ValueError(f"Expected a regular partial file at {partial}")
    with partial.open("a+b") as stream:
        _lock(stream)
        info = os.fstat(stream.fileno())
        if info.st_nlink != 1 or not os.path.samestat(info, partial.lstat()) or path.exists():
            raise RuntimeError("Model paths changed or are shared. Check the files and retry setup.")
        offset = info.st_size
        if offset != size or _digest(stream) != expected:
            offset = offset if offset < size else 0
            print(f"Downloading {path.name} from byte {offset:,} of {size:,}", flush=True)
            for attempt in range(2):
                resumed = _transfer(stream, url, size, offset)
                if _digest(stream) == expected:
                    break
                if not resumed or attempt:
                    raise RuntimeError(f"Checksum mismatch for {path.name}. No model was installed.")
                print("Partial data did not match. Retrying once from the beginning.", flush=True)
                offset = 0
        # Publish verified bytes atomically, without replacing a competing file.
        os.link(partial, path)
    partial.unlink()


def ensure_models(gguf: Path, whisper: Path) -> None:
    """Verify existing files first, then download only missing files."""
    missing = []
    destinations = set()
    for name, expected in home.FILES.items():
        classifier = name == home.GGUF
        path = gguf if classifier else whisper / Path(name).name
        size = SIZES[name]
        if path.is_symlink() or (path.exists() and not path.is_file()):
            raise ValueError(f"Expected a regular model file at {path}")
        reserved = {path.resolve(), _partial(path).resolve()}
        if len(reserved) != 2 or destinations.intersection(reserved):
            raise ValueError("Choose separate classifier and speech model paths.")
        destinations.update(reserved)
        if not path.exists():
            url = QWEN_URL if classifier else WHISPER_URL + path.name
            missing.append((path, url, size, expected))
            continue
        print(f"Checking {path.name}", flush=True)
        with path.open("rb") as stream:
            if path.stat().st_size != size or _digest(stream) != expected:
                raise ValueError(f"Wrong size or SHA256 for {path}. Existing file left unchanged.")
    for path, url, size, expected in missing:
        try:
            _download(path, url, size, expected)
        except (OSError, HTTPException, ValueError) as exc:
            # Signed redirect URLs and transport internals must stay private.
            raise RuntimeError(f"Could not prepare {path.name} ({type(exc).__name__}). "
                               "Check disk space, hard-link support and HTTPS access, then retry setup.") from None
