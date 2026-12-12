# Home server validation, December 12, 2026

This is a local deployment check on Windows with Docker Desktop, Linux x86-64 containers and a GeForce RTX 3090 Ti. It uses the [home profile](../home.md), pinned CUDA llama.cpp b11146, Qwen3.8-27B Q4_K_M, large-v3 speech, batch eight and fast v10 with manual review. There were no paid model calls. The Windows installer and portable ZIP remain the earlier, separately tested artifacts.

## What passed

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
