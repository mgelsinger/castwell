"""Back up one stopped Castwell library to a private, unencrypted ZIP file."""
from __future__ import annotations

from contextlib import closing
import csv
import hashlib
import os
from pathlib import Path, PurePosixPath
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parents[1]
VOLUME = "castwell-home_library"
DATABASE = "library.sqlite3"
DB_FILES = (DATABASE, DATABASE + "-wal", DATABASE + "-shm", DATABASE + "-journal")


def _archive(root, output):
    """Inside the isolated Linux container, share the lock that excludes live writers."""
    import fcntl

    lock = root / "runtime" / "backend.lock"
    if lock.is_symlink() or not lock.is_file() or not (root / DATABASE).is_file():
        raise RuntimeError("This volume is missing the Castwell library or its lock.")
    with lock.open("rb") as handle:
        fcntl.flock(handle, fcntl.LOCK_SH | fcntl.LOCK_NB)
        with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
            for name in DB_FILES:
                path = root / name
                if path.is_symlink() or (path.exists() and not path.is_file()):
                    raise RuntimeError("Invalid SQLite file.")
                if path.is_file():
                    archive.write(path, name)
            # Skip runtime files, upload and export scratch directories. Neither
            # the login, certificate volume nor classifier weights are mounted.
            episodes = root / "episodes"
            if episodes.is_symlink() or (episodes.exists() and not episodes.is_dir()):
                raise RuntimeError("Invalid episode directory.")
            if episodes.is_dir():
                def fail(error):
                    raise error

                for directory, dirs, files in os.walk(episodes, onerror=fail):
                    for entry in dirs + files:
                        path = Path(directory, entry)
                        if path.is_symlink() or not (path.is_file() or path.is_dir()):
                            raise RuntimeError("Unsupported file in the episode library.")
                        if path.is_file():
                            archive.write(path, path.relative_to(root).as_posix())


def _stopped():
    name = subprocess.check_output(["docker", "volume", "inspect", "--format", "{{.Name}}", VOLUME],
                                   text=True, timeout=20).strip()
    if name != VOLUME:
        raise RuntimeError("Home library volume was not found.")
    active = subprocess.check_output(["docker", "ps", "--filter", "volume=" + VOLUME, "--quiet"],
                                     text=True, timeout=20)
    if active.strip():
        raise RuntimeError("Stop all containers using the Castwell home library before making a backup.")


def _stream(archive):
    _stopped()
    # Pass this script on stdin. Only the archive crosses stdout. Mask the
    # image's /models VOLUME so Docker creates no anonymous persistent volume.
    command = ["docker", "run", "--rm", "-i", "--pull=never", "--network", "none", "--read-only",
               "--no-healthcheck", "--user", "10001:10001", "--cap-drop=ALL", "--env", "NVIDIA_VISIBLE_DEVICES=void",
               "--security-opt=no-new-privileges:true", "--tmpfs", "/models:ro,size=1m",
               "--mount", f"type=volume,source={VOLUME},target=/data,readonly,volume-nocopy",
               "--entrypoint", "python", "castwell:home", "-I", "-B", "-", "--archive"]
    with archive.open("xb") as output:
        if os.name != "nt":
            os.fchmod(output.fileno(), 0o600)
        subprocess.run(command, input=Path(__file__).read_bytes(), stdout=output, check=True)
        output.flush()
        os.fsync(output.fileno())
    _stopped()


def _verify(archive, workspace):
    """Read every member, verifying CRC. Open SQLite only in the private scratch directory."""
    seen = set()
    with zipfile.ZipFile(archive) as source:
        for member in source.infolist():
            name = member.filename
            path = PurePosixPath(name)
            if (name.casefold() in seen or path.is_absolute() or name != path.as_posix()
                    or ".." in path.parts or "\\" in name or ":" in name or member.is_dir()
                    or not stat.S_ISREG(member.external_attr >> 16)
                    or member.compress_type != zipfile.ZIP_STORED
                    or not (name in DB_FILES or name.startswith("episodes/"))):
                raise ValueError("Unsafe or unexpected file in the backup.")
            seen.add(name.casefold())
            with source.open(member) as reader:
                if name in DB_FILES:
                    with (workspace / name).open("xb") as output:
                        shutil.copyfileobj(reader, output, 1024**2)
                else:
                    while reader.read(4 * 1024**2):
                        pass
    if DATABASE not in seen:
        raise ValueError("No Castwell database in the backup.")
    # Allow SQLite to recover any WAL in the scratch copy. Never change the ZIP.
    with closing(sqlite3.connect(workspace / DATABASE)) as db:
        db.execute("PRAGMA trusted_schema=OFF")
        tables = {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if not {"episodes", "feeds", "settings", "podcasts", "cut_revisions"} <= tables:
            raise ValueError("This is not a Castwell library.")
        if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
            raise ValueError("The library database failed integrity checks.")
        return db.execute("SELECT COUNT(*) FROM episodes").fetchone()[0]


def _private_workspace(workspace):
    if os.name == "nt":
        row = subprocess.check_output(["whoami.exe", "/user", "/fo", "csv", "/nh"], text=True)
        sid = next(csv.reader(row.splitlines()))[1]
        subprocess.run(["icacls.exe", str(workspace), "/inheritance:r", "/grant:r",
                        f"*{sid}:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"], check=True, stdout=subprocess.DEVNULL)
    else:
        workspace.chmod(0o700)


def backup_library(destination: Path):
    """Write a validated, private ZIP to a previously unused destination."""
    destination = destination.expanduser()
    if destination.suffix.lower() != ".zip" or destination.exists() or destination.is_symlink():
        raise ValueError("Choose an unused .zip file for the backup.")
    target = destination.resolve()
    if target.is_relative_to(ROOT) and not target.is_relative_to(ROOT / ".local"):
        raise ValueError("Keep backups outside the project or under .local.")
    if not target.parent.is_dir():
        raise ValueError("Choose an existing backup directory.")
    with tempfile.TemporaryDirectory(prefix=".castwell-backup-", dir=target.parent) as scratch:
        workspace = Path(scratch)
        _private_workspace(workspace)
        archive = workspace / "library.zip"
        _stream(archive)
        try:
            count = _verify(archive, workspace)
        except (zipfile.BadZipFile, sqlite3.Error, EOFError) as exc:
            raise RuntimeError("The archive or SQLite integrity check failed. No backup was published.") from exc
        digest = hashlib.sha256()
        with archive.open("rb") as data:
            for chunk in iter(lambda: data.read(4 * 1024**2), b""):
                digest.update(chunk)
        # A hard link publishes only verified bytes, atomically, with the
        # original private permissions. It cannot overwrite a competing file.
        os.link(archive, target)
    print(f"Verified library backup at {target}\nEpisodes  {count}\nSHA256  {digest.hexdigest()}")
    print("This ZIP can contain private subscriptions and audio. Keep it private. "
          "For recovery, verify the checksum and extract offline into a fresh, empty test volume.")


if __name__ == "__main__" and sys.argv[1:] == ["--archive"]:
    _archive(Path("/data"), sys.stdout.buffer)
