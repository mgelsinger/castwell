"""The home helper must fail closed without a safe binding and login."""
import json
from argparse import Namespace
from unittest.mock import Mock

import pytest

from scripts import home


@pytest.mark.parametrize("ip", ["127.0.0.1", "10.5.6.7", "172.31.255.4", "192.168.1.10"])
def test_exact_private_bind(ip):
    assert home.address(ip) == ip


@pytest.mark.parametrize("ip", ["0.0.0.0", "::", "8.8.8.8", "172.32.0.1", "192.168.1.1:8080",
                                "localhost", "192.168.1.0/24", "192.168.1.1\nother"])
def test_reject_wildcard_public_or_malformed_address(ip):
    with pytest.raises(ValueError):
        home.address(ip)


def test_home_login_generation_uses_stdin_and_preserves_existing_password(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(home, "PASSWORD", tmp_path / "password.txt")
    monkeypatch.setattr(home, "LOGIN", tmp_path / "login")
    hashed = "$2a$14$" + "a" * 53
    runner = Mock(return_value=hashed + "\n")
    monkeypatch.setattr(home, "docker", runner)
    home.credentials("gateway")
    password = home.PASSWORD.read_text().strip()
    assert len(password) >= 20 and password not in capsys.readouterr().out
    assert runner.call_args.kwargs["data"] == password + "\n"
    assert password not in " ".join(runner.call_args.args)
    assert home.LOGIN.read_text().strip() == "castwell " + hashed
    home.credentials("gateway")
    runner.assert_called_once()
    assert home.PASSWORD.read_text().strip() == password
    runner.return_value = "unexpected"
    with pytest.raises(RuntimeError):
        home.credentials("gateway", rotate=True)
    assert home.PASSWORD.read_text().strip() == password


def test_refuse_remote_engine_before_using_files(tmp_path, monkeypatch):
    config = tmp_path / "server.json"
    config.write_text(json.dumps({"ip": "192.168.1.25", "port": 8843}))
    monkeypatch.setattr(home, "CONFIG", config)
    monkeypatch.delenv("DOCKER_CONTEXT", raising=False)
    monkeypatch.setenv("DOCKER_HOST", "tcp://example.invalid:2375")
    runner = Mock()
    monkeypatch.setattr(home, "docker", runner)
    with pytest.raises(ValueError, match="local Docker"):
        home.manage(Namespace(action="start", ip=None, port=None, gguf=None, whisper=None))
    runner.assert_not_called()


def test_named_docker_context_cannot_hide_remote_engine(monkeypatch):
    monkeypatch.setenv("DOCKER_HOST", "unix:///var/run/docker.sock")
    monkeypatch.setenv("DOCKER_CONTEXT", "other")
    runner = Mock(return_value="ssh://remote.invalid")
    monkeypatch.setattr(home, "docker", runner)
    with pytest.raises(ValueError, match="local Docker"):
        home.check_engine()
    assert runner.call_args.args[-1] == "other"


def test_status_uses_home_project_in_isolation(tmp_path, monkeypatch):
    config = tmp_path / "server.json"
    config.write_text(json.dumps({"ip": "192.168.1.25", "port": 8843}))
    monkeypatch.setattr(home, "CONFIG", config)
    monkeypatch.setattr(home, "check_engine", Mock())
    monkeypatch.setenv("COMPOSE_PROFILES", "setup")
    monkeypatch.setenv("COMPOSE_ENV_FILES", "local.env")
    monkeypatch.setenv("COMPOSE_REMOVE_ORPHANS", "1")
    runner = Mock()
    monkeypatch.setattr(home, "docker", runner)
    https = Mock()
    monkeypatch.setattr(home, "check_https", https)
    home.manage(Namespace(action="status", ip=None, port=None, gguf=None, whisper=None))
    https.assert_called_once_with("192.168.1.25", 8843)
    assert runner.call_count == 2
    for call in runner.call_args_list:
        assert call.args[:5] == ("compose", "-p", "castwell-home", "-f", "compose.yaml")
        env = call.kwargs["env"]
        assert env["COMPOSE_DISABLE_ENV_FILE"] == "1"
        assert not {"COMPOSE_ENV_FILES", "COMPOSE_PROFILES", "COMPOSE_REMOVE_ORPHANS"} & env.keys()
    assert runner.call_args.args[5:] == ("exec", "-T", "castwell", "python", "-m", "castwell.home_resources")


def test_rebuild_remembers_explicit_model_locations(tmp_path, monkeypatch):
    whisper = tmp_path / "custom speech files"
    whisper.mkdir()
    for name in ("config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.json"):
        (whisper / name).touch()
    gguf = tmp_path / "classifier.gguf"
    gguf.touch()
    monkeypatch.setattr(home, "CONFIG", tmp_path / "server.json")
    monkeypatch.setattr(home, "ROOT_CA", tmp_path / "root.crt")
    for name in ("LOGIN", "PASSWORD"):
        monkeypatch.setattr(home, name, tmp_path / name)
        (tmp_path / name).write_text("fixture")
    for function in ("check_engine", "private_directory", "check_https", "credentials", "require_idle", "require_volumes"):
        monkeypatch.setattr(home, function, Mock())
    monkeypatch.setattr(home.ssl, "PEM_cert_to_DER_cert", Mock())
    runner = Mock(return_value=json.dumps({"services": {"gateway": {"image": "test-gateway"}}}))
    monkeypatch.setattr(home, "docker", runner)
    home.manage(Namespace(action="setup", ip="10.0.0.2", port=9000, gguf=gguf, whisper=whisper))
    assert any(c.args[-1] == "prepare" for c in runner.call_args_list)
    gguf.unlink()
    runner.reset_mock()
    home.manage(Namespace(action="setup", ip=None, port=None, gguf=None, whisper=None))
    assert any(c.args[-1] == "verify" for c in runner.call_args_list)
    assert not any(c.args[-1] == "prepare" for c in runner.call_args_list)
    env = runner.call_args.kwargs["env"]
    assert env["CASTWELL_WHISPER"] == whisper.resolve().as_posix()
    assert env["CASTWELL_GGUF"] == gguf.resolve().as_posix()
    assert (env["CASTWELL_HOME_IP"], env["CASTWELL_HOME_PORT"]) == ("10.0.0.2", "9000")


@pytest.mark.parametrize("state", [
    {"queue": {"total": 1}}, {"refresh_running": True}, {"transfers_active": 1},
    {"status": "starting"}, {"queue": {}},
])
def test_maintenance_fails_closed_on_active_or_unknown_state(state):
    current = {"status": "ok", "queue": {"total": 0}, "refresh_running": False, **state}
    runner = Mock(side_effect=["container", json.dumps(current)])
    with pytest.raises(RuntimeError):
        home.require_idle(runner)
    assert not any("down" in call.args for call in runner.call_args_list)


def test_previous_home_version_without_transfer_counter_can_upgrade():
    idle = {"status": "ok", "queue": {"total": 0}, "refresh_running": False}
    home.require_idle(Mock(side_effect=["container", json.dumps(idle)]))


def test_no_silent_volume_replacement(monkeypatch):
    monkeypatch.setattr(home, "docker", Mock(return_value="castwell-home_weights\ncastwell-home_certificates\n"))
    with pytest.raises(RuntimeError, match="castwell-home_library"):
        home.require_volumes("library", "certificates", "weights")


@pytest.mark.parametrize("volume", ["library", "certificates"])
def test_fresh_setup_wont_take_over_existing_storage(monkeypatch, tmp_path, volume):
    for name in ("CONFIG", "LOGIN", "PASSWORD"):
        monkeypatch.setattr(home, name, tmp_path / name)
    monkeypatch.setattr(home, "check_engine", Mock())
    runner = Mock(return_value=f"castwell-home_{volume}\n")
    monkeypatch.setattr(home, "docker", runner)
    download = Mock()
    monkeypatch.setattr(home, "ensure_models", download)
    args = Namespace(action="setup", ip=None, port=None, gguf=None, whisper=None, download_models=True)
    with pytest.raises(RuntimeError, match="existing Castwell storage"):
        home.manage(args)
    download.assert_not_called()
    runner.assert_called_once_with("volume", "ls", "--format", "{{.Name}}", capture=True)
    for name in ("LOGIN", "PASSWORD"):
        (tmp_path / name).write_text("fixture")
    home.check_first_setup()


def test_fresh_setup_can_reuse_just_the_models(monkeypatch, tmp_path):
    monkeypatch.setattr(home, "LOGIN", tmp_path / "missing")
    monkeypatch.setattr(home, "docker", Mock(return_value="castwell-home_weights\n"))
    home.check_first_setup()


def test_no_silent_trust_replacement(monkeypatch, tmp_path):
    monkeypatch.setattr(home, "ROOT_CA", tmp_path / "existing.crt")
    monkeypatch.setattr(home.ssl, "PEM_cert_to_DER_cert", lambda value: value.encode())
    home.verify_certificate("old cert")
    with pytest.raises(RuntimeError, match="changed"):
        home.verify_certificate("different cert")
    assert home.ROOT_CA.read_text() == "old cert"


def test_download_flag_requires_setup(monkeypatch, tmp_path):
    config = tmp_path / "server.json"
    config.write_text('{"ip": "127.0.0.1", "port": 8843}')
    monkeypatch.setattr(home, "CONFIG", config)
    download = Mock()
    monkeypatch.setattr(home, "ensure_models", download)
    with pytest.raises(ValueError, match="only used during setup"):
        home.manage(Namespace(action="start", ip=None, port=None, gguf=None, whisper=None, download_models=True))
    download.assert_not_called()
