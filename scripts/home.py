"""Set up or manage one private Castwell Docker Compose project with Python 3.10+."""
from __future__ import annotations

import argparse
import base64
import csv
import hashlib
from http.client import HTTPSConnection
import ipaddress
import json
import os
from pathlib import Path
import re
import secrets
import ssl
import subprocess

ROOT = Path(__file__).resolve().parents[1]
HOME = (Path(os.environ["LOCALAPPDATA"]) / "CastwellHome" if os.name == "nt"
        else Path.home() / ".config" / "castwell-home")
CONFIG = HOME / "server.json"
LOGIN = HOME / "login"
PASSWORD = HOME / "password.txt"
ROOT_CA = HOME / "Castwell-Home.crt"
PRIVATE = tuple(map(ipaddress.ip_network, ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
MODELS = ROOT / ".local" / "models"
WHISPER = MODELS / "whisper/models--Systran--faster-whisper-large-v3/snapshots/edaa852ec7e145841d8ffdb056a99866b5f0a478"
GGUF = MODELS / "qwen3.8-27b/Qwen3.8-27B-Q4_K_M.gguf"


def address(value):
    ip = ipaddress.IPv4Address(value)
    if str(ip) != "127.0.0.1" and not any(ip in network for network in PRIVATE):
        raise ValueError("Choose this PC's private IPv4 address or 127.0.0.1.")
    return str(ip)


def private_directory():
    HOME.mkdir(parents=True, exist_ok=True, mode=0o700)
    if HOME.is_symlink() or HOME.resolve() != HOME.absolute():
        raise ValueError("Use an ordinary directory for the private login files.")
    if os.name == "nt":
        identity = subprocess.check_output(["whoami.exe", "/user", "/fo", "csv", "/nh"], text=True)
        sid = next(csv.reader(identity.splitlines()))[1]
        subprocess.run(["icacls.exe", str(HOME), "/inheritance:r", "/grant:r", f"*{sid}:(OI)(CI)F",
                        "*S-1-5-18:(OI)(CI)F"], check=True, stdout=subprocess.DEVNULL)
    else:
        HOME.chmod(0o700)


def docker(*args, capture=False, data=None, env=None):
    return subprocess.run(["docker", *args], cwd=ROOT, text=True, input=data, check=True,
                          stdout=subprocess.PIPE if capture else None, env=env).stdout


def credentials(image, *, rotate=False):
    if not rotate and (LOGIN.exists() or PASSWORD.exists()):
        if not LOGIN.exists() or not PASSWORD.exists():
            raise ValueError("Incomplete home login. Use rotate to create a new password.")
        return
    password = secrets.token_urlsafe(18)
    hashed = docker("run", "--rm", "-i", "--network", "none", "--entrypoint", "caddy", image,
                    "hash-password", "--algorithm", "bcrypt", data=password + "\n", capture=True).strip()
    if not re.fullmatch(r"\$2[aby]\$\d\d\$[./0-9A-Za-z]{53}", hashed):
        raise RuntimeError("Caddy did not return a usable password hash.")
    PASSWORD.write_text(password + "\n", encoding="ascii")
    LOGIN.write_text("castwell " + hashed + "\n", encoding="ascii")
    if os.name != "nt":
        PASSWORD.chmod(0o600)
        # Only the hash file is mounted into Caddy, which runs as UID 10001.
        LOGIN.chmod(0o644)


def check_https(ip, port):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_verify_locations(cafile=str(ROOT_CA))
    login = "castwell:" + PASSWORD.read_text(encoding="ascii").strip()
    auth = "Basic " + base64.b64encode(login.encode("ascii")).decode("ascii")
    for headers, expected in [({}, 401), ({"Authorization": auth}, 204)]:
        connection = HTTPSConnection(ip, port, context=context, timeout=8)
        try:
            connection.request("GET", "/api/live", headers=headers)
            response = connection.getresponse()
            if response.status != expected:
                raise RuntimeError(f"Unexpected HTTPS response {response.status}. Check the gateway and login.")
        finally:
            connection.close()
    der = ssl.PEM_cert_to_DER_cert(ROOT_CA.read_text(encoding="ascii"))
    print(f"Castwell is ready at https://{ip}:{port}/\nUsername  castwell\nPassword file  {PASSWORD}")
    print(f"Home certificate  {ROOT_CA}\nCertificate SHA256  {hashlib.sha256(der).hexdigest()}")


def check_engine():
    # A named context takes precedence over DOCKER_HOST in the Docker CLI.
    context = os.environ.get("DOCKER_CONTEXT")
    endpoint = os.environ.get("DOCKER_HOST")
    if context or not endpoint:
        endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}",
                          *([context] if context else []), capture=True).strip()
    if not endpoint.startswith(("npipe://", "unix://")):
        raise ValueError("Select a local Docker engine before running home setup.")


def manage(args):
    settings = json.loads(CONFIG.read_text(encoding="utf-8")) if CONFIG.is_file() else {}
    ip = address(args.ip or settings.get("ip", "127.0.0.1"))
    port = args.port if args.port is not None else settings.get("port", 8843)
    if type(port) is not int or not 1024 <= port <= 65535:
        raise ValueError("Choose a port between 1024 and 65535.")
    if args.action != "setup" and not settings:
        raise ValueError("Run setup first.")
    if args.action != "setup" and (args.ip or args.port or args.gguf or args.whisper):
        raise ValueError("Network and model options are only used during setup.")
    gguf = args.gguf or Path(settings.get("gguf", GGUF))
    whisper = args.whisper or Path(settings.get("whisper", WHISPER))
    if args.action == "setup":
        files = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.json"]
        for file in [gguf] + [whisper / name for name in files]:
            if not file.is_file() or file.is_symlink():
                raise ValueError(f"Setup needs a regular local file at {file}. See docs/home.md for model preparation.")
    check_engine()
    # Ignore settings belonging to a separate local Compose installation.
    env = dict(os.environ, CASTWELL_HOME_IP=ip, CASTWELL_HOME_PORT=str(port),
               CASTWELL_LOGIN_FILE=LOGIN.as_posix(), CASTWELL_GGUF=gguf.resolve().as_posix(),
               CASTWELL_WHISPER=whisper.resolve().as_posix(), COMPOSE_DISABLE_ENV_FILE="1")
    for key in ("COMPOSE_ENV_FILES", "COMPOSE_PROFILES", "COMPOSE_REMOVE_ORPHANS"):
        env.pop(key, None)

    def compose(*cmd, capture=False):
        return docker("compose", "-p", "castwell-home", "-f", "compose.yaml", *cmd, env=env, capture=capture)

    if args.action == "stop":
        compose("down")
        return
    if args.action == "status":
        compose("ps")
        check_https(ip, port)
        compose("exec", "-T", "castwell", "python", "-m", "castwell.home_resources")
        return
    private_directory()
    if args.action == "setup":
        compose("build", "castwell")
        compose("run", "--rm", "--no-deps", "prepare")
        CONFIG.write_text(json.dumps({"ip": ip, "port": port, "gguf": str(gguf.absolute()),
                                      "whisper": str(whisper.absolute())}) + "\n", encoding="utf-8")
    image = json.loads(compose("config", "--format", "json", capture=True))["services"]["gateway"]["image"]
    credentials(image, rotate=args.action == "rotate")
    if args.action in {"setup", "rotate"}:
        # Caddy reads its hash and configuration only at startup. Recreate both
        # members of the shared namespace without removing any persistent volumes.
        compose("down")
    compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "360")
    certificate = compose("exec", "-T", "gateway", "cat", "/data/caddy/pki/authorities/local/root.crt", capture=True)
    ssl.PEM_cert_to_DER_cert(certificate)
    ROOT_CA.write_text(certificate, encoding="ascii", newline="\n")
    check_https(ip, port)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "start", "status", "stop", "rotate"])
    parser.add_argument("--ip", help="Host LAN IPv4 address. First setup defaults to 127.0.0.1.")
    parser.add_argument("--port", type=int, help="HTTPS port, initially 8843")
    parser.add_argument("--gguf", type=Path, help="Pinned local Qwen GGUF")
    parser.add_argument("--whisper", type=Path, help="Materialized large-v3 directory")
    try:
        manage(parser.parse_args())
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Home command failed. {exc}\n")


if __name__ == "__main__":
    main()
