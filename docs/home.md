# Castwell at home

One NVIDIA PC runs Castwell, Whisper large-v3 and Qwen3.8-27B. Other devices use a browser on your home network. Everyone with the login can access the entire workspace, including uploads, private subscriptions, settings, downloads and edits. Share the login only with people you trust with all of that data.

## Prepare the PC once

Use a Linux x86-64 Docker engine with Compose 2.30 or newer, Python 3.10+ on the host and a compatible NVIDIA driver. Windows uses [Docker Desktop with WSL 2 GPU support](https://docs.docker.com/desktop/features/gpu/). Native Linux needs [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). The tested GPU is a 24 GB RTX 3090 Ti. Close GPU-heavy apps for startup and processing. No CPU inference fallback is available. Allow roughly 30 GB of Docker storage for the application and models, plus working space, audio and the original weights.

1. Find the PC's private IPv4 address with `ipconfig` on Windows or `ip address` on Linux. Reserve the address in your router if possible. Use a trusted home network. Do not forward the port from the internet.
2. If the two pinned models are already in the project's standard cache, skip the downloads. Otherwise prepare the files below or supply your existing files with `--gguf FILE --whisper DIRECTORY`. Setup verifies the expected hashes, copies missing files to Docker once, and mounts them read-only when running. Whisper files must be ordinary files. A Hugging Face snapshot with links into a separate blob directory needs a materialized copy.
3. From the project root, run setup. Substitute the host's own address for the example. Without an IP on first setup the site stays on 127.0.0.1. Use `--port` to change 8843. The helper binds a single private address and never opens firewall ports or changes system trust.

```bash
# Only for a new machine without weights, about 20 GB of model downloads
python -m pip install requests "huggingface-hub>=1,<2"
python scripts/setup_qwen38_dense_local.py
hf download Systran/faster-whisper-large-v3 --revision edaa852ec7e145841d8ffdb056a99866b5f0a478 config.json model.bin preprocessor_config.json tokenizer.json vocabulary.json --local-dir .local/home-whisper
python scripts/home.py setup --ip 192.168.1.25 --whisper .local/home-whisper
```

For the standard cache, use `python scripts/home.py setup --ip 192.168.1.25` directly. The helper builds locally, starts both containers, waits for the GPU checks, then checks certificate trust and login over HTTPS. No hosted AI credentials are needed. The [pinned llama.cpp CUDA build](https://github.com/ggml-org/llama.cpp/releases/tag/b11146) shares the GPU with Whisper through [idle sleep](https://github.com/ggml-org/llama.cpp/blob/b11146/tools/server/README.md#sleeping-on-idle). It can take time to wake for each episode.

## Connect a phone, tablet or computer

1. Find the files printed by setup in `%LOCALAPPDATA%\CastwellHome` on Windows or `~/.config/castwell-home` on Linux. The username is **castwell**. Open `password.txt` on the host and save the password in your password manager. Keep that file private. Only the hash file is mounted into the gateway.
2. Transfer **only Castwell-Home.crt** directly from the host to the devices you trust. Verify its SHA256 certificate fingerprint against `python scripts/home.py status`. [Caddy local HTTPS](https://caddyserver.com/docs/automatic-https#local-https) uses a private certificate authority. Trusting a root gives that authority broad power on a device. Protect the Docker certificate volume, never share its private keys, and remove the root from devices when retiring the server. If your device can't trust it, use a trusted certificate on your own authenticated gateway.
3. Install the certificate as a trusted root on each client. For iPhone and iPad follow [Apple's instructions for manually installed certificates](https://support.apple.com/en-us/102390). For Android see [install certificates](https://support.google.com/pixelphone/answer/2844832). On Windows use the current user's Trusted Root Certification Authorities store. Some browsers and podcast players have separate trust or authentication requirements.
4. On the same home network open the printed HTTPS address, for example `https://192.168.1.25:8843/`. Check the exact address and resolve certificate warnings before entering credentials. Sign in and bookmark it. The browser offers the full workflow. Library RSS needs a player that supports the certificate and authenticated feed and media requests. Never put the password in a URL.

## Daily use

Keep Docker running and the PC awake. The phone can leave the site after a job queues. A disconnected client does not stop processing. One shared queue processes jobs serially. All devices see the same show preferences, saved approvals and playback position. Pause before switching devices and reopen the episode after refreshing. Simultaneous active playback uses the last saved position. Browser cut saves and revision restores reject stale changes. Copy any unsaved draft before reloading. Older direct API clients may still omit the edit token.

Use **Remove ads** for proposals or **Keep original** per podcast. Listen before approving, including any transcript coverage warnings. Fast mode always needs review. Network playback, CUDA operation and a successful export do not establish episode accuracy or a particular processing speed.

## Manage and recover

Run these commands from the project root. Let jobs, exports and feed refresh finish before stopping, rebuilding or rotating credentials.

| Command | Effect |
| --- | --- |
| `python scripts/home.py status` | Show containers and verify HTTPS with and without the login |
| `python scripts/home.py stop` | Take the site down and keep all volumes |
| `python scripts/home.py start` | Start the existing image without rebuilding or downloading weights |
| `python scripts/home.py rotate` | Generate a new password and recreate the services |
| `python scripts/home.py setup --ip 192.168.1.25` | Rebuild, verify local models and update the saved address |
| `docker logs castwell-home-castwell-1 --tail 40` | Inspect recent startup, CUDA and offload messages |

The separate project uses `castwell-home_library` for SQLite and recordings, `castwell-home_weights` for verified model copies, and `castwell-home_certificates` for the private CA and site certificates. Back up the stopped library volume, protect the certificate backup like a private key and keep the login directory private. Never use volume removal as an update procedure. Existing desktop data and other Docker projects are separate. Never run two servers against a single library. The home service restarts with Docker unless explicitly stopped.

If the site works on the PC only, check the address, guest Wi-Fi isolation and inbound firewall policy for that PC and TCP port on the home subnet. If authentication fails, check the saved password or rotate it. If startup fails during model loading, free GPU memory and check Docker GPU access and the driver. The server verifies all model hashes, CUDA float16 execution, GPU speech activity detection and full GPU layer offload before opening the application. The normal `compose.yaml` remains a separate loopback-only installation without the managed classifier or login.
