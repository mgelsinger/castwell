"""Private, GPU-only home server. Caddy owns the single published HTTPS port."""
from __future__ import annotations

import hashlib
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time

from . import home_runtime as runtime

WEIGHTS = Path("/models")
SPEECH = "large-v3"
GGUF = "qwen.gguf"
CLASSIFIER = "http://127.0.0.1:8089/v1"
# Systran/faster-whisper-large-v3, revision edaa852ec7e145841d8ffdb056a99866b5f0a478.
FILES = {
    GGUF: runtime.REVIEWED_QWEN_SHA256,
    f"{SPEECH}/model.bin": "69f74147e3334731bc3a76048724833325d2ec74642fb52620eda87352e3d4f1",
    f"{SPEECH}/config.json": "a9306624f5ec14270a014b647e5c316b6e03a662c369758d1b90697a7b0655b9",
    f"{SPEECH}/preprocessor_config.json": "7ccc62c6f2765af1f3b46c00c9b5894426835a05021c8b9c01eecb6dfb542711",
    f"{SPEECH}/tokenizer.json": "6d8cbd7cd0d8d5815e478dac67b85a26bbe77c1f5e0c6d76d1ce2abc0e5f21ca",
    f"{SPEECH}/vocabulary.json": "c69260f2ab26d659b7c398f9a2b2b48ed0df16c3b47d7326782fd9cba71690c1",
}


def verify_weights(target: Path, source: Path | None = None):
    """Copy each missing pinned artifact once. Never overwrite an existing file."""
    for name, expected in FILES.items():
        path = target / name
        install = source is not None and not path.exists()
        if not install and not path.is_file():
            raise RuntimeError(f"Missing {name}. Run the home setup first.")
        if install:
            path.parent.mkdir(parents=True, exist_ok=True)
        digest = hashlib.sha256()
        temporary = None
        try:
            with (source / name if install else path).open("rb") as reader:
                if install:
                    print(f"Staging {name}", flush=True)
                    temporary = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
                for chunk in iter(lambda: reader.read(4 * 1024**2), b""):
                    digest.update(chunk)
                    if temporary:
                        temporary.write(chunk)
            if digest.hexdigest() != expected:
                raise RuntimeError(f"Checksum mismatch for {name}. Check the pinned models.")
            if temporary:
                temporary.close()
                os.link(temporary.name, path)
        finally:
            if temporary:
                temporary.close()
                Path(temporary.name).unlink(missing_ok=True)
    print("Verified pinned CUDA model files.", flush=True)


def configure():
    os.environ.pop("CASTWELL_AI_KEY", None)
    os.environ.update(CASTWELL_AI_BASE_URL=CLASSIFIER, CASTWELL_AI_MODEL="castwell-local",
                      CASTWELL_AI_POLICY="fast", CASTWELL_CLASSIFIER_SLEEP_ADDRESS=CLASSIFIER,
                      CASTWELL_TRANSCRIPTION_MODEL=str(WEIGHTS / SPEECH), CASTWELL_MODEL_CACHE=str(WEIGHTS),
                      HF_HUB_OFFLINE="1", NO_PROXY="127.0.0.1,localhost", no_proxy="127.0.0.1,localhost")
    runtime.install_processing_guards(CLASSIFIER, WEIGHTS / SPEECH)


def run():
    import uvicorn
    configure()
    from .app import create_app

    directory = Path(os.environ["CASTWELL_DATA_DIR"])
    with runtime.LibraryLock(directory, 8000, "home"):
        verify_weights(WEIGHTS)
        gpu = runtime.cuda_check()
        if not gpu["ready"]:
            raise RuntimeError(" ".join(gpu["errors"]))
        print("CUDA float16 and GPU VAD ready. CPU fallback disabled.", flush=True)
        command = runtime.classifier_command("/opt/llama/llama-server", WEIGHTS / GGUF, 8089)
        server = uvicorn.Server(uvicorn.Config(
            create_app(directory), host="127.0.0.1", port=8000, access_log=False,
            proxy_headers=True, forwarded_allow_ips="127.0.0.1", timeout_graceful_shutdown=30))
        offloaded = threading.Event()
        child = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                 stderr=subprocess.STDOUT, text=True, errors="replace")

        def monitor():
            # Check every reload after sleep. Do not persist prompts or transcript text.
            try:
                for line in child.stdout:
                    if "offloaded" in line and "layers to GPU" in line:
                        count = runtime.verify_gpu_offload(line)
                        print(f"Classifier ready on CUDA0 with all {count} layers.", flush=True)
                        offloaded.set()
            finally:
                server.should_exit = True

        reader = threading.Thread(target=monitor, daemon=True)
        reader.start()
        try:
            deadline = time.monotonic() + 240
            while not server.should_exit and time.monotonic() < deadline:
                if offloaded.wait(.25):
                    try:
                        models = runtime._request_json(CLASSIFIER + "/models")
                        if any(row.get("id") == "castwell-local" for row in models["data"]):
                            break
                    except (OSError, ValueError, KeyError):
                        pass
                    time.sleep(.25)
            else:
                raise RuntimeError("Could not start the CUDA classifier. Check available GPU memory and the driver.")
            # Uvicorn replays SIGTERM after graceful shutdown. Let our finally
            # block reap the owned model before releasing the library lock.
            previous = signal.signal(signal.SIGTERM, lambda *_: setattr(server, "should_exit", True))
            try:
                server.run()
            finally:
                signal.signal(signal.SIGTERM, previous)
            if not server.started or not reader.is_alive():
                raise RuntimeError("Home service lost its CUDA classifier or could not start.")
        finally:
            runtime.terminate_owned(child)
            reader.join(timeout=5)
            child.stdout.close()


if __name__ == "__main__":
    if sys.argv[1:] == ["--prepare"]:
        verify_weights(WEIGHTS, Path("/input"))
    elif sys.argv[1:] == ["--verify"]:
        verify_weights(WEIGHTS)
    elif sys.argv[1:]:
        raise SystemExit("Expected no arguments, --verify or --prepare")
    else:
        run()
