import type { ForgeConfig } from "@electron-forge/shared-types";
import { MakerSquirrel } from "@electron-forge/maker-squirrel";
import { MakerZIP } from "@electron-forge/maker-zip";
import { MakerDeb } from "@electron-forge/maker-deb";
import { MakerRpm } from "@electron-forge/maker-rpm";
import { VitePlugin } from "@electron-forge/plugin-vite";
import { FusesPlugin } from "@electron-forge/plugin-fuses";
import { PublisherGithub } from "@electron-forge/publisher-github";
import { FuseV1Options, FuseVersion } from "@electron/fuses";
import { MakerDMG } from "@electron-forge/maker-dmg";
import path from "node:path";
import { isTestBuildSwitch } from "./src/config/testBuildEnv";

if (!process.env.CHOKIDAR_USEPOLLING) {
  process.env.CHOKIDAR_USEPOLLING = "true";
}

const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";
const isLinux = process.platform === "linux";

// A test build (see .env.test.example) has its own identity everywhere the
// installers would otherwise take the real app's, and publishes nowhere.
const isTestBuild = isTestBuildSwitch(process.env.VITE_TEST_BUILD);
const testLinuxOptions = {
  options: { name: "egc-test", productName: "EGC Test", bin: "egc-test" },
};

const makers = [
  ...(isWindows
    ? [
        new MakerSquirrel({
          setupIcon: path.resolve(__dirname, "assets", "icons", "icon.ico"),
          ...(isTestBuild && {
            name: "egc_test",
            setupExe: "EGC Test Setup.exe",
          }),
        }),
      ]
    : []),

  ...(isMac
    ? [
        new MakerDMG({
          format: "ULFO",
        }),
        new MakerZIP({}, ["darwin"]),
      ]
    : []),

  ...(isLinux
    ? [
        new MakerDeb(isTestBuild ? testLinuxOptions : {}),
        new MakerRpm(isTestBuild ? testLinuxOptions : {}),
      ]
    : []),
];

const config: ForgeConfig = {
  packagerConfig: {
    icon: path.resolve(__dirname, "assets", "icons", "icon"),
    asar: true,
    ...(isTestBuild && {
      name: "EGC Test",
      executableName: "egc-test",
      appBundleId: "ly.engroup.egc.test",
    }),
  },
  rebuildConfig: {},
  makers,

  // The production app updates itself from these releases.
  publishers: isTestBuild
    ? []
    : [
        new PublisherGithub({
          repository: {
            owner: "engroup-dev",
            name: "egc-management",
          },
          draft: false,
          prerelease: false,
        }),
      ],

  plugins: [
    new VitePlugin({
      build: [
        {
          entry: "src/main.ts",
          config: "vite.main.config.ts",
          target: "main",
        },
        {
          entry: "src/preload.ts",
          config: "vite.preload.config.ts",
          target: "preload",
        },
      ],
      renderer: [
        {
          name: "main_window",
          config: "vite.renderer.config.ts",
        },
      ],
    }),
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
