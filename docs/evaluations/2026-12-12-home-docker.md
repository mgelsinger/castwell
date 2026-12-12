# Home server validation, December 12, 2026

This is a local deployment check on Windows with Docker Desktop, Linux x86-64 containers and a GeForce RTX 3090 Ti. It uses the [home profile](../home.md), pinned CUDA llama.cpp b11146, Qwen3.8-27B Q4_K_M, large-v3 speech, batch eight and fast v10 with manual review. There were no paid model calls. The Windows installer and portable ZIP remain the earlier, separately tested artifacts.

## Full episode on the home server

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

## Default deployment verification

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
