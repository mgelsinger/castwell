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
import tempfile

if __package__:
    from .home_models import ensure_models
else:
    from home_models import ensure_models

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


def write_private(path, content, *, gateway=False):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as stream:
        temp = Path(stream.name)
        try:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        except BaseException:
            stream.close()
            temp.unlink(missing_ok=True)
            raise
    try:
        if os.name != "nt" and gateway:
            temp.chmod(0o644)  # A bind mount read by Caddy's UID in the private directory.
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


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
    write_private(PASSWORD, (password + "\n").encode("ascii"))
    write_private(LOGIN, ("castwell " + hashed + "\n").encode("ascii"), gateway=True)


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


def require_volumes(*names):
    volumes = set(docker("volume", "ls", "--format", "{{.Name}}", capture=True).splitlines())
    missing = ["castwell-home_" + name for name in names if "castwell-home_" + name not in volumes]
    if missing:
        raise RuntimeError("Missing Docker storage (" + ", ".join(missing)
                           + "). Check the Docker context or restore your backup before continuing.")


def check_first_setup():
    # Compose reuses matching volume names even when the host settings are gone.
    # An interrupted setup already has a login by the time it creates these volumes.
    volumes = set(docker("volume", "ls", "--format", "{{.Name}}", capture=True).splitlines())
    existing = {"castwell-home_library", "castwell-home_certificates"} & volumes
    if existing and not (LOGIN.is_file() and PASSWORD.is_file()):
        raise RuntimeError("Found existing Castwell storage without the matching host configuration. "
                           "Check the Docker context and restore the private host configuration before setup.")


def require_idle(compose):
    if not compose("ps", "--status", "running", "-q", "castwell", capture=True).strip():
        return
    # In-container loopback also works if the host IP changed or the login was lost.
    read = ("import urllib.request as u; "
            "print(u.build_opener(u.ProxyHandler({})).open('http://127.0.0.1:8000/api/health', "
            "timeout=6).read().decode())")
    try:
        state = json.loads(compose("exec", "-T", "castwell", "python", "-c", read, capture=True))
        idle = (state["status"] == "ok" and state["queue"]["total"] == 0
                and state["refresh_running"] is False and state.get("transfers_active", 0) == 0)
    except (subprocess.CalledProcessError, KeyError, TypeError, ValueError):
        raise RuntimeError("Cannot verify idle state. Check Docker logs or use stop --force for recovery.") from None
    if not idle:
        raise RuntimeError("Castwell is busy. Wait for jobs, transfers and feed refreshes to finish.")


def verify_certificate(certificate):
    der = ssl.PEM_cert_to_DER_cert(certificate)
    if ROOT_CA.exists():
        if ssl.PEM_cert_to_DER_cert(ROOT_CA.read_text(encoding="ascii")) != der:
            raise RuntimeError("The home root certificate changed. Check your certificate volume and backup. "
                               "The saved certificate was preserved.")
    else:
        write_private(ROOT_CA, certificate.encode("ascii"))


def manage(args):
    settings = json.loads(CONFIG.read_text(encoding="utf-8")) if CONFIG.is_file() else {}
    ip = address(args.ip or settings.get("ip", "127.0.0.1"))
    port = args.port if args.port is not None else settings.get("port", 8843)
    if type(port) is not int or not 1024 <= port <= 65535:
        raise ValueError("Choose a port between 1024 and 65535.")
    if args.action != "setup" and not settings:
        raise ValueError("Run setup first.")
    download = getattr(args, "download_models", False)
    if args.action != "setup" and (args.ip or args.port is not None or args.gguf or args.whisper or download):
        raise ValueError("Network and model options are only used during setup.")
    if getattr(args, "force", False) and args.action != "stop":
        raise ValueError("Only stop accepts --force.")
    if bool(getattr(args, "output", None)) != (args.action == "backup"):
        raise ValueError("Use backup --output FILE.zip to back up a stopped library.")
    check_engine()
    if not settings:
        check_first_setup()
    gguf = args.gguf or Path(settings.get("gguf", GGUF))
    whisper = args.whisper or Path(settings.get("whisper", WHISPER))
    stage = not settings or download or args.gguf is not None or args.whisper is not None
    if args.action == "setup" and stage:
        if download:
            ensure_models(gguf, whisper)
        files = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.json"]
        for file in [gguf] + [whisper / name for name in files]:
            if not file.is_file() or file.is_symlink():
                raise ValueError(f"Missing regular model file at {file}. Use setup --download-models or see docs/home.md.")
    # Ignore settings belonging to a separate local Compose installation.
    env = dict(os.environ, CASTWELL_HOME_IP=ip, CASTWELL_HOME_PORT=str(port),
               CASTWELL_LOGIN_FILE=LOGIN.as_posix(), CASTWELL_GGUF=gguf.resolve().as_posix(),
               CASTWELL_WHISPER=whisper.resolve().as_posix(), COMPOSE_DISABLE_ENV_FILE="1")
    for key in ("COMPOSE_ENV_FILES", "COMPOSE_PROFILES", "COMPOSE_REMOVE_ORPHANS"):
        env.pop(key, None)

    def compose(*cmd, capture=False):
        return docker("compose", "-p", "castwell-home", "-f", "compose.yaml", *cmd, env=env, capture=capture)

    if args.action == "stop":
        if not getattr(args, "force", False):
            require_idle(compose)
        compose("down")
        return
    if args.action == "backup":
        if compose("ps", "-q", capture=True).strip():
            raise RuntimeError("Stop the home server before backing up its library.")
        require_volumes("library")
        if __package__:
            from .home_backup import backup_library
        else:
            from home_backup import backup_library
        backup_library(args.output)
        return
    if args.action == "status":
        compose("ps")
        check_https(ip, port)
        compose("exec", "-T", "castwell", "python", "-m", "castwell.home_resources")
        return
    private_directory()
    if settings:
        require_volumes("library", "certificates", *([] if stage else ["weights"]))
        if not ROOT_CA.is_file():
            raise RuntimeError("Missing saved home certificate. Restore your private configuration backup.")
        if args.action != "rotate" and not (LOGIN.is_file() and PASSWORD.is_file()):
            raise RuntimeError("Missing home login. Restore your private configuration or use rotate.")
    if args.action == "setup":
        compose("build", "castwell")
        if stage:
            compose("run", "--rm", "--no-deps", "prepare")
        else:
            compose("run", "--rm", "--no-deps", "verify")
    image = json.loads(compose("config", "--format", "json", capture=True))["services"]["gateway"]["image"]
    if args.action == "start":
        # Starting an already running server must never replace an active worker.
        compose("up", "-d", "--no-build", "--no-recreate", "--wait", "--wait-timeout", "360")
    else:
        require_idle(compose)
        old = {p: p.read_bytes() for p in (PASSWORD, LOGIN) if args.action == "rotate" and p.is_file()}
        try:
            credentials(image, rotate=args.action == "rotate")
            require_idle(compose)
            compose("down")
            compose("up", "-d", "--no-build", "--wait", "--wait-timeout", "360")
            verify_certificate(compose("exec", "-T", "gateway", "cat",
                                       "/data/caddy/pki/authorities/local/root.crt", capture=True))
            check_https(ip, port)
        except BaseException:
            if len(old) == 2:
                for path, data in old.items():
                    write_private(path, data, gateway=path == LOGIN)
                print("Previous login restored on disk. Run stop then start before signing in.")
            raise
        if args.action == "setup":
            saved = {"ip": ip, "port": port, "gguf": str(gguf.absolute()), "whisper": str(whisper.absolute())}
            write_private(CONFIG, (json.dumps(saved) + "\n").encode())
        return
    check_https(ip, port)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["setup", "start", "status", "stop", "rotate", "backup"])
    parser.add_argument("--download-models", action="store_true", help="Download missing pinned models during setup (about 20 GB)")
    parser.add_argument("--output", type=Path, help="Private ZIP path for a stopped library backup")
    parser.add_argument("--force", action="store_true", help="Emergency stop even when the server is busy or unreachable")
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
