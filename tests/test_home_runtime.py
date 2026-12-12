"""Home model staging and policy checks with tiny files and no inference."""
import hashlib
import io
import json
import os
from unittest.mock import Mock

import pytest

from castwell import config, home_runtime, home, processing
from castwell.library import Library


@pytest.fixture
def weights(tmp_path, monkeypatch):
    source, target = tmp_path / "input", tmp_path / "weights"
    checksums = {}
    for name in home.FILES:
        data = f"fixture for {name}".encode()
        path = source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        checksums[name] = hashlib.sha256(data).hexdigest()
    monkeypatch.setattr(home, "FILES", checksums)
    monkeypatch.setattr(home, "WEIGHTS", target)
    return source, target


def test_stage_verified_files_once_and_start_without_input(weights):
    source, target = weights
    with pytest.raises(RuntimeError, match="Missing"):
        home.verify_weights(target)
    assert not target.exists()
    home.verify_weights(target, source)
    for name in home.FILES:
        assert (target / name).read_bytes() == (source / name).read_bytes()
        assert not (target / name).samefile(source / name)
    home.verify_weights(target)
    home.verify_weights(target, source / "unmounted")


def test_failed_copy_never_publishes_bad_file_and_retry_reuses_verified_weights(weights):
    source, target = weights
    name = f"{home.SPEECH}/model.bin"
    valid = (source / name).read_bytes()
    (source / name).write_bytes(b"incomplete")
    with pytest.raises(RuntimeError, match="Checksum mismatch"):
        home.verify_weights(target, source)
    assert (target / home.GGUF).is_file() and not (target / name).exists()
    assert [p for p in target.rglob("*") if p.is_file()] == [target / home.GGUF]
    (source / home.GGUF).unlink()
    (source / name).write_bytes(valid)
    home.verify_weights(target, source)
    assert (target / name).read_bytes() == valid


def test_interrupted_publish_is_retryable(weights, monkeypatch):
    source, target = weights
    target.mkdir()
    stale = target / (home.GGUF + ".partial")
    stale.write_bytes(b"another prepare operation")
    with monkeypatch.context() as patch:
        patch.setattr(os, "link", Mock(side_effect=OSError("interrupted")))
        with pytest.raises(OSError, match="interrupted"):
            home.verify_weights(target, source)
    assert list(target.iterdir()) == [stale]
    assert stale.read_bytes() == b"another prepare operation"
    home.verify_weights(target, source)
    home.verify_weights(target)
    assert stale.read_bytes() == b"another prepare operation"


def test_publish_cannot_clobber_a_file_created_during_staging(weights, monkeypatch):
    source, target = weights
    link = os.link

    def competing_write(temporary, final):
        final.write_bytes(b"already published")
        link(temporary, final)

    monkeypatch.setattr(os, "link", competing_write)
    with pytest.raises(FileExistsError):
        home.verify_weights(target, source)
    assert list(target.iterdir()) == [target / home.GGUF]
    assert (target / home.GGUF).read_bytes() == b"already published"


def test_existing_weight_with_wrong_checksum_is_preserved(weights):
    source, target = weights
    target.mkdir()
    existing = target / home.GGUF
    existing.write_bytes(b"existing model")
    for inputs in (None, source):
        with pytest.raises(RuntimeError, match="Checksum mismatch"):
            home.verify_weights(target, inputs)
        assert existing.read_bytes() == b"existing model"


@pytest.fixture
def managed(tmp_path, monkeypatch, weights):
    # configure() changes the process environment and installs process-wide
    # wrappers. Restore all five original functions and the environment at exit.
    monkeypatch.setattr(os, "environ", dict(os.environ, CASTWELL_AI_KEY="fixture",
                                            CASTWELL_AI_BASE_URL="https://remote.invalid/v1"))
    speech = Mock(spec=processing.transcribe)
    detector = Mock(spec=processing.detect_ads)
    probe = Mock(spec=config.test_classifier)
    monkeypatch.setattr(processing, "transcribe", speech)
    monkeypatch.setattr(processing, "detect_ads", detector)
    monkeypatch.setattr(config, "test_classifier", probe)
    monkeypatch.setattr(config.Settings, "get", config.Settings.get)
    monkeypatch.setattr(config.Settings, "update", config.Settings.update)
    home.configure()
    return config.Settings(Library(tmp_path / "library")), speech, detector, probe


def test_home_forces_local_manual_fast_profile_without_replacing_saved_settings(managed):
    settings, *_ = managed
    saved = {"detector": "heuristic", "ai_policy": "scene", "ai_reasoning": True, "review_only": False,
             "ai_base_url": "https://saved.invalid/v1", "ai_model": "external", "transcription_model": "base"}
    settings.library.update_settings(saved)
    profile = settings.get()
    assert profile["home_server"] and profile["review_only"] is True
    assert profile["ai_policy"] == "fast" and profile["ai_policy_options"] == ["fast"]
    assert profile["ai_configured"] and not profile["ai_reasoning"] and profile["detector"] == "ai"
    assert profile["ai_model"] == "castwell-local" and not profile["key_configured"]
    assert profile["ai_base_url"] == os.environ["CASTWELL_CLASSIFIER_SLEEP_ADDRESS"] == home.CLASSIFIER
    assert "CASTWELL_AI_KEY" not in os.environ and os.environ["HF_HUB_OFFLINE"] == "1"
    assert profile["transcription_model"] == str(home.WEIGHTS / home.SPEECH)
    assert profile["transcription_batch_size"] == 8
    assert settings.library.get_settings() == saved


def test_only_language_and_speech_batch_size_can_be_saved(managed):
    settings, *_ = managed
    settings.update({"language": "en", "transcription_batch_size": 4})
    assert settings.get()["transcription_batch_size"] == 4
    for key, value in {"ai_base_url": "https://remote.invalid", "ai_key": "fixture", "ai_model": "other",
                       "ai_policy": "verified", "detector": "heuristic", "review_only": False,
                       "auto_approve_threshold": .5, "ai_reasoning": True, "transcription_model": "base",
                       "transcription_batch_size": 0}.items():
        with pytest.raises(ValueError):
            settings.update({"language": "de", key: value})
    assert settings.library.get_settings() == {"language": "en", "transcription_batch_size": 4}


def test_home_rejects_remote_and_unowned_classifier_before_any_provider_call(managed):
    settings, _, detector, probe = managed
    profile = settings.get()
    for override in ({"ai_base_url": "https://remote.invalid/v1"}, {"ai_base_url": "http://127.0.0.1:8090/v1"},
                     {"ai_key": "fixture"}):
        with pytest.raises(processing.ProcessingError):
            processing.detect_ads({}, "ai", config={**profile, **override})
        with pytest.raises(ValueError):
            config.test_classifier({**profile, **override})
    with pytest.raises(processing.ProcessingError):
        processing.detect_ads({}, "heuristic", config=profile)
    with pytest.raises(processing.ProcessingError):
        processing.detect_ads({}, "ai", config={**profile, "ai_policy": "scene"})
    detector.assert_not_called()
    probe.assert_not_called()
    processing.detect_ads({}, "ai", config=profile)
    local = detector.call_args.kwargs["config"]
    assert local["ai_allow_redirects"] is False and local["ai_trust_env"] is False


def test_speech_guard_requires_prepared_local_files(managed, weights):
    settings, speech, *_ = managed
    directory = settings.get()["transcription_model"]
    with pytest.raises(processing.ProcessingError):
        processing.transcribe("fixture.wav", model=directory)
    speech.assert_not_called()
    source, target = weights
    home.verify_weights(target, source)
    processing.transcribe("fixture.wav", model=directory)
    speech.assert_called_once_with("fixture.wav", directory)


def test_startup_refuses_unavailable_cuda_before_launching_processes(tmp_path, monkeypatch, weights):
    source, target = weights
    home.verify_weights(target, source)
    monkeypatch.setenv("CASTWELL_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr(home, "configure", lambda: None)
    monkeypatch.setattr(home_runtime, "cuda_check", lambda: {"ready": False, "errors": ["CUDA unavailable"]})
    monkeypatch.setattr(home.subprocess, "Popen", lambda *a, **kw: pytest.fail("Unexpected classifier launch"))
    with pytest.raises(RuntimeError, match="CUDA unavailable"):
        home.run()
    assert not (tmp_path / "data/runtime/backend-owner.json").exists()


def test_classifier_without_gpu_proof_never_admits_requests(tmp_path, monkeypatch, weights):
    import uvicorn
    from castwell import app

    source, target = weights
    home.verify_weights(target, source)
    monkeypatch.setenv("CASTWELL_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr(home, "configure", lambda: None)
    monkeypatch.setattr(home_runtime, "cuda_check", lambda: {"ready": True})
    monkeypatch.setattr(home_runtime, "_request_json", lambda *_: pytest.fail("Unexpected model request"))
    monkeypatch.setattr(app, "create_app", lambda directory: Mock())
    server = Mock(should_exit=False)
    monkeypatch.setattr(uvicorn, "Server", Mock(return_value=server))
    child = Mock(stdout=io.StringIO("Starting classifier\n"))
    child.poll.return_value = None
    launch = Mock(return_value=child)
    monkeypatch.setattr(home.subprocess, "Popen", launch)
    with pytest.raises(RuntimeError, match="CUDA classifier"):
        home.run()
    command = launch.call_args.args[0]
    assert "--offline" in command and "--no-webui" in command
    for flag, value in {"--device": "CUDA0", "--host": "127.0.0.1", "--n-gpu-layers": "all",
                        "--fit": "off", "--sleep-idle-seconds": "1", "--ctx-size": "32768"}.items():
        assert command[command.index(flag) + 1] == value
    backend = uvicorn.Server.call_args.args[0]
    assert backend.host == backend.forwarded_allow_ips == "127.0.0.1"
    server.run.assert_not_called()
    child.terminate.assert_called_once()
    assert child.stdout.closed


def test_library_lock_prevents_second_backend_and_releases_after_error(tmp_path):
    with pytest.raises(RuntimeError, match="fixture failed"):
        with home_runtime.LibraryLock(tmp_path, 8765, "owner"):
            owner = json.loads((tmp_path / "runtime/backend-owner.json").read_text())
            assert owner["port"] == 8765
            with pytest.raises(RuntimeError, match="Another Castwell backend"):
                with home_runtime.LibraryLock(tmp_path, 8766, "other"):
                    pytest.fail("second lock admitted")
            raise RuntimeError("fixture failed")
    with home_runtime.LibraryLock(tmp_path, 8766, "newowner"):
        assert (tmp_path / "runtime/backend-owner.json").is_file()
    assert not (tmp_path / "runtime/backend-owner.json").exists()


def test_only_complete_gpu_offload_is_accepted():
    for line in ("", "offloaded 15/66 layers to GPU", "offloaded 0/0 layers to GPU"):
        with pytest.raises(RuntimeError, match="did not offload all layers"):
            home_runtime.verify_gpu_offload(line)
    assert home_runtime.verify_gpu_offload("offloaded 66/66 layers to GPU") == 66


def test_owned_classifier_is_reaped_after_timeout():
    import subprocess
    child = Mock()
    child.poll.return_value = None
    child.wait.side_effect = [subprocess.TimeoutExpired("classifier", 10), None]
    home_runtime.terminate_owned(child)
    child.terminate.assert_called_once()
    child.kill.assert_called_once()
    assert child.wait.call_count == 2
