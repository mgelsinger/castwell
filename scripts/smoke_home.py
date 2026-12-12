"""Exercise a disposable, empty Castwell home instance with one real CUDA job.

The uploaded clip and a deliberate one-second test edit remain in the test
library. This checks workflow and transport. Ad accuracy needs separate review.
"""
from __future__ import annotations

import argparse
from io import BytesIO
import json
from pathlib import Path
import posixpath
import re
import stat
import time
from urllib.parse import urlsplit
import wave
from xml.etree import ElementTree as ET
import zipfile
import zlib

import requests


class SmokeFailure(Exception):
    pass


def check(condition, message):
    if not condition:
        raise SmokeFailure(message)


SOURCE_URL = "/static/castwell-source.zip"
REQUIRED_SOURCE = {
    "README.md", "LICENSE", "NOTICE", "pyproject.toml", "Dockerfile", ".dockerignore",
    "compose.yaml", "compose.home.yaml", "packaging/Caddyfile", "packaging/docker-requirements.lock",
    "scripts/home.py", "scripts/home_backup.py", "scripts/home_models.py", "scripts/smoke_home.py",
    "castwell/__init__.py", "castwell/app.py", "castwell/home.py", "castwell/home_runtime.py",
    "castwell/home_resources.py", "castwell/library.py", "castwell/jobs.py", "castwell/processing.py",
    "castwell/static/index.html", "castwell/static/app.js", "castwell/static/style.css",
    "docs/home.md", "docs/production.md", "docs/images/suite-desktop.png", "docs/images/suite-mobile.png",
    "docs/images/suite-batches.png", "docs/images/ad-review.png", "docs/media/castwell-tour.gif",
    "docs/media/castwell-tour.mp4",
    "docs/windows.md", "docs/local-models.md", "docs/evaluations/2026-12-12-home-docker.md",
    "docs/evaluations/2026-10-31-current-policy-cuda.md", "docs/evaluations/2026-10-31-current-policy-cuda.json",
    "docs/evaluations/2026-10-31-listening-corrections.md", "docs/evaluations/2026-10-31-listening-corrections.json",
    "docs/evaluations/2026-10-31-windows-promo-candidate.md", "docs/evaluations/2026-10-31-windows-promo-candidate.json",
}
# New source modules and guides are fine. Never accept an arbitrary local file,
# a recording, another screenshot, an old launcher or a private configuration.
EXTRA_SOURCE = re.compile(r"(?:castwell|scripts)/[A-Za-z0-9_]+\.py|castwell/static/[\w-]+\.(?:css|html|js)"
                          r"|docs/(?:evaluations/|media/)?[A-Za-z0-9][A-Za-z0-9_.-]*\.md")
PRIVATE_NAME = re.compile(r"(?:^|[/_.-])(?:passwords?|secrets?|credentials?|private|login|tokens?|api[_-]?keys?)"
                          r"(?:$|[_.-])", re.I)
SECRET = re.compile(rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\$2[aby]\$\d\d\$[./0-9A-Za-z]{53}"
                    rb"|\b(?:apikey_|hf_|sk-)[A-Za-z0-9_-]{20,}")


def check_source_zip(content: bytes) -> int:
    """Inspect the authenticated build source in memory, without extraction or execution."""
    files, seen = set(), set()
    folders = {"castwell/", "castwell/static/", "scripts/", "packaging/", "docs/",
               "docs/images/", "docs/media/", "docs/evaluations/"}
    try:
        with zipfile.ZipFile(BytesIO(content)) as archive:
            check(sum(item.file_size for item in archive.infolist()) <= 64 * 1024**2,
                  "Source ZIP exceeds the expected source and media size")
            for item in archive.infolist():
                name = item.filename
                canonical = name.casefold()
                kind = stat.S_IFMT(item.external_attr >> 16)
                check(name == item.orig_filename and canonical not in seen and not (item.flag_bits & 1)
                      and kind in (0, stat.S_IFDIR if item.is_dir() else stat.S_IFREG),
                      "Unsafe or duplicate source ZIP entry")
                seen.add(canonical)
                if item.is_dir():
                    check(name in folders and not item.file_size, "Unexpected source ZIP directory")
                    continue
                check((name in REQUIRED_SOURCE or EXTRA_SOURCE.fullmatch(name))
                      and canonical not in {"castwell/desktop.py", "castwell/__main__.py"}
                      and not PRIVATE_NAME.search(name), "Unexpected or private source ZIP file")
                data = archive.read(item)  # Also verifies the entry's CRC.
                check(data and not SECRET.search(data), "Empty file or possible credential in source ZIP")
                if name.endswith(".png"):
                    check(data.startswith(b"\x89PNG\r\n\x1a\n"), "Invalid screenshot in source ZIP")
                elif name.endswith(".gif"):
                    check(data.startswith((b"GIF87a", b"GIF89a")), "Invalid GIF in source ZIP")
                elif name.endswith(".mp4"):
                    check(data[4:8] == b"ftyp", "Invalid video in source ZIP")
                files.add(name)
            check(REQUIRED_SOURCE <= files, "Incomplete source ZIP. Missing " + ", ".join(sorted(REQUIRED_SOURCE - files)))
            for name in files:
                if name.endswith(".md"):
                    for link in re.findall(r"\]\(([^)#\s]+)", archive.read(name).decode("utf-8")):
                        if not link.startswith(("https://", "http://")):
                            target = posixpath.normpath(posixpath.join(posixpath.dirname(name), link))
                            check(target in files, "Missing local documentation link target in source ZIP")
            check(b"def create_app(" in archive.read("castwell/app.py")
                  and SOURCE_URL.encode() in archive.read("castwell/static/index.html")
                  and b"GNU AFFERO GENERAL PUBLIC LICENSE" in archive.read("LICENSE"),
                  "Missing application, source link or AGPL license in source ZIP")
    except (zipfile.BadZipFile, OSError, RuntimeError, ValueError, EOFError, zlib.error):
        raise SmokeFailure("Invalid or corrupt source ZIP") from None
    return len(files)


def run(args):
    site = urlsplit(args.url)
    check(site.scheme == "https" and site.hostname and site.username is None
          and site.path in ("", "/") and not site.query and not site.fragment
          and site.port != 0 and not any(c.isspace() or c in "\\?#" for c in args.url),
          "Expected a bare HTTPS origin")
    origin = args.url.rstrip("/")
    check(args.ca.is_file(), "Missing CA certificate")
    password = args.password_file.read_text(encoding="ascii").rstrip("\r\n")
    check(password and password.isprintable(), "Expected a single ASCII password")
    with wave.open(str(args.audio), "rb") as clip:
        check(abs(clip.getnframes() / clip.getframerate() - 20) < 0.1
              and args.audio.stat().st_size < 64 * 1024**2, "Expected 20 seconds of WAV speech")
    audio = args.audio.read_bytes()

    with requests.Session() as client, requests.Session() as peer, requests.Session() as guest:
        for session in (client, peer, guest):
            session.trust_env = False
            session.verify = str(args.ca.resolve())
        client.auth = peer.auth = ("castwell", password)

        def request(path, expected=200, *, method="GET", session=client, headers=None, **options):
            browser = {"Origin": origin, "Sec-Fetch-Site": "same-origin"} if method != "GET" else {}
            response = session.request(method, origin + path, timeout=(5, 30), allow_redirects=False,
                                       headers={**browser, **(headers or {})}, **options)
            check(response.status_code == expected,
                  f"{method} {path.split('/')[1] or 'index'} returned HTTP {response.status_code}, expected {expected}")
            return response

        def feed():
            channel = ET.fromstring(request("/api/export/feed").content).find("channel")
            check(channel is not None and channel.findtext("link") == origin + "/", "Incorrect RSS origin")
            return channel.findall("item/enclosure")

        def queued(action, timeout, **options):
            started = time.monotonic()
            result = request(episode + "/" + action, 202, method="POST", **options).json()
            check(result["queued"] is True, f"{action} did not queue")
            while time.monotonic() - started < timeout:
                if not request("/api/jobs").json()["jobs"]:
                    record = request(episode).json()
                    check(record["status"] in ("ready", "review"), f"{action} job failed, inspect server logs")
                    return record, round(time.monotonic() - started, 2)
                time.sleep(1)
            raise SmokeFailure(f"{action} timed out, check the disposable queue")

        for path in ("/", "/api/health", "/api/episodes", "/api/export/feed", SOURCE_URL):
            request(path, 401, session=guest)
        wrong = "wrong-password" if password != "wrong-password" else "another-password"
        request("/api/health", 401, session=guest, auth=("castwell", wrong))
        page = request("/").text
        check("Castwell" in page and SOURCE_URL in page, "Missing browser UI or source link")
        source_files = check_source_zip(request(SOURCE_URL).content)
        health = request("/api/health").json()
        check(health["status"] == "ok" and health["queue"]["total"] == 0 and not health["refresh_running"],
              "Expected a healthy idle server")
        catalogue = request("/api/episodes").json()
        check(catalogue["episodes"] == [] and request("/api/feeds").json()["feeds"] == []
              and request("/api/podcasts").json()["podcasts"] == [] and not feed(),
              "Refusing to modify a nonempty library")
        settings = catalogue["settings"]
        check(settings["ai_policy"] == "fast" and settings["review_only"] is True
              and settings["ai_configured"] and not settings["key_configured"]
              and urlsplit(settings["ai_base_url"]).hostname in ("127.0.0.1", "::1")
              and settings["transcription_batch_size"] == 8, "Expected the local fast review profile")

        imported = request("/api/audio", 201, method="POST", files={"file": ("smoke.wav", audio, "audio/wav")}).json()
        check(imported["status"] == "downloaded" and not imported["has_transcript"]
              and imported["ad_mode"] == "remove", "Expected a fresh recording")
        episode = "/api/episodes/" + imported["id"]
        media = "/media/" + imported["id"] + "/"
        request(media + "original", 401, session=guest)
        for spoof in ({"Origin": "https://cross-site.invalid"}, {"Sec-Fetch-Site": "cross-site"}):
            request(episode + "/state", 403, method="PATCH", json={"position": 8}, headers=spoof)
        check(request(episode).json()["position"] == 0, "Cross-origin update changed playback")
        request(episode + "/state", method="PATCH", json={"position": 4.5})
        check(request(episode, session=peer).json()["position"] == 4.5, "Playback position was not shared")

        review, seconds = queued("process", 720, json={"remove_ads": True, "detector": "ai"})
        check(review["status"] == "review" and review["analysis_done"] and not review["export_ready"]
              and not review["has_cleaned"] and review["removed_seconds"] == 0 and not feed()
              and all(c["approved"] is False and c["requires_review"] is True for c in review["cuts"]),
              "Fast analysis bypassed manual review")
        transcript = review["transcript"]
        execution = transcript["asr_execution"]
        check(transcript["segments"] and all(s.get("words") for s in transcript["segments"])
              and execution["device"] == "cuda" and execution["compute_type"] == "float16"
              and execution["batch_size"] == 8, "Expected timestamped batched CUDA speech")

        token = {"X-Castwell-Cut-Token": review["cut_edit_token"]}
        edit = {"cuts": [{"start": 3, "end": 4, "approved": True, "source": "manual"}]}
        request(episode + "/cuts", method="POST", headers=token, json=edit)
        request(episode + "/cuts", 409, method="POST", session=peer, headers=token, json={"cuts": []})
        rendered, render_seconds = queued("render", 60)
        check(rendered["has_cleaned"] and abs(rendered["removed_seconds"] - 1) < 0.01
              and abs(rendered["cleaned_duration"] - (imported["duration"] - 1)) < 0.2,
              "Manual render did not remove the test second")
        check(request(media + "original", session=peer).content == audio, "Original audio changed")
        request(media + "cleaned", 401, session=guest)
        variant = "cleaned"
        if rendered["transcript_review"]:
            # A smoke test cannot acknowledge that a person listened to the audio.
            check(not rendered["export_ready"] and not feed(), "Unresolved coverage entered RSS")
            request("/api/podcasts/" + imported["podcast_id"], method="PATCH", json={"ad_mode": "keep"})
            variant = "original"
        enclosures = feed()
        check(len(enclosures) == 1 and enclosures[0].get("url") == origin + media + variant,
              "Expected one HTTPS RSS enclosure on the same server")
        size = int(enclosures[0].get("length"))
        part = request(media + variant, 206, session=peer, headers={"Range": "bytes=8-39"})
        check(part.headers.get("Content-Range") == f"bytes 8-39/{size}" and len(part.content) == 32
              and (variant != "original" or part.content == audio[8:40]), "Media seeking failed")
        return {"passed": True, "version": health["version"], "https_auth": True, "origin_checks": True,
                "source_zip_files": source_files,
                "shared_playback": True, "cuda_segments": len(transcript["segments"]),
                "unapproved_proposals": len(review["cuts"]), "process_seconds": seconds,
                "stale_edit_blocked": True, "manual_render_seconds": render_seconds,
                "edited_duration": rendered["cleaned_duration"], "rss_range_variant": variant}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True)
    parser.add_argument("--ca", required=True, type=Path)
    parser.add_argument("--password-file", required=True, type=Path)
    parser.add_argument("--audio", required=True, type=Path)
    try:
        print(json.dumps(run(parser.parse_args())))
    except SmokeFailure as exc:
        parser.exit(1, f"Home smoke failed ({exc})\n")
    except Exception as exc:
        # Exception bodies can contain local paths, responses or network details.
        parser.exit(1, f"Home smoke failed ({type(exc).__name__})\n")


if __name__ == "__main__":
    main()
