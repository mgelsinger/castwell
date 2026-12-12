"""Read the running Linux container's resource limits without loading either model."""
from __future__ import annotations

import json
import os
from pathlib import Path
import subprocess
from urllib.request import build_opener, ProxyHandler


def limits(cgroup=Path("/sys/fs/cgroup"), meminfo=Path("/proc/meminfo")):
    """Report affinity, VM/host RAM, and any additional cgroup v2 ceilings."""
    cpu = memory = ram = "unknown"
    try:
        quota, period = (cgroup / "cpu.max").read_text().split()
        cpu = "none" if quota == "max" else f"{int(quota) / int(period):g} CPUs"
    except (OSError, ValueError, ZeroDivisionError):
        pass
    try:
        limit = (cgroup / "memory.max").read_text().strip()
        memory = "none" if limit == "max" else f"{int(limit) / 2**30:.1f} GiB"
    except (OSError, ValueError):
        pass
    for line in meminfo.read_text().splitlines():
        if line.startswith("MemTotal:"):
            ram = f"{int(line.split()[1]) / 2**20:.1f} GiB"
            break
    return (f"CPU threads visible  {len(os.sched_getaffinity(0))}    Container CPU quota  {cpu}\n"
            f"Linux memory  {ram}    Container memory limit  {memory}")


def classifier_state():
    # /models would reload sleeping weights and compete with speech for GPU memory.
    try:
        with build_opener(ProxyHandler({})).open("http://127.0.0.1:8089/props", timeout=2) as response:
            sleeping = json.load(response).get("is_sleeping")
            if type(sleeping) is bool:
                return "sleeping" if sleeping else "awake"
    except (OSError, ValueError, AttributeError):
        pass
    return "unavailable"


def main():
    print(limits())
    print(f"Classifier on CUDA0  {classifier_state()}")
    try:
        print(subprocess.check_output([
            "nvidia-smi", "--query-gpu=index,name,memory.total,memory.free,utilization.gpu",
            "--format=csv",
        ], text=True, timeout=8).strip())
    except (OSError, subprocess.SubprocessError):
        print("GPU statistics unavailable. Check NVIDIA container support and driver access.")


if __name__ == "__main__":
    main()
