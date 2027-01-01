# YouTube Music Desktop App - Modded
### Now with some mods 😏

> **Fork Notice:** This project is a modified fork of the official [**ytmdesktop/ytmdesktop**](https://github.com/ytmdesktop/ytmdesktop) (v2.1.0), maintained independently at [**pittabio/ytmdesktop-mod**](https://github.com/pittabio/ytmdesktop-mod).

![YouTube Music Desktop App](.github/images/readme_main_app.png) <!-- TODO: Replace this image -->

## Project Links

[![Original repository][original-repo-img]][original-repo-url]
[![GitHub release][release-img]][release-url]
[![Download][download-img]][download-url]
[![GitHub license][license-img]][license-url]

## ✨ Mods & Added Features

All custom modifications are integrated into the v2.1.0 modular architecture and can be toggled from **Settings → Integrations → MODS**.

![YTM Settings - Mods Section](.github/images/mods-section.png)

* **Built-in AdBlocker**
  * Network & cosmetic ad/tracker blocking powered by `@ghostery/adblocker-electron` (`fullLists`) with local binary engine caching (`adblocker-engine.bin`) and synchronous `document_start` player payload pruning (`adPlacements`, `playerAds`, `adSlots`) to prevent ads even on cold startup.
  * Can be enabled/disabled at runtime from **Settings → Integrations → MODS**.
  
* **Non-Stop Playback**
  * Automatically detects and confirms YouTube Music's `"Are you still listening?"` / `"Continue watching?"` inactivity prompt (`ytmusic-you-there-renderer`) and immediately resumes playback.
  * Reacts exclusively to the idle dialog without interfering with manual pauses, global shortcuts, or OS media keys.
  * Can be enabled/disabled at runtime from **Settings → Integrations → MODS**.
  * Implemented directly as a native v2.1.0 `Integration` (instead of relying on legacy unmaintained browser extensions).
  
* **MP3 / MP4 Downloader**
  * Adds a **quick download button** directly in the bottom player bar for the currently playing track, and intercepts the native **Download** option in track menus (`⋮`), opening a dedicated window instead of the YouTube Music Premium prompt.
  * Supports **track replacement & download queue**: triggering another track while the window is idle replaces the current selection; triggering additional tracks during an active download queues them automatically in **Up next** for sequential downloading.
  * Supports **MP3** (up to 320 kbps / Best VBR, with embedded ID3 metadata and album cover art) and **MP4** (selectable video resolution), powered by `yt-dlp` and `ffmpeg`.
  * Automatically uses `yt-dlp`, `ffmpeg`, and `deno` from system `PATH` if already installed, or downloads missing binaries automatically on Windows, macOS, and Linux (files saved in `Downloads/YTM Downloads` by default, or any custom folder chosen directly in the downloader window).
    * On macOS, ffmpeg must be installed manually: `brew install ffmpeg`.
  * Can be enabled/disabled at runtime from **Settings → Integrations → MODS**.

  <p>
    <img src=".github/images/downloader-player-bar.png" alt="Quick Download Button in Player Bar" width="480" />
  </p>
  <p>
    <img src=".github/images/downloader-options.png" alt="Downloader Options and Custom Folder" width="360" />
    <img src=".github/images/downloader-queue.png" alt="Downloader Queue" width="360" />
  </p>
  
## 📥 Download

Installers for **Windows** (`.exe`), **Linux** (`.deb`, `.rpm`), and **macOS** (Intel & Apple Silicon `.zip`) are available on the [**Releases page**](https://github.com/pittabio/ytmdesktop-mod/releases).

> **Note:** `Windows ARM64` native builds are not published. Windows 11 ARM users can run the `x64` installer via built-in emulation.

### 🐧 Linux Installation

Download the archive matching your system from the [Releases page](https://github.com/pittabio/ytmdesktop-mod/releases)

* **Debian / Ubuntu / Mint / Pop!_OS (`.deb`):**
  Double-click the `.deb` file or install it via terminal:
  ```sh
  sudo apt install ./youtube-music-desktop-app-mod_*_amd64.deb
  ```
  
* **Fedora / RHEL / openSUSE** (**`.rpm`**):
  Double-click the `.rpm` file or install it via terminal:
  ```sh
  sudo dnf install ./youtube-music-desktop-app-mod-*.x86_64.rpm
  ```
  
* **Arch Linux / CachyOS / Manjaro (x64):**
  Requires `base-devel`. Run these commands (they also work in fish):
  ```sh
  mkdir -p ~/.cache/ytmd-mod && cd ~/.cache/ytmd-mod
  curl -LO https://raw.githubusercontent.com/pittabio/ytmdesktop-mod/main/packaging/arch/PKGBUILD
  makepkg -si
  # Optional: clean up temporary build files
  cd ~ && rm -rf ~/.cache/ytmd-mod
  ```
  To uninstall: `sudo pacman -R youtube-music-desktop-app-mod-bin`
  
### 🍎 macOS Installation

1. Download the archive matching your Mac from the [Releases page](https://github.com/pittabio/ytmdesktop-mod/releases):
   * **Apple Silicon (M1/M2/M3/M4):** [`YouTube.Music.Desktop.App.Mod-darwin-arm64-*.zip`](https://github.com/pittabio/ytmdesktop-mod/releases/download/v2.1.0-mod2/YouTube.Music.Desktop.App.Mod-darwin-arm64-2.1.0-mod2.zip)
   * **Intel Mac:** [`YouTube.Music.Desktop.App.Mod-darwin-x64-*.zip`](https://github.com/pittabio/ytmdesktop-mod/releases/download/v2.1.0-mod2/YouTube.Music.Desktop.App.Mod-darwin-x64-2.1.0-mod2.zip)
2. Unzip the file and move YouTube Music Desktop App Mod.app into your `/Applications` folder.
3. **First launch (Gatekeeper workaround)**: Because the application **is not** signed with an official *Apple Developer ID*, macOS will block it on first start. To allow it:
    * Right-click (or Control-click) the app in /Applications and select Open, then click Open in the confirmation dialog; 
    **OR**
    * Run this command in Terminal:
      ```sh
      xattr -cr "/Applications/YouTube Music Desktop App Mod.app"
      ```

## 🛠️ Running from Source

If you prefer to run it manually from source, you need [Git](https://git-scm.com), [Node.js (v22.13+)](https://nodejs.org/en/download/), and [pnpm](https://pnpm.io/):
  
```sh
# Clone this repository
git clone https://github.com/pittabio/ytmdesktop-mod.git
cd ytmdesktop-mod

# Enable pnpm if not installed globally
npm install -g pnpm

# Install dependencies
pnpm install

# Run in development mode
pnpm start
```

## 📦 Building the Project

You can either generate a standalone runnable folder or build platform installers:

* Standalone executable (no installer packager required):
```
pnpm package
```

> The packaged application will be created inside the `out/` directory (e.g. `out/YouTube Music Desktop App Mod-linux-x64/youtube-music-desktop-app-mod`).

* Platform installers (.deb, .rpm, .exe, .zip):
```
pnpm make
```

### Platform Requirements for pnpm make
<!--
#### Windows

Install the `Electron` build tools suite (includes Visual Studio build tools, Python, etc.):
```
npm i -g @electron/build-tools
```
-->

#### Linux
* Debian / Ubuntu-based distros (.deb): requires `fakeroot`, `dpkg`, `libdbus-1-dev` and `pkg-config` 
* RedHat / Fedora-based distros (.rpm): requires `rpm` or `rpm-build`

> **Note**: on Arch-based distros such as CachyOS, `pnpm package` works out of the box without installing dpkg or rpm-build.

## 🙏 Credits & Contributors
* Upstream project: [**ytmdesktop/ytmdesktop**](https://github.com/ytmdesktop/ytmdesktop) — [original contributors](https://github.com/ytmdesktop/ytmdesktop/blob/development/README.md#contributors)
* *Inspired by:* [ItsTauTvyDas/ytmdesktop-with-adblocker](https://github.com/ItsTauTvyDas/ytmdesktop-with-adblocker) (adapted to the v2.1.0 `Integration` system).
* **Downloader engine:** [yt-dlp/yt-dlp](https://github.com/yt-dlp/yt-dlp) & [FFmpeg](https://ffmpeg.org/)

This project is licensed under the GPL-3.0-only license — see [LICENSE](LICENSE) for details.

<!-- SHORTCUT FOR LINKS -->
[original-repo-img]: https://img.shields.io/badge/Upstream-ytmdesktop-121011?style=for-the-badge&logo=github
[original-repo-url]: https://github.com/ytmdesktop/ytmdesktop

[release-img]: https://img.shields.io/github/v/release/pittabio/ytmdesktop-mod?include_prereleases&style=for-the-badge&logo=flattr
[release-url]: https://github.com/pittabio/ytmdesktop-mod/releases/

[download-img]:  https://img.shields.io/github/downloads/pittabio/ytmdesktop-mod/total.svg?style=for-the-badge&logo=data:image/svg+xml;base64,PHN2ZyBhcmlhLWhpZGRlbj0idHJ1ZSIgZGF0YS1wcmVmaXg9ImZhcyIgZGF0YS1pY29uPSJjbG91ZC1kb3dubG9hZC1hbHQiIGNsYXNzPSJzdmctaW5saW5lLS1mYSBmYS1jbG91ZC1kb3dubG9hZC1hbHQgZmEtdy0yMCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIiB2aWV3Qm94PSIwIDAgNjQwIDUxMiI+PHBhdGggZmlsbD0iI0ZGRiIgZD0iTTUzOCAyMjdjNC0xMSA2LTIzIDYtMzVhOTYgOTYgMCAwMC0xNDktODAgMTYwIDE2MCAwIDAwLTI5OSA4OCAxNDQgMTQ0IDAgMDA0OCAyODBoMzY4YTEyOCAxMjggMCAwMDI2LTI1M3ptLTEzMyA4OEwyOTkgNDIxYy02IDYtMTYgNi0yMiAwTDE3MSAzMTVjLTEwLTEwLTMtMjcgMTItMjdoNjVWMTc2YzAtOSA3LTE2IDE2LTE2aDQ4YzkgMCAxNiA3IDE2IDE2djExMmg2NWMxNSAwIDIyIDE3IDEyIDI3eiIvPjwvc3ZnPg==
[download-url]: https://github.com/pittabio/ytmdesktop-mod/releases/

[license-img]: https://img.shields.io/github/license/pittabio/ytmdesktop-mod.svg?style=for-the-badge&logo=librarything
[license-url]: https://github.com/pittabio/ytmdesktop-mod/blob/main/LICENSE
