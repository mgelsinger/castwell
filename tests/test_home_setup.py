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
    monkeypatch.setenv("DOCKER_HOST", "tcp://example.invalid:2375")
    runner = Mock()
    monkeypatch.setattr(home, "docker", runner)
    with pytest.raises(ValueError, match="local Docker"):
        home.manage(Namespace(action="start", ip=None, port=None, gguf=None, whisper=None))
    runner.assert_not_called()
