import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';
import fs from "node:fs/promises";
import path from "node:path";

const config: ForgeConfig = {
  packagerConfig: {
    executableName: "youtube-music-desktop-app-mod",
    icon: "src/assets/icons/ytmd",
    extraResource: [
      "src/assets/icons/tray.ico",
      "src/assets/icons/trayTemplate.png",
      "src/assets/icons/trayTemplate@2x.png",
      "src/assets/icons/ytmd.png",
      "src/assets/icons/ytmd_white.png",
      "src/assets/icons/ytmd_black.png",

      "src/assets/icons/controls/pause-button.png",
      "src/assets/icons/controls/play-button.png",
      "src/assets/icons/controls/play-next-button.png",
      "src/assets/icons/controls/play-previous-button.png",
    ],
    protocols: [
      {
        name: "YTMDesktop",
        schemes: ["ytmd"]
      }
    ],
    appCategoryType: "public.app-category.music",
    asar: true
  },
  rebuildConfig: {},
  makers: [
    new MakerSquirrel({
      iconUrl: `https://raw.githubusercontent.com/ytmdesktop/ytmdesktop/137c4e5c175c8c125cbcca9a5312611f80cd3bd9/src/assets/icons/ytmd.ico`
    }),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({
      options: {
        categories: ["AudioVideo", "Audio"],
        mimeType: ["x-scheme-handler/ytmd"],
        icon: "src/assets/icons/ytmd.png"
      }
    }),
    new MakerDeb({
      options: {
        categories: ["AudioVideo", "Audio"],
        mimeType: ["x-scheme-handler/ytmd"],
        section: "sound",
        icon: "src/assets/icons/ytmd.png"
      }
    }),
  ],
  publishers: [
    {
      name: "@electron-forge/publisher-github",
      config: {
        repository: {
          // [CUSTOM] Releases go on the fork
          owner: process.env.YTMD_UPDATE_FEED_OWNER || "pittabio",
          name: process.env.YTMD_UPDATE_FEED_REPOSITORY || "ytmdesktop-mod"
          // [/CUSTOM]
        },
        prerelease: true,
        draft: false
      }
    }
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: "src/main/index.ts",
          config: "config/vite/main.ts",
          target: "main",
        },
        {
          entry: "src/renderer/windows/main/preload.ts",
          config: "config/vite/preload/main_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/settings/preload.ts",
          config: "config/vite/preload/settings_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/authorize-companion/preload.ts",
          config: "config/vite/preload/authorize_companion_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/titlebar/preload.ts",
          config: "config/vite/preload/titlebar_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/updater/preload.ts",
          config: "config/vite/preload/updater_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/miniplayer/preload.ts",
          config: "config/vite/preload/miniplayer_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/windows/changelog/preload.ts",
          config: "config/vite/preload/changelog_window.ts",
          target: "preload"
        },
        {
          entry: "src/renderer/ytmview/preload.ts",
          config: "config/vite/preload/ytmview.ts",
          target: "preload"
        }
      ],
      renderer: [
        {
          name: "all_windows",
          config: "config/vite/renderer.ts",
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      strictlyRequireAllFuses: true,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
      [FuseV1Options.WasmTrapHandlers]: true,
      [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false
    }),
  ],
  hooks: {
    async packageAfterCopy(_config, buildPath, _electronVersion, platform, arch) {
      const srcRoot = path.join(__dirname, "node_modules");
      const destRoot = path.join(buildPath, "node_modules");

      const xosmsPlatformSuffix = (() => {
        switch (platform) {
          case "linux":
            return "-gnu";
          case "win32":
            return "-msvc";
          default:
            return "";
        }
      })();

      const collectDeps = async (pkgName: string, collected = new Set<string>()) => {
        if (collected.has(pkgName)) return collected;
        const pkgDir = path.join(srcRoot, pkgName);
        try {
          if (!(await fs.stat(pkgDir)).isDirectory()) return collected;
        } catch {
          console.warn(`Dependency not found: ${pkgName}`); // Console log to warn about a missing dependency
          return collected;
        }
        collected.add(pkgName);
        try {
          const pkgJson = JSON.parse(await fs.readFile(path.join(pkgDir, "package.json"), "utf8"));
          for (const dep of Object.keys(pkgJson.dependencies ?? {})) {
            await collectDeps(dep, collected);
          }
        } catch {
          // ignore
        }
        return collected;
      };

      // [CUSTOM: AdBlocker] Vite leaves this external, so it must be copied along with its dependencies
      const adblockerDeps = await collectDeps("@ghostery/adblocker-electron");
      // [/CUSTOM]

      const pkgs = ["xosms", `@xosms/xosms-${platform}-${arch}${xosmsPlatformSuffix}`, ...adblockerDeps];

      await Promise.all(
        pkgs.map(async pkg => {
          const src = path.join(srcRoot, pkg);
          const dest = path.join(destRoot, pkg);
          try {
            if ((await fs.stat(src)).isDirectory()) {
              await fs.cp(src, dest, { dereference: true, recursive: true });
            }
          } catch {
            // ignore
          }
        })
      );
    }
  }
};

export default config;
