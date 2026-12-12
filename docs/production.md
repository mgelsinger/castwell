# Castwell production operation

## Run Castwell on a home network

Use the [Docker home setup](home.md) for access from phones, tablets and computers. One NVIDIA PC runs the queue, Whisper large-v3 and Qwen3.8-27B. The default `compose.yaml` publishes only the authenticated HTTPS gateway. Everyone with the login can read and edit the entire library. Keep the port private to the trusted home network.

Follow the [host and model instructions](home.md#prepare-the-pc-once) for a new installation. With the pinned models in the standard cache, run these commands from the project root using the PC's private IPv4 address.

```bash
python scripts/home.py setup --ip 192.168.1.25
python scripts/home.py status
```

Setup verifies model files, starts the services and checks GPU readiness. The status command checks the HTTPS certificate and both anonymous rejection and authenticated access. [Verify the certificate on each device](home.md#connect-a-phone-tablet-or-computer) before entering the generated password. Test a real episode, including playback, seeking and export, from another device on the same network.

Pause before switching devices. After the shared library refreshes, reopen the episode to resume. Simultaneous playback uses the latest saved position. If another device changes cuts, the browser rejects a stale save or revision restore. Copy your draft before reloading.

For one computer, use the [Windows installer or portable app](windows.md), the Windows source launcher below, or `docker compose -f compose.local.yaml up --build -d`. The local-only Compose file keeps the earlier loopback deployment separate. It provides neither login nor a managed classifier. Keep the local-only and native services on loopback.

## What has been validated

**Ad removal requires manual review.** The [December 12 Docker check](evaluations/2026-12-12-home-docker.md) measured 4:35.11 per audio hour on the full August recording, including fresh CUDA transcription, both classifier passes and rendering. The [October 31 Windows source run](evaluations/2026-10-31-current-policy-cuda.md) measured 4:49.60 on the same recording under different startup conditions. The July v10 rerun was deferred after a GPU-memory preflight block. Earlier v9 results cannot establish July v10 equivalence.

The owner accepted both corrected July v9 transition excerpts and clarified that brief recommendations woven into editorial conversation should stay. The detector targets sponsor, product and affiliate offers, including embedded or humorous reads, and standalone podcast promos and catalogue invitations. Both August runs preserved the contextual recommendation and full annotated rutabaga sketch. Docker proposed removing the 1.62-second ad ending that Windows retained. The five-residual-ad-seconds-per-hour target remains unverified by complete acoustic listening.

Both **0.5.6 Windows packages** passed CUDA speech transcription, native launch/shutdown, batch/export, relocation and installation/uninstallation checks. The packaged large classifier and speech/classifier handoff still need validation when sufficient GPU memory is free. The [package report](evaluations/2026-10-31-windows-promo-candidate.md) records the exact binary source revision, matching source archives, checksums, completed checks and deferred work. The packages have not been published to GitHub Releases.

Old AI analyses and queued profiles become stale when classifier policy versions change; explicitly saved manual decisions and original recordings remain available. Existing saved model/batch choices persist. The [listening record](evaluations/2026-10-31-listening-corrections.md), [0.5.5 package evidence](evaluations/2026-10-15-windows-source-candidate.md) and [October 17 Microsoft setup](evaluations/2026-10-17-microsoft-setup.md) retain their original scope. Choose the explicit fast source profile below to reproduce the measured configuration; normal source defaults are unchanged.

## Start the suite on Windows

For the portable app and full installer, follow [Windows desktop installation](windows.md). Both bundle CUDA inference runtimes and require NVIDIA hardware. The desktop launcher owns its services, verifies GPU execution, and stops instead of switching inference to CPU. Speech weights and classifier weights remain separate.

Use the installed project environment and pinned native llama.cpp/Qwen3.8 profile described in [local models](local-models.md). From the repository directory:

```powershell
.\scripts\start_suite.ps1 -ReviewedProfile
```

The source launcher honors every saved or explicitly selected speech model. A new library with `-ReviewedProfile` defaults to `large-v3`, the speech model used in the complete-recording test; other new source profiles retain `small.en`. `-ReviewedProfile` selects the compact scene and endpoint candidate with fixed bounded stage settings and manual approval by default; an explicitly saved approval preference persists. Model weights and FFmpeg must already be installed; the suite launcher does not download them or spend money on a provider. It verifies pinned model/runtime files, checks existing process ownership before reusing ports, and writes service state under `.local/runtime`.

To select the experimental whole-episode detector explicitly, use:

```powershell
.\scripts\start_suite.ps1 -FastProfile
```

`-FastProfile` selects the pinned Qwen3.8 CUDA service with a 32,768-token context and the `fast` detection policy. It saves **manual review on** and **speech batch size 8**, overriding those two saved preferences each time the flag is used. It keeps an existing saved speech model, honors `-SpeechModel`, and uses `large-v3` only for a new library without a saved or explicit model. It takes precedence if both profile flags are supplied. The existing `-ReviewedProfile` and normal defaults are unchanged. Start the profile only after current jobs finish; an incompatible running service is rejected rather than replaced.

For an already managed classifier, `start_castwell.ps1 -FastProfile` starts only the application with the same policy and preference overrides. This app-only launcher does not attest the running classifier's identity; use `start_suite.ps1 -FastProfile` for the pinned service and ownership checks. Neither command downloads weights, calls a paid provider, or establishes ad-removal accuracy. See [current fast settings](windows.md#experimental-fast-settings-in-the-current-checkout) for reasoning limits and review requirements.

The owned classifier sleeps between tasks so transcription can use the GPU. Castwell waits for that sleep state before loading Whisper and releases Whisper after transcription before the classifier wakes. Explicit speech-model preparation uses the same resource lock, releases cached speech weights, and waits for the owned classifier to sleep. Preparation and episode processing cannot be admitted concurrently; downloads and rendering remain available. Neural speech recognition, voice activity checks, and local classification require CUDA. Ordinary decoding and file operations can use the host processor.

Open `http://127.0.0.1:8000`. Select a podcast and choose **Remove ads** or **Keep original**. Removing ads prepares suggestions for your review; it does not promise that every commercial will be recognized. Keeping ads prepares transcripts and retains the original recording. The saved podcast choice applies when you queue episodes, so changing it later does not alter an already queued job.

Select episodes or all episodes in a podcast to download, prepare, retry, cancel, export approved cuts, update listening state, or download an archive. Preparation and download selections of 50 or more episodes show the total and require confirmation before queueing. Review boundaries before exporting cleaned audio. A batch reports each item so successful work remains usable when another episode fails. ZIP exports allow up to 500 episodes and 10 GiB of audio and transcript payload, plus manifest and container headers. Oversized transcript attachments are omitted with a report entry while their audio remains included.

`-ValidateOnly` verifies the installed prerequisites without starting services. `-Port`, `-ClassifierPort`, `-DataDirectory`, `-ModelCache`, and `-SpeechModel` support an existing custom installation. The suite never downloads speech weights during startup. Prepare the selected model explicitly if it is missing.

Stop the recorded services while the queue is idle:

```powershell
.\scripts\stop_suite.ps1
```

The stop command verifies recorded process IDs, creation times, and commands before stopping them. It refuses active jobs by default. `-CancelJobs` first requests cancellation of active jobs; completed artifacts remain available for retry. `-ValidateOnly` checks ownership without stopping services.

## Run the installation check

This checker covers the native loopback installation. For Docker home, use `python scripts/home.py status` and verify access from a second device as described above.

Keep Castwell and the local classifier running with no queued episode jobs, feed refresh, or speech-model preparation. Use the same data directory as the server:

```powershell
.\.venv\Scripts\python.exe scripts/check_release.py `
  --app-url http://127.0.0.1:8000 `
  --data-dir D:\Projects\castwell\data `
  --require-local-ai `
  --output .local\release-readiness.json
```

The checker returns exit code `0` when its operational checks pass and `1` when a blocker remains. Its JSON includes the exact time, installed app version, individual results, library counts, and free storage. `--base-url` and `--json` are aliases for the URL and report arguments. The default reserve is 20 GiB; increase `--minimum-free-gb` for a larger planned batch. A recording, transcript, temporary decoded audio, and cleaned export can coexist, so compressed download sizes alone are insufficient for capacity planning.

The command makes only local GET requests, with a 32 MiB limit per JSON response for larger catalogues. It checks app health, podcast APIs, dependencies, cached transcription files, manual approval settings, actual app and classifier listen addresses, idle queue and background operations, SQLite integrity, stored cut ranges, referenced recordings, matching episode IDs, and available storage. Every required endpoint must return valid non-null readiness data. An explicit successful GPU diagnostic is required; a missing, warning, or failed GPU result blocks operational readiness. A configured local classifier is checked through its model list, without inference. Hosted classifiers are never contacted. Reports omit transcripts, titles, subscription addresses, credentials, and stored media paths.

`ready: true` means the installation checks passed within the stated local scope. The report separately records `production_ready: false` when ad-removal acceptance has not been measured by that check. It does not validate model weights by inference, prove word alignment, simulate an interrupted download, or establish internet-facing security.

Unapproved cuts, unresolved detector decisions, or uncertain transcription coverage keep a Remove ads episode pending. A manual partial export can be previewed, but the original remains its preferred listening copy and it is excluded from completed preferred exports. Listen to every flagged audio passage, add or adjust missed ads, and save before choosing **I've listened and addressed any missed ads**. That explicit action records your report of listening; it does not claim model verification or automatically render audio. Changes to the original or transcript invalidate that acknowledgement.

## Release verification

Run once after changing code or processing behavior:

```powershell
.\.venv\Scripts\python.exe -m pytest -q
node --check castwell/static/app.js
.\.venv\Scripts\python.exe scripts/smoke_browser.py --artifacts .local\suite-browser-check
.\.venv\Scripts\python.exe scripts/smoke_long_episode.py --output .local\long-episode-check\report.json
```

The browser check uses an isolated temporary library, synthetic audio, imported transcripts, local RSS and the rule detector. It runs real FFmpeg exports and checks desktop and emulated mobile behavior, including shared resume positions on original and cleaned timelines. It does not access your listening library, download weights, contact paid services or measure speech-model accuracy. GitHub Actions runs this fixture suite and retains browser screenshots on every push.

The long-episode gate generates two 60-minute recordings, applies mixed podcast preferences, approves a known 60-second cut, and streams an audio ZIP to disk. It checks decoded durations, transcript timelines, original hashes, and temporary-file cleanup with zero model calls. Its temporary library requires about 1 GiB of free storage and is removed after the report is saved. This validates full-length handling; it does not measure ad detection accuracy.

## Full podcast acceptance

Before using cleaned audio as your normal listening copy, test a complete episode from each show you use. Include a genuine host-read ad, an unpaid fake ad such as the rutabaga parody, and an episode with no commercial. Feed advertisements can vary by region, date, or download, so preserve the exact original used for the test.

1. Start with manual approval enabled. Set one show to **Keep original** and another to **Remove ads**, then queue both in one preparation batch.
2. Check that both produce playable originals and searchable transcripts, that the keep choice skips ad detection, and that the remove choice produces reviewable proposals or a clear error. Measure the elapsed time and available storage for the full batch.
3. Listen to the complete original while comparing its transcript and proposals. Record every real ad missed, every editorial or parody passage proposed, and boundary errors at the start and end of each read. A high model confidence does not substitute for this check.
4. Approve only the intervals you intend to remove. Export the batch and inspect the archive report: keep episodes must use originals; cleaned episodes must contain only your approved cuts; unavailable requested versions must be reported.
5. Listen around every splice and check the cleaned audio beginning and ending. Compare the removed duration with your selections and confirm the original is still playable.
6. Restart Castwell while idle. Confirm show choices, favorites, played state, playback positions, transcripts, cut revisions, and prepared recordings remain available. Repeat the home status or native installation check for your deployment.

For unattended removal, the current evidence is insufficient. The [matched model comparison](standardized-model-comparison-2026-10-08.md) and [policy pilot](policy-pilot-2026-10-09.md) include missed commercial speech and incorrectly selected editorial/parody speech. The October 9 v9 classifier experiment was withheld because it introduced a commercial boundary regression. The 0.5.2 candidate selects Qwen3.8 with compact scenes and endpoint review, subject to manual approval; the earlier v8 setup remains historical evidence. Speech gaps, music, blended promotions, jokes, and inaccurate timestamps all need listening judgment.

## Backup and recovery

**Docker home** uses a separate library volume. Once jobs, feed refreshes and exports finish, run `python scripts/home.py stop`. Back up the library volume and protect the certificate volume and private login directory. Retain the pinned models. Never delete volumes to upgrade. See [home management and recovery](home.md#manage-and-recover) for volume names and commands.

### Native installations

Before upgrading, wait for the queue to become idle, stop Castwell, and copy the **entire data directory** to a private backup location. This includes `library.sqlite3`, any SQLite WAL files, originals, and cleaned media. Copy an external speech-model cache separately. Preserve the installed classifier model and runtime provenance so the same inference profile can be restored.

Backups can contain premium feed addresses and private transcripts. Keep them private. Store a backup outside the live library and verify its files before relying on it. A database-only snapshot omits audio.

Restore to the same absolute data-directory path because stored media paths are absolute. Keep the unsuccessful directory separately, stop the server, restore the full verified copy, and restart against it. Run the readiness checker before resuming batches. Do not downgrade code against an upgraded live database; use the code and complete backup from the same release.

Interrupted jobs are retained for retry. A retry reuses completed recordings and valid transcripts rather than discarding them. Regenerating a transcript or redetecting advertisements is an explicit action and can take the same time as fresh processing. When only a feed item fails, check the batch result and retry that item; do not remove successful library records to rerun a batch.

## Deployment scope

Run one Castwell worker per data directory on a local filesystem suitable for SQLite. Never point two servers at the same library. The home gateway supplies HTTPS and one shared login. The underlying app and model server must stay private. A host allowlist and cross-origin checks alone do not provide authentication. Public hosting and separate user accounts are outside this deployment's scope.

Keep logs under `.local` and monitor free space before large downloads. RSS refresh is manual. No recurring feed polling, background purchase, or automatic paid-model fallback is enabled by these release steps.
