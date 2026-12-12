# Castwell at home with Docker

One NVIDIA PC runs Castwell, Whisper large-v3 and Qwen3.8-27B. Other devices use a browser on your home network. Everyone with the login can access the entire workspace, including uploads, private subscriptions, settings, downloads and edits. Share the login only with people you trust with all of that data.

## Prepare the PC once

Use a Linux x86-64 Docker engine with Compose 2.30 or newer, Python 3.10+ on the host and a compatible NVIDIA driver. Windows uses [Docker Desktop with WSL 2 GPU support](https://docs.docker.com/desktop/features/gpu/). Native Linux needs [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). The tested GPU is a 24 GB RTX 3090 Ti. Close GPU-heavy apps for startup and processing. No CPU inference fallback is available. Allow roughly 30 GB of Docker storage for the application and models, plus working space, audio and the original weights.

1. Find the PC's private IPv4 address with `ipconfig` on Windows or `ip address` on Linux. Reserve the address in your router if possible. Use a trusted home network. Do not forward the port from the internet.
2. Keep this project in a stable folder. The gateway reads its Caddyfile from there. Allow about 21 GB for the local download cache and at least 30 GB inside Docker for the image and model copies. Leave additional space for the build cache, updates and audio.
3. Run setup from the project root. Replace the example IP with the PC's own address. Omitting the address on the first run restricts the site to 127.0.0.1. Use `--port` to change 8843. The helper binds one private address. It never opens firewall ports or changes system trust.

```bash
python scripts/home.py setup --ip 192.168.1.25 --download-models
python scripts/home.py status
```

Setup uses the Python standard library. The download option fetches only missing [pinned model files](local-models.md) over direct HTTPS and resumes partial transfers. Run the same command to retry after an interruption. Existing files with an unexpected checksum are left in place. Use new paths or move invalid files aside before retrying. The cache and backup destinations need a local filesystem that supports hard links.

If the standard cache already has the models, omit `--download-models`. Alternatively supply a regular GGUF file and materialized speech-model folder with `--gguf FILE --whisper DIRECTORY`. Symlink-only Hugging Face snapshots need a materialized copy. Setup stages verified files into a persistent Docker volume and mounts them read-only during use.

The helper builds locally, starts both containers, waits for the GPU checks and verifies the certificate and login over HTTPS. No hosted AI credentials are needed. The [pinned llama.cpp CUDA build](https://github.com/ggml-org/llama.cpp/releases/tag/b11146) releases GPU memory through idle sleep so Whisper can use the same GPU. It can take time to wake for each episode.

## Connect a phone, tablet or computer

1. Find the files printed by setup in `%LOCALAPPDATA%\CastwellHome` on Windows or `~/.config/castwell-home` on Linux. The username is **castwell**. Open `password.txt` on the host and save the password in your password manager. Keep that file private. Only the hash file is mounted into the gateway.
2. Transfer **only Castwell-Home.crt** directly from the host to the devices you trust. Verify its SHA256 certificate fingerprint against `python scripts/home.py status`. [Caddy local HTTPS](https://caddyserver.com/docs/automatic-https#local-https) uses a private certificate authority. Trusting a root gives that authority broad power on a device. Protect the Docker certificate volume, never share its private keys, and remove the root from devices when retiring the server. If your device can't trust it, use a trusted certificate on your own authenticated gateway.
3. Install the certificate as a trusted root on each client. For iPhone and iPad follow [Apple's instructions for manually installed certificates](https://support.apple.com/en-us/102390). For Android see [install certificates](https://support.google.com/pixelphone/answer/2844832). On Windows use the current user's Trusted Root Certification Authorities store. Some browsers and podcast players have separate trust or authentication requirements.
4. On the same home network open the printed HTTPS address, for example `https://192.168.1.25:8843/`. Check the exact address and resolve certificate warnings before entering credentials. Sign in and bookmark it. The browser offers the full workflow. Library RSS needs a player that supports the certificate and authenticated feed and media requests. Never put the password in a URL.

## Daily use

Use a private browser profile on shared devices. The browser can remember the shared HTTP login until closed. Episode art may load directly from a publisher on each device.

Keep Docker running and the PC awake. The phone can leave the site after a job queues. A disconnected client does not stop processing. One shared queue processes jobs serially. All devices see the same show preferences, saved approvals and playback position. Pause before switching devices and reopen the episode after refreshing. Simultaneous active playback uses the last saved position. Browser cut saves and revision restores reject stale changes. Copy any unsaved draft before reloading. Older direct API clients may still omit the edit token.

Use **Remove ads** for proposals or **Keep original** per podcast. Listen before approving, including any transcript coverage warnings. Bulk selection skips sub-second AI suggestions and flags some acknowledgments and member teasers for individual review. Such passages can be editorial or promotional. Delete a false suggestion to keep the audio. Review is always required.

## Check performance

Run `python scripts/home.py status` while idle or during a job. It reports Linux memory, visible CPU threads, container CPU and memory limits, classifier state and NVIDIA board usage. The check does not wake either model. A sleeping classifier is normal between jobs and during speech recognition. Free video memory includes the effect of other applications on the PC.

The default project requests all GPUs with no container CPU quota or memory limit. Castwell uses CUDA0 for inference, one episode at a time. Keep the main GPU free for processing. FFmpeg and other audio and file tasks use the host CPU. On Windows the Linux memory figure is the shared WSL pool, so it can be smaller than installed RAM. Check free space on the drive holding Docker Desktop's data disk as well as the drive containing your project.

## Manage and recover

Run these commands from the project root. The helper selects `compose.yaml` and supplies the saved private address and login file. Bare `docker compose up` requires those values and will fail if they are missing. The helper ignores local Compose overrides and dotenv files. Let jobs, exports and feed refresh finish before stopping, rebuilding or rotating credentials.

| Command | Effect |
| --- | --- |
| `python scripts/home.py status` | Check containers, HTTPS, login protection and available hardware |
| `python scripts/home.py stop` | Check for active jobs, transfers and refreshes before stopping. Keep all volumes |
| `python scripts/home.py backup --output /private/path/library.zip` | Save the stopped library and verify the ZIP and database. Use an unused filename in an existing private directory |
| `python scripts/home.py start` | Start the existing image without rebuilding or downloading weights |
| `python scripts/home.py rotate` | Generate a new password and recreate the services |
| `python scripts/home.py setup` | Rebuild from updated source and check model files using the saved settings |
| `python scripts/home.py setup --ip 192.168.1.25` | Rebuild, verify local models and update the saved address |
| `docker logs castwell-home-castwell-1 --tail 40` | Inspect recent startup, CUDA and offload messages |

The separate project uses `castwell-home_library` for SQLite and recordings, `castwell-home_weights` for verified model copies, and `castwell-home_certificates` for the private CA and site certificates. Back up the stopped library volume, protect the certificate backup like a private key and keep the login directory private. Never use volume removal as an update procedure. Existing desktop data and other Docker projects are separate. Never run two servers against a single library. The home service restarts with Docker unless explicitly stopped.

If the site works on the PC only, check the address, guest Wi-Fi isolation and inbound firewall policy for that PC and TCP port on the home subnet. If authentication fails, check the saved password or rotate it. If startup fails during model loading, free GPU memory and check Docker GPU access and the driver. The server verifies all model hashes, CUDA float16 execution, GPU speech activity detection and full GPU layer offload before opening the application.

### Upgrades and recovery

1. Pause listening, keep other devices idle, and wait for all jobs to finish. The maintenance check is a snapshot. Activity started afterward can still be interrupted. Use `python scripts/home.py stop` and [back up the library](production.md#backup-and-recovery) before updating. Reserve `stop --force` for an unresponsive server because it can interrupt work.
2. Replace the source files and run `python scripts/home.py setup`. An existing home installation uses the installed weights directly. It checks the hashes before startup without needing the original download folder. The previous `compose.home.yaml` name still resolves to this project.
3. Run `python scripts/home.py status` and verify the fingerprint. If setup finds existing storage without host credentials, or a saved certificate or volume is missing, check the active Docker context and restore the matching backup. Investigate any certificate change before trusting a replacement. The helper will not replace a saved root certificate.
4. For older standalone installations, read [how to preserve your data](windows.md). The home library is separate. Nothing is imported automatically.
