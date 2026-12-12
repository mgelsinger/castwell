# Castwell

**[Download the public beta](https://github.com/mgelsinger/castwell/releases/tag/v0.6.0-beta.1)** · [Docker setup](#start-listening) · [Current limitations](#current-limitations) · [Report a bug](https://github.com/mgelsinger/castwell/issues/new)

**Prepare podcasts on one NVIDIA PC. Listen and review cuts in a browser on your home network.**

Choose **Keep original** or **Remove ads** for each podcast, then prepare a batch from your phone, tablet or laptop. Castwell transcribes episodes with Whisper large-v3 and checks potential ads with Qwen3.8-27B through llama.cpp. Both models run on your GPU. You decide what gets cut, and the original recording stays available.

[Connect your devices](docs/home.md#connect-a-phone-tablet-or-computer) | [Watch the tour](#see-it-in-action) | [Validation](#what-we-measured) | [Backups and updates](docs/production.md#backup-and-recovery)

![Castwell on a desktop with a featured episode, podcast shelves and continue listening](docs/images/suite-desktop.png)

## Start listening

<a id="docker"></a>
<a id="run-from-source"></a>
<a id="run-the-classifier-locally"></a>

**Docker Compose is the only supported installation for this beta.** The ZIP includes the source and setup scripts. Setup builds the image locally. Windows hosts use Docker Desktop with WSL 2 and Linux containers. Native Linux hosts need NVIDIA Container Toolkit. Client devices need only a browser.

| Host requirement | What to plan for |
| --- | --- |
| Software | x86-64 Linux Docker engine, Compose 2.30 or newer and Python 3.10 or newer on the host |
| GPU | NVIDIA with CUDA. Tested on an RTX 3090 Ti with 24 GB VRAM. No CPU inference fallback. |
| Storage | About 21 GB for the model cache and at least 30 GB inside Docker, plus room for build cache, recordings and exports |

1. [Check the host requirements](docs/home.md#prepare-the-pc-once). Download the [Docker ZIP](https://github.com/mgelsinger/castwell/releases/download/v0.6.0-beta.1/Castwell-0.6.0-beta.1-Docker.zip) and its [SHA256 checksum](https://github.com/mgelsinger/castwell/releases/download/v0.6.0-beta.1/Castwell-0.6.0-beta.1-Docker.zip.sha256). Verify the ZIP, extract it into a permanent folder and open a terminal there. You should see `scripts/home.py` and `compose.yaml`.
2. Replace the example IP with the PC's private IPv4 address. Omit `--ip 192.168.1.25` on first setup for access from that PC alone. The first run downloads about 20 GB of pinned models. You can repeat the command to resume an interrupted download. No hosted AI account or API key is needed.

   ```bash
   python scripts/home.py setup --ip 192.168.1.25 --download-models
   python scripts/home.py status
   ```

3. [Verify and trust the home certificate](docs/home.md#connect-a-phone-tablet-or-computer) on each device. Open the HTTPS address printed by setup and sign in as `castwell` using the generated password. Setup prints the paths to `password.txt` and `Castwell-Home.crt`. Transfer only the public certificate to devices you trust. Resolve certificate warnings before signing in.

Everyone with the login can read and change the whole library, including subscriptions and private recordings. Keep the HTTPS port (8843 by default) private to your home network. Keep Docker running and the PC awake while processing.

**Upgrading an existing Docker server?** Wait for jobs and transfers to finish, [stop and back up the library](docs/production.md#backup-and-recovery), then run `python scripts/home.py setup` from the new folder. It reuses the saved settings and volumes. The Windows installer and portable app are retired. [Preserve your desktop library separately](docs/windows.md). It is never imported automatically.

## Your first episode

1. **Add audio.** Paste a podcast RSS URL, import subscriptions from OPML or upload a recording.
2. **Choose the show's ad preference.** Both modes produce a transcript. **Keep original** skips ad detection. **Remove ads** proposes cuts for your review. You can queue both kinds of shows in one batch, then close the browser.
3. **Review the suggestions.** Open **Ad review** and use **Hear start** and **Hear end** to listen around each boundary. Check any gaps in the transcript, adjust the timestamps and select only the passages you want removed. An empty list can still miss ads.
4. **Export and listen.** Save your selections and export a cleaned copy. Download individual files or a batch ZIP. Pause before changing devices, then reopen the episode after the library refreshes to resume at your saved position.

[Daily use](docs/home.md#daily-use) covers shared playback and edits. The [operations guide](docs/production.md) covers batch limits, recovery and listening checks.

## See it in action

<details>
<summary>Mobile library, batch controls and ad review</summary>

<img src="docs/images/suite-mobile.png" alt="Castwell podcast shelves and continue listening on a phone" width="390">

![Select episodes and prepare a batch with each show's ad preference](docs/images/suite-batches.png)

![Compare ad suggestions with the original waveform and adjust the cut times](docs/images/ad-review.png)

</details>

[![Animated tour of podcast playback and ad review](docs/media/castwell-tour.gif)](docs/media/castwell-tour.mp4)

[Watch or download the MP4 tour](docs/media/castwell-tour.mp4). The screenshots and tour use synthetic episodes and sample edits. The animation, video and ad review screenshot show an earlier interface.

## Current limitations

- **Every edit needs review.** Castwell looks for sponsor reads, product ads and standalone podcast promos. It aims to preserve jokes, fake ads and recommendations within a conversation. It can miss ads, leave word fragments at joins or suggest cutting real show audio. Listen around each boundary and check flagged gaps before exporting.
- **Bulk selection has limits.** The browser leaves AI suggestions under one second and likely acknowledgments or member previews for individual review. You can approve or discard them. The detector flagged both a preview and a listener thank-you in the Skeptoid test.
- **Processing speed varies.** The shared queue processes one episode at a time. Short, ad-heavy episodes can take substantially longer per audio hour. Smaller GPUs are unverified. A busy GPU can prevent startup or processing.
- **Use a trusted home network.** Everyone shares one account, library and playback history. Keep the server off the public internet. The browser was tested at desktop and phone widths. Physical phone testing remains open. RSS players need to support authentication and the home certificate.

## What we measured

| Episode | Audio length | Ready for review | Including preview render | Time per audio hour |
| --- | ---: | ---: | ---: | ---: |
| Stuff They Don't Want You to Know | 79:55 | 5:14 | 6:06 | 4:35 |
| The Diary of a CEO | 32:26 | 2:04 | 2:21 | 4:21 |
| Stuff You Should Know | 15:56 | 2:49 | 2:58 | 11:12 |
| Skeptoid | 17:40 | 3:40 | 3:57 | 13:25 |

Two of [four complete episodes](docs/evaluations/2026-12-12-home-docker.md#four-complete-episodes) met the five-minute-per-hour goal on an RTX 3090 Ti. These runs began on a ready server and excluded setup, network transfers between devices and human review. The beta uses the same detector and model settings as the tested candidate.

The 79:55 recording produced 18 suggestions. Castwell kept the rutabaga parody and a recommendation within the conversation, and flagged a standalone podcast promotion. Seven transcript gaps still needed listening. These checks cannot establish zero lost show audio or fewer than five seconds of remaining ads per hour.

## Help test the beta

[Report a problem](https://github.com/mgelsinger/castwell/issues/new) with your Castwell version, host OS, GPU, steps to reproduce and what happened. For missed ads or incorrect cuts, include the public episode title and approximate timestamps. Ads can vary by download. Leave out recordings, passwords, private feed URLs, keys and personal logs.

## Licensing

Castwell is licensed under [GNU AGPLv3 only](LICENSE). See the [project notice](NOTICE). Signed-in users can download the server's application source from the page footer. Third-party software and model weights retain their own licenses. Your recordings remain yours.
