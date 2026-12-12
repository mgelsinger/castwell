# Moving from an older Castwell installation

<a id="start-listening"></a>
<a id="experimental-fast-settings"></a>
<a id="experimental-fast-settings-in-the-current-checkout"></a>

The Windows desktop installer and portable app are retired. **Authenticated Docker Compose is the only supported installation.** On Windows, use [Docker Desktop with WSL 2 and NVIDIA GPU support](home.md#prepare-the-pc-once). Other devices connect through a browser.

## Preserve the old library first

1. Let downloads, exports and feed refreshes finish. Stop the old service.
2. Back up the entire library to a private location. Include the SQLite database, any WAL files, recordings and cleaned audio. Save externally stored models separately if you want to reuse them. Verify the backup before changing or removing anything.
3. Keep the original files in place. Do not mount a Windows library directly into the new container. Stored media paths are absolute, and the container uses Linux paths. Never point two servers at the same database.

| Earlier installation | Where to look |
| --- | --- |
| Windows installer | `%LOCALAPPDATA%\Castwell` by default |
| Portable app | `Data` beside `Castwell.exe` |
| Custom data folder | The folder selected in the old launcher or service configuration |
| Earlier Docker project | Preserve the original project and its named volumes. Record the volume names and keep a separate backup. |

## Start with Docker

Follow the [home setup guide](home.md). A new home project starts with its own library. Setup does not import, convert or delete your old collection. Existing installations of the same `castwell-home` project retain their own volumes across upgrades.

Only move data you explicitly choose to share with everyone who can sign in. An OPML export can recreate subscriptions, and an audio upload can bring over a recording. These imports do not restore saved cuts, playback history or settings. Check private feeds individually because OPML exports can omit credential-bearing URLs. Retain the old backup for any history you need.

## Earlier releases

The [0.5.1 release history](https://github.com/mgelsinger/castwell/releases) and [0.5.6 Windows candidate report](evaluations/2026-10-31-windows-promo-candidate.md) document earlier builds. The 0.5.6 installer and ZIP were unsigned, unpublished candidates. Keep any archived binaries with their matching source archives, notices and checksums. For current validation, see the [Docker results](evaluations/2026-12-12-home-docker.md).
