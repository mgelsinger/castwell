# Home server validation, December 12, 2026

This is a local deployment check on Windows with Docker Desktop, Linux x86-64 containers and a GeForce RTX 3090 Ti. It uses the [home profile](../home.md), pinned CUDA llama.cpp b11146, Qwen3.8-27B Q4_K_M, large-v3 speech, batch eight and fast v10 with manual review. There were no paid model calls. The Windows installer and portable ZIP remain the earlier, separately tested artifacts.

## Four complete episodes

The **0.6.0rc1 Docker candidate is for reviewed editing**. The five-minute goal was met on two of four recordings. The two shorter programs took longer per hour of audio. Each required a full-context classification and a word-boundary pass. Paid API usage was zero.

| Show and recording | Audio | Ready for review | With MP3 preview | Time per audio hour | Proposals | Coverage gaps |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Stuff They Don't Want You to Know, Aug 27 | 79:55 | 5:14 | 6:06 | 4:35 | 18 | 7 |
| The Diary of a CEO, Sep 25 | 32:26 | 2:04 | 2:21 | 4:21 | 2 | 2 |
| Stuff You Should Know, Oct 7 | 15:56 | 2:49 | 2:58 | 11:12 | 6 | 5 |
| Skeptoid, Oct 6 | 17:40 | 3:40 | 3:57 | 13:25 | 8 | 8 |

The three additional runs used the Docker-only server with the same pinned GPU models and fast v10 decisions as the August run. Each started with a separate empty library, no network outside the container and a sleeping classifier. Times include a local upload, queue, waveform, fresh transcription, model wake, both detection passes and a separate preview using copies of all proposals. No database approvals were saved. Setup, server startup, external transfers and listening time are excluded. Some browser or fixture checks overlapped these runs. All four transcripts had gaps and no unresolved model word labels. These describe separate checks. Missing words can still hide errors.

### Additional recording observations

- **The Diary of a CEO.** Both Wayfair reads were selected, 3.59-20.13 and 1909.62-1928.32 seconds. The joke about paying for a compliment and the closing reference to the full interview stayed. The second cut's start differs from the historical excerpt by about 0.9 seconds. The new transcript puts the end of the joke at 1909.25. Listen before trusting the exact join.
- **Stuff You Should Know.** The opening and middle breaks overlapped all four previously annotated product reads. The closing catalogue invitation was selected. An additional 0.72-second proposed cut at 2.59-3.31 was part of a network identity. A separate 0.64-second single-word cut at 459.22 also warranted review.
- **Skeptoid.** The model found both paid-event segments and the software sponsor in the annotated first ten minutes. It also proposed removing an 11.60-second premium-content teaser at 35.73-47.33 with no direct offer. A 14.34-second supporter acknowledgment at 961.14-975.48 looked editorial on inspection. The preceding membership pitch ends on a questionable single-word boundary. These are reasons to keep those passages out of bulk approval.

After these runs the home browser began skipping AI suggestions under one second and selected acknowledgment or member-teaser phrases during bulk selection. A listener can approve or discard each separately. The change leaves the model decisions, timestamps and measurements above intact. Matching a phrase can also hold back real sales pitches. It cannot catch every editorial passage. This is a browser safeguard, not a new model evaluation.

These are development recordings with partial, provisional transcript references. The historical annotations predate the expanded podcast promo policy. They are useful for named checks, not a complete accuracy score. No result certifies zero lost program audio or a maximum of five residual ad seconds per hour. No full acoustic review was performed.

## Full August comparison

**The Docker run met the five-minute goal at 4:35.11 per audio hour including a preview render.** The same August 27 recording of *Stuff They Don't Want You to Know* took 4:49.60 per audio hour in the [earlier Windows source run](2026-10-31-current-policy-cuda.md). Both used fast v10 and the same RTX 3090 Ti. These are single observations with different startup and timing boundaries. They establish that Docker can run this workload on this PC. They do not establish a general speed advantage.

| Run on the 79:55.01 recording | Speech | Ad detection | Preview render | Total | Per audio hour |
| --- | ---: | ---: | ---: | ---: | ---: |
| Home Docker, December 12 | ~83.93 s | ~215.43 s | 52.13 s | 6:06.43 | 4:35.11 |
| Windows source, October 31 | 90.83 s | 244.06 s | 32.56 s | 6:25.73 | 4:49.60 |

The isolated Docker container ran the home image from `8316b29` with the same read-only model volume, a fresh database, no published ports and no external network. The default deployment changes affect launch, status and packaging. Inference and rendering code are unchanged. The original MP3 and imported copy both had SHA256 `bff55eb275b1230042d7c457b1ef3a58caa7fcfacad4ebe28d2a04e7f35a6c57`. Neither run reused a transcript or any predictions.

- Docker timing started with a loopback API upload on a ready server with the classifier asleep. Upload, queue and waveform took about 14.92 seconds. Speech and detection are approximate phase differences with 0.75-second polling. Review was ready in **5:14.28** including a fresh classifier wake. A temporary copy of the proposed cuts went through the production FFmpeg renderer. The resulting MP3 ran for about 67:22. All 18 proposals in the database remained unapproved. Neither the home nor desktop library received test media.
- The separate interval from launching the test client to the service becoming available was 15.04 seconds. The Docker total excludes provisioning, service startup, LAN transfers, human approval time and shutdown. The previous Windows total included classifier startup and shutdown but excluded preflight verification and downloads. Some CPU fixture tests ran concurrently during the latter part of the Docker job.
- The classifier used one full-context and one boundary pass. Both initial load and wake logged 66 layers on CUDA0. The speech record confirmed float16 CUDA and batch eight. The classifier returned to sleep before the preview finished.

### Cut comparison

Both runs proposed 18 intervals. All starts and 16 ends matched. Docker ended one proposal 0.02 seconds earlier at 323.99 and included the 1.62-second Paramount+ ad tail through 391.72. The overall proposed removal was **12:33.19**. The transcripts differed slightly, with 12,905 Docker words and 12,898 Windows words. Docker left zero classification words unresolved.

All 12 historical protected intervals had zero proposed overlap, including the rutabaga sketch at 60.55-107.01 seconds, its discussion, the mock slogan and the later fictional stock-sale parody. The topical recommendation at 3450.05-3457.55 and the closing production attribution at 4588.60-4592.18 were also retained. The standalone catalogue invitation at 4592.18-4598.30 was selected for removal.

The transcript still flagged seven gaps totalling 52.43 seconds after speech recovery. Gaps can include music and silence. This is a familiar development episode and the comparison uses timestamps. A complete listening test is still needed to measure remaining audible ads and any lost program speech. Manual approval stays required. July v10 remains deferred.

### Hardware headroom

The container saw all 24 logical CPUs and the 62.7 GiB WSL Linux memory pool. It had no additional CPU quota or memory cap. CPU use peaked at about 4.6 logical CPUs over sampled five-second intervals. No cgroup CPU throttling, swap use or out-of-memory events were observed. The machine retained more than 49 GiB of available Linux memory during sampling.

Across 108 two-second samples with over 18 GiB of board memory in use, mean GPU utilization was 93%. Sampled board power peaked near 448 W and temperature at 75 C. The card often reached its normal software power limit. No thermal slowdown was recorded. Free video memory briefly fell to 37 MiB across all applications. Keep the serial queue and avoid GPU-heavy games while processing. No Windows, WSL, power or driver settings were changed.

## Docker release candidate checks

A clean source export built and ran as a second Compose project with its own library, login and certificate. It mounted the existing model volume read-only. The server verified the pinned model files, loaded all 66 classifier layers on CUDA and passed the GPU voice activity check.

The authenticated test used a 20-second WAV. Processing took 17.19 seconds. The recording reached review with no proposed cuts. A deliberate one-second edit rendered in 1.06 seconds and produced a 19.08-second MP3. A second session saw playback progress, a stale edit was rejected and the original remained available through RSS. After stopping the test project, the backup tool verified the archive and the one-episode SQLite database. This exercise used cached models and a separate test library.

The home server upgraded from 0.5.6 with the same password, certificate and address after an offline backup. Chromium checks at 320, 390 and 1440 pixels passed, and a separate client verified the certificate and sign-in challenge. The full browser exercise covered mixed batches, individual review, exports, recovery and playback. A separate audio test used two synthetic hour-long recordings, supplied transcripts and predetermined edits to verify the batch and ZIP paths independently of inference.

## Earlier default deployment verification

The home image was rebuilt and started from `compose.yaml`. The HTTPS address, saved login and certificate were unchanged. A second Docker client received the expected 401 challenge over verified HTTPS. Authenticated Chromium checks passed at 320, 390 and 1440 pixels. All 49 files served in the updated source archive matched the build inputs. The hardware status command left the classifier sleeping. The separate loopback image built successfully and the compatibility file resolved to the same home configuration.

## Initial home profile checks

| Check | Observed result |
| --- | --- |
| Browser entry | Only the selected IPv4 address and HTTPS port were published. Missing or incorrect credentials returned 401. Authenticated health and same-origin updates worked. Cross-site changes returned 403. |
| Client access | Chromium at 320, 390 and 1440 pixels loaded the authenticated home service and its server-managed settings. An isolated Docker bridge client reached the LAN address with certificate verification. No physical Wi-Fi device was tested. |
| GPU | Float16 kernel and GPU speech activity check passed with CPU fallback disabled. All 66 classifier layers loaded on CUDA0. The classifier slept between jobs, woke for classification and returned to sleep. |
| Short workflow | A 20-second WAV produced 65 timestamped words and no proposed cuts. It stayed in review. A deliberate one-second test edit exported 19.08 seconds of MP3 audio. Original bytes were unchanged. A stale save returned 409. |
| Playback and feeds | A second session saw saved progress. With a coverage warning, cleaned audio stayed out of RSS. Switching to Keep original provided a working authenticated HTTPS enclosure. Byte ranges worked on both original and edited media. |
| Recovery | After recreating test containers, both recordings, the saved playback position, cuts and cleaned output remained. A second CUDA job on the short recording succeeded with the final home settings restrictions. The separate empty home service retained its certificate and login on restart. |
| Source | The authenticated ZIP contained 46 application, build, license and documentation files. Each matched the local inputs. Model weights, login files, private keys, recordings and the personal library were excluded. |

## Real break and parody

The August 27 *Stuff They Don't Want You to Know* development recording was cropped from 00:24 to 07:19 and decoded to 16 kHz mono WAV. Upload happened before timing. An explicit Remove ads request overrode the test show's existing Keep original preference. From queue submission to observing review took **193.14 seconds for 415 seconds of audio** with two-second polling, no final render, and some concurrent GPU use. This misses the five-minute-per-hour pace on this clip. It is a short, ad-heavy crop with one full context pass and one boundary pass. It does not predict full-episode processing time. The [prior full-episode timing](2026-10-31-current-policy-cuda.md) used a different host workflow.

The four proposed cuts totalled **149.65 seconds**. On the original episode timeline they were 238.51-275.31, 276.42-323.99, 324.83-335.45 and 337.06-391.72 seconds. The rutabaga sketch at 60.55-107.01 seconds and its surrounding discussion were untouched. On this crop the last proposal included the earlier Paramount+ tail. All four proposals were unapproved, and no audio was removed automatically.

The classifier assigned 1,149 words with no unresolved word labels. Speech coverage still flagged a 3.22-second gap around the end of the sketch and a recovered passage near the return to the show. No listening approval was recorded. These checks cannot establish audible residual seconds or zero show loss. The July rerun remains deferred.
