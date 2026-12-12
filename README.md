# Castwell

**Prepare podcasts on one NVIDIA PC. Listen and review cuts in a browser on your home network.**

Choose **Keep original** or **Remove ads** for each podcast, then prepare a batch from your phone, tablet or laptop. Castwell transcribes episodes with Whisper large-v3 and checks potential ads with Qwen3.8-27B through llama.cpp. Both models run on your GPU. You decide what gets cut, and the original recording stays available.

[Set up Docker](#start-listening) | [Connect your devices](docs/home.md#connect-a-phone-tablet-or-computer) | [Watch the tour](#see-it-in-action) | [Validation](#what-we-measured) | [Backups and updates](docs/production.md#backup-and-recovery)

![Castwell on a desktop with a featured episode, podcast shelves and continue listening](docs/images/suite-desktop.png)

## Start listening

<a id="docker"></a>
<a id="run-from-source"></a>
<a id="run-the-classifier-locally"></a>

**Authenticated Docker Compose is the only supported installation.** The server needs an x86-64 Linux Docker engine, Compose 2.30+, Python 3.10+ and a compatible NVIDIA GPU. Windows hosts use Docker Desktop with WSL 2. The tested GPU has 24 GB of video memory. Client devices need only a browser.

1. [Check the host requirements](docs/home.md#prepare-the-pc-once). Download and extract this project from GitHub using **Code > Download ZIP**. Open a terminal in the folder containing `scripts/home.py` and `compose.yaml`. Replace the example IP below with the PC's private IPv4 address.
2. Run setup. The first run downloads about 20 GB of pinned model files with `--download-models`. Omit that flag if you already have both models in the standard cache. No hosted AI account or API key is needed.

   ```bash
   python scripts/home.py setup --ip 192.168.1.25 --download-models
   python scripts/home.py status
   ```

3. [Verify and trust the home certificate](docs/home.md#connect-a-phone-tablet-or-computer) on each device. Open the HTTPS address printed by setup and sign in as `castwell` using the generated password. Resolve certificate warnings before signing in.

Everyone with the login can read and change the whole library, including subscriptions and private recordings. Keep the HTTPS port (8843 by default) private to your home network. Keep Docker running and the PC awake while processing.

Coming from an older installation? [Back up the old library first](docs/windows.md). A new home server starts with a separate library. Upgrading an existing `castwell-home` project reuses its own volumes.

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

## What we measured

On a 24 GB RTX 3090 Ti, one **79:55** episode of *Stuff They Don't Want You to Know* reached review in **5:14**. Including a preview render, the [Docker test](docs/evaluations/2026-12-12-home-docker.md) took **6:06**, or **4:35 per audio hour**. This run began on a ready server. It excluded setup, network transfers between devices and human review.

The detector proposed 18 cuts, kept the rutabaga parody and a brief recommendation woven into conversation, and flagged a standalone podcast promotion. Seven gaps in the transcript still required listening.

**Manual review is required.** Across [four complete episodes](docs/evaluations/2026-12-12-home-docker.md#four-complete-episodes), two met the five-minute-per-hour goal. Short shows took longer per audio hour. The detector sometimes flagged show credits and member previews. Bulk selection skips very short AI suggestions and some likely acknowledgments and teasers. Listen and approve those individually or delete the suggestion to keep the audio.

## Licensing

Castwell is licensed under [GNU AGPLv3 only](LICENSE). See the [project notice](NOTICE). Signed-in users can download the server's application source from the page footer. Third-party software and model weights retain their own licenses. Your recordings remain yours.
