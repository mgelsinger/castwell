# Operating Castwell at home

<a id="start-the-suite-on-windows"></a>

## Run Castwell on a home network

Use the [authenticated Docker setup](home.md). It is the only supported deployment, including on Windows with Docker Desktop and WSL 2. One host runs the queue and CUDA models. Phones, tablets and computers use the same HTTPS address. Everyone with the login has full access to the shared library. Keep the gateway private to your home network and leave the application and classifier ports unpublished.

For a new server, substitute the host's private IPv4 address and run these commands from the project folder. Omit `--download-models` when the pinned files are already in the standard cache.

```bash
python scripts/home.py setup --ip 192.168.1.25 --download-models
python scripts/home.py status
```

[Connect each device](home.md#connect-a-phone-tablet-or-computer) using the verified certificate. For an earlier installation, read [how to preserve the old library](windows.md) before changing anything.

## Run the installation check

1. Run `python scripts/home.py status`. Check that the containers are running, HTTPS rejects anonymous access and the saved login works. Compare the certificate fingerprint against the certificate on each device.
2. From another device on the same home network, sign in, open an episode, seek, pause and download the original. Reopen the episode on the first device after the library refreshes and check the saved position.
3. Prepare a short episode with **Remove ads**. Confirm that a transcript appears, the episode waits for review and no cut is silently approved. Check a known edit and listen to the export. Verify the original still plays.
4. When idle, run `python scripts/home.py stop`, then `python scripts/home.py start`. Repeat the status check. Verify the library, cuts, playback position and exported file survived.

If a device cannot reach the site, check the saved IP address, home network isolation and firewall scope. For model startup failures, [check the GPU and memory available to Docker](home.md#check-performance). A sleeping classifier between jobs is normal. GPU-heavy applications can leave too little memory for the 27B model. There is no CPU inference fallback.

## Manage batches and playback

- **Queueing.** Each episode captures its show's ad preference when queued. Changing the preference later affects new jobs and preferred playback. The queue processes one episode at a time while the host stays awake. Closing the browser leaves queued work running.
- **Selection.** The library displays 48 matches at a time. **Select matching episodes** includes all matching pages. Downloads and preparation ask for confirmation at 50 or more episodes.
- **Review.** Use **Hear start** and **Hear end** to audition the original around a boundary without changing your listening position. Inspect flagged gaps, correct any errors and save. Use **I've listened and addressed any missed ads** only after listening to every flagged passage. An unapproved suggestion or unresolved coverage warning can leave a partial export out of preferred playback and RSS.
- **Edits.** Saving new cuts or replacing a transcript invalidates the prior cleaned export. Restore an earlier cut revision if needed, then render again. Browser saves and restores reject stale edits made against an older version. Copy your draft before reloading.
- **Downloads.** A ZIP accepts up to 500 episodes and 10 GiB of audio and transcript content. Check `report.json` for unavailable versions or omitted transcripts. Smaller batches need less temporary disk space.
- **Playback.** Pause before switching devices. Reopen after the library refreshes to pick up shared progress. If two devices play simultaneously, the last saved position wins. Library RSS needs a player that trusts the certificate and authenticates both feed and audio requests. Keep passwords out of URLs.
- **Recovery.** Retry only failed or interrupted jobs. Retries can reuse downloaded audio and valid transcripts. Request new ad detection explicitly when you intend to replace prior decisions.

## Full podcast acceptance

The detector targets sponsor, product and affiliate reads, including humorous ones, and distinct podcast promos. It should preserve fake ads, unpaid jokes, ordinary conversation, current-show navigation and short recommendations woven into the discussion. **Every proposed cut requires human review.**

1. Keep the original recording for comparison. Ads can vary by region, time and download. Include genuine host reads, unpaid parodies and an episode without commercials in your test set.
2. Queue a mixed batch and verify that **Keep original** skips detection while **Remove ads** produces reviewable suggestions or a clear error.
3. Compare the complete original with the proposals. Record missed ads, suggested cuts to the show, gaps and boundary errors. Check quiet passages as well as speech.
4. Approve only the intended intervals, export and listen around every splice, including the opening and ending. Check the ZIP report and the preferred playback version on another device.

## What has been validated

The [December 12 Docker checks](evaluations/2026-12-12-home-docker.md) used a 24 GB RTX 3090 Ti. Two of four episodes met the five-minute goal. The two short episodes took 11:12 and 13:25 per audio hour. On the 79:55.01 development recording, fresh transcription, two classification passes and a preview render took **6:06.43**, equivalent to **4:35.11 per audio hour**. Review was ready after 5:14.28. Timing started on a ready server and excluded provisioning, startup, client network transfer, manual review and shutdown.

The 18 proposed intervals preserved all 12 previously annotated protected passages, including the rutabaga parody. The contextual recommendation stayed and the standalone catalogue invitation was selected. Seven transcript gaps totaling 52.43 seconds still required listening. The goal of at most five audible ad seconds per hour with no show loss remains unverified.

The [October Windows comparison](evaluations/2026-10-31-current-policy-cuda.md) used the same recording under different startup conditions. Docker proposed removing a 1.62-second ad ending the earlier run retained. The [July listening record](evaluations/2026-10-31-listening-corrections.md) covers two corrected v9 transitions. July v10 was deferred. The Docker checks used emulated mobile layouts and a second container client. A physical phone on home Wi-Fi remains a separate check.

## Backup and recovery

Pause playback and let active jobs, transfers and feed refreshes finish. Use an unused filename in an existing private directory outside the checkout. On Windows, for example, substitute a path such as `D:\Backups\castwell-december.zip`. The destination filesystem needs hard links and enough free space for the full library plus a temporary database copy.

```bash
python scripts/home.py stop
python scripts/home.py backup --output /private/path/castwell-december.zip
python scripts/home.py start
```

The backup command requires a stopped library. It mounts that volume read-only, checks every ZIP entry and runs a SQLite integrity check on a temporary copy. Record the printed SHA256 separately. This is an **unencrypted** archive that may contain private feed access tokens. Protect it accordingly. If updating, use `setup` in place of the final `start`.

| Preserve | Why |
| --- | --- |
| `castwell-home_library` | The backup ZIP includes SQLite state, transcripts, history, originals and edited audio. A database-only copy omits recordings. |
| `castwell-home_certificates` | Back up this volume separately. The ZIP excludes the private signing keys and site certificates. Protect this backup like a private key. |
| [Private host configuration](home.md#manage-and-recover) | Retain the saved address, model paths and login files outside the project folder. |
| `castwell-home_weights` and host model files | Preserve verified copies if you want to avoid downloading the models again. |

Keep the backup outside the live volumes. Never delete volumes as an update procedure or connect two servers to one library. After updating the project, use `python scripts/home.py setup` to rebuild with saved settings. Use `python scripts/home.py start` to restart an existing build.

For recovery, stop the project and preserve the failed state separately. Check the archive SHA256 against your saved value. Extract a trusted backup into an empty staging volume with `library.sqlite3` at its root and files owned by UID/GID 10001. Verify the data using the matching application version on a separate Docker engine before replacing any volume. Keep the library at `/data` inside the container because media paths are absolute. Restore the private host configuration and certificate volume separately. Repeat the installation check before queuing new work. See [management commands](home.md#manage-and-recover) for credential rotation and troubleshooting.
