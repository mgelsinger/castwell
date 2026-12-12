"""Lifecycle and inference safeguards for the single managed Docker server."""
from __future__ import annotations

import csv
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import time
from urllib.request import build_opener, ProxyHandler


REVIEWED_QWEN_SHA256 = "7e78da5d7e3ae28d178121f58646953305f3e5bd3cb46f4a75584e8b6c6fe169"


def cuda_check() -> dict:
    result = {"ready": False, "device_count": 0, "float16_supported": False,
              "allocation_verified": False, "kernel_verified": False, "gpus": [], "errors": [],
              "vad": {"ready": False, "provider": None, "cpu_fallback_disabled": False}}
    try:
        candidate = shutil.which("nvidia-smi")
        if not candidate and os.name == "nt":
            candidate = str(Path(os.environ.get("WINDIR", "C:/Windows")) / "System32" / "nvidia-smi.exe")
        output = subprocess.run([candidate or "nvidia-smi", "--query-gpu=name,driver_version,memory.total",
                                 "--format=csv,noheader,nounits"], capture_output=True, text=True,
                                timeout=15, check=False)
        if output.returncode:
            raise OSError("NVIDIA driver probe failed")
        for row in list(csv.reader(output.stdout.splitlines()))[:8]:
            if len(row) == 3:
                result["gpus"].append({"name": row[0].strip(), "driver_version": row[1].strip(),
                                       "memory_total_mb": int(row[2].strip())})
        if not result["gpus"]:
            raise OSError("No NVIDIA GPU found")
    except (OSError, ValueError, subprocess.TimeoutExpired):
        result["errors"].append("An NVIDIA GPU and working NVIDIA driver are required. Install or update the driver.")
    try:
        import ctranslate2
        import numpy as np
        ctranslate2.set_log_level(logging.ERROR)
        result["device_count"] = ctranslate2.get_cuda_device_count()
        if not result["device_count"]:
            raise RuntimeError("No CUDA device")
        result["float16_supported"] = "float16" in ctranslate2.get_supported_compute_types("cuda", device_index=0)
        if not result["float16_supported"]:
            raise RuntimeError("CUDA float16 is unavailable")
        sample = np.array([0.25, 0.5, 1.0, 2.0], dtype=np.float16)
        gpu = ctranslate2.StorageView.from_array(sample).to_device(ctranslate2.Device.cuda)
        result["allocation_verified"] = str(gpu.device) == "cuda"
        # Device conversion exercises a real CUDA kernel, then checks its values.
        converted = gpu.to(ctranslate2.DataType.float32)
        returned = np.asarray(converted.to_device(ctranslate2.Device.cpu))
        result["kernel_verified"] = bool(str(converted.device) == "cuda"
                                          and returned.dtype == np.float32
                                          and np.array_equal(returned, sample.astype(np.float32)))
    except Exception:
        result["errors"].append("CUDA float16 could not execute. Check the NVIDIA driver and bundled CUDA/cuDNN runtime. CPU fallback is disabled.")
    try:
        import numpy as np
        from .gpu import cuda_vad_model
        vad = cuda_vad_model()
        provider = vad.session.get_providers()[0]
        disabled = vad.session.get_session_options().get_session_config_entry("session.disable_cpu_ep_fallback") == "1"
        probabilities = np.asarray(vad(np.zeros(512 * 2, dtype=np.float32)))
        result["vad"] = {"ready": bool(provider == "CUDAExecutionProvider" and disabled
                                       and probabilities.size and np.isfinite(probabilities).all()),
                         "provider": provider, "cpu_fallback_disabled": disabled}
        if not result["vad"]["ready"]:
            raise RuntimeError("GPU speech activity check failed")
    except Exception:
        result["errors"].append("CUDA speech activity detection could not execute. The bundled GPU ONNX Runtime and CUDA/cuDNN libraries are required. CPU fallback is disabled.")
    result["ready"] = bool(result["gpus"] and result["device_count"] and result["float16_supported"]
                           and result["allocation_verified"] and result["kernel_verified"]
                           and result["vad"]["ready"] and not result["errors"])
    return result


def write_json(path: Path, value: dict) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + "." + secrets.token_hex(4) + ".tmp")
    try:
        temporary.write_text(json.dumps(value, indent=2, ensure_ascii=False), encoding="utf-8")
        # Windows readers may open JSON without FILE_SHARE_DELETE. Keep each
        # published file complete, while tolerating a brief overlapping read.
        for attempt in range(6):
            try:
                os.replace(temporary, path)
                break
            except PermissionError:
                if attempt == 5:
                    raise
                time.sleep(min(0.02 * 2**attempt, 0.16))
    finally:
        temporary.unlink(missing_ok=True)


class LibraryLock:
    """OS-held one-byte lock; stale metadata cannot keep a library locked."""

    def __init__(self, directory: Path, port: int, session: str):
        self.runtime = Path(directory).resolve() / "runtime"
        self.port, self.session, self.handle = port, session, None

    def __enter__(self):
        self.runtime.mkdir(parents=True, exist_ok=True)
        self.handle = (self.runtime / "backend.lock").open("a+b")
        try:
            if (self.runtime / "backend.lock").stat().st_size == 0:
                self.handle.write(b"0")
                self.handle.flush()
            self.handle.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(self.handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.handle.close()
            self.handle = None
            raise RuntimeError("Another Castwell backend is using this data folder. Stop that instance first.") from None
        write_json(self.runtime / "backend-owner.json", {"pid": os.getpid(), "port": self.port,
                   "session_token": self.session, "started": datetime.now(timezone.utc).isoformat()})
        return self

    def __exit__(self, *ignored):
        if self.handle:
            try:
                owner = self.runtime / "backend-owner.json"
                if json.loads(owner.read_text(encoding="utf-8")).get("session_token") == self.session:
                    owner.unlink(missing_ok=True)
            except (OSError, ValueError):
                pass
            try:
                self.handle.seek(0)
                if os.name == "nt":
                    import msvcrt
                    msvcrt.locking(self.handle.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    import fcntl
                    fcntl.flock(self.handle.fileno(), fcntl.LOCK_UN)
            finally:
                self.handle.close()
                self.handle = None


def install_processing_guards(classifier_address: str, speech: Path) -> None:
    """Constrain the managed service to staged weights and reviewed local jobs."""
    from . import config, processing
    if getattr(processing.transcribe, "_home_guard", False):
        return
    original_transcribe, original_detect = processing.transcribe, processing.detect_ads
    original_test = config.test_classifier
    original_get, original_update = config.Settings.get, config.Settings.update

    def home_settings(self):
        values = original_get(self)
        values.update(home_server=True, review_only=True, ai_policy="fast", ai_policy_options=["fast"],
                      detector="ai", ai_reasoning=False, auto_approve_threshold=0.90)
        values["env_overrides"].extend(["detector", "auto_approve_threshold"])
        if "transcription_batch_size" not in self.library.get_settings():
            values["transcription_batch_size"] = 8
        return values

    def home_update(self, values):
        if set(values) - {"language", "transcription_batch_size"}:
            raise ValueError("The home server manages the local CUDA models and manual review settings.")
        return original_update(self, values)

    def local_transcribe(audio, model=None, *args, **kwargs):
        if str(model) != str(speech) or not config._complete_model(speech):
            raise processing.ProcessingError("The pinned speech model is unavailable. Run Docker setup again.")
        return original_transcribe(audio, str(speech), *args, **kwargs)

    def check_provider(selected, error):
        if (selected.get("ai_base_url") != classifier_address or selected.get("ai_model") != "castwell-local"
                or selected.get("ai_key") or os.environ.get("CASTWELL_AI_KEY")
                or selected.get("ai_policy") != "fast"):
            raise error("Only the home server's managed CUDA classifier is available.")

    def local_detect(transcript, detector="auto", *, config=None, **kwargs):
        selected = dict(config or {})
        if detector not in {"auto", "ai"}:
            raise processing.ProcessingError("Use the home server's local fast classifier to prepare this recording.")
        check_provider(selected, processing.ProcessingError)
        selected.update(ai_allow_redirects=False, ai_trust_env=False)
        return original_detect(transcript, "ai", config=selected, **kwargs)

    def local_test(settings):
        check_provider(config._configuration(settings), ValueError)
        return original_test(settings)

    local_transcribe._home_guard = True
    processing.transcribe, processing.detect_ads, config.test_classifier = local_transcribe, local_detect, local_test
    config.Settings.get, config.Settings.update = home_settings, home_update


def _request_json(address: str) -> dict:
    with build_opener(ProxyHandler({})).open(address, timeout=3) as response:
        return json.loads(response.read(2 * 1024**2))


def classifier_command(binary, model, port):
    """Start one classifier slot and release VRAM between speech and ad detection."""
    return [str(binary), "--model", str(model), "--alias", "castwell-local", "--offline",
            "--host", "127.0.0.1", "--port", str(port), "--ctx-size", "32768",
            "--n-gpu-layers", "all", "--fit", "off", "--parallel", "1", "--verbosity", "4",
            "--sleep-idle-seconds", "1", "--batch-size", "512", "--ubatch-size", "128",
            "--flash-attn", "on", "--jinja", "--reasoning", "off", "--reasoning-format", "deepseek",
            "--reasoning-budget", "0", "--n-predict", "2048", "--temp", "0.7", "--top-p", "0.8",
            "--top-k", "20", "--min-p", "0", "--presence-penalty", "0", "--repeat-penalty", "1.0",
            "--seed", "42", "--device", "CUDA0", "--no-webui"]


def verify_gpu_offload(log):
    matches = re.findall(r"offloaded\s+(\d+)\s*/\s*(\d+)\s+layers\s+to\s+GPU", log, re.IGNORECASE)
    if not matches or int(matches[-1][0]) != int(matches[-1][1]) or int(matches[-1][0]) < 1:
        raise RuntimeError("The selected classifier did not offload all layers to NVIDIA CUDA. Free GPU memory and restart the server. CPU fallback is disabled.")
    return int(matches[-1][0])


def terminate_owned(process, timeout=10):
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=timeout)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)
