# Undroid

Run Android in your browser, with a stock home screen, Settings, internet access
and APK installation. Android runs locally on your device through WebAssembly.

Undroid is a fork of [unkernel](https://github.com/pithings/unkernel), using a
pinned ARM64 [Waydroid](https://waydro.id/) Android 13 image. The Linux kernel,
CPU emulator, SDK and graphics bridges are inherited from unkernel. Upstream
copyright and license notices are preserved.

## Using Android

Use a current Chromium browser with WebAssembly JSPI. The setup page explains
the demo before starting the VM. Choose Low (1 core), Medium (2 cores, default),
or High (4 cores), or adjust CPU count, display size and graphics in Advanced
settings. Click Launch Android and keep the tab visible during startup. The session reserves 2 GiB of memory. The first visit
may reload once to enable browser isolation.

The interface opens the stock launcher and keeps Android's navigation bar visible.
Install an ARM64 or universal APK from a local file or HTTPS URL. There is no
fixed APK size cap; installation depends on available browser memory and Android
storage.
F-Droid is an optional preset. Split APK bundles and Google Play services are not
included, and arbitrary apps are not guaranteed to work. Stop discards apps and
session changes.

Internet access uses configurable WISP relays; offline mode is also available.
APK URL downloads run inside Android through WISP. Relays carry Android network
traffic, so choose a relay you trust. Internet connection settings include
copyable commands for a local WISP server on Windows, macOS and Linux. A
loopback relay may use `ws://127.0.0.1:8080/`; remote relays on HTTPS require
`wss://`. Public relays can be slow, and a local relay does not remove CPU
emulation overhead.

A verified prebooted checkpoint speeds up first visits. Immutable downloads and
saved startup state can be reused on later launches. Browser storage can be
unavailable or evicted; failed restoration falls back to normal initialization.
Startup shows per-step and total ETA ranges. The first successful visible launch
calibrates timings for that device and configuration. Failed or cancelled starts
do not train the estimates.

Android startup and app interaction can still be slow. WebGL is the default;
software graphics is available in Advanced settings. Acceleration depends on
your browser, and extra guest CPUs do not guarantee faster apps.

## Configuration

The last successful CPU, display, graphics and compilation settings are remembered
on this device. Explicit URL parameters override each saved field. Failed starts
do not replace the last working setup.

Settings are available in the sidebar and in shareable session links:

| Parameter | Values | Purpose |
| --- | --- | --- |
| `apk` | HTTPS APK URL | Install an APK after startup |
| `cpus` | `1`, `2`, `4` | Select guest CPUs supported by the SMP bundle |
| `display` | `standard`, `small` | Select 360 × 640 or 240 × 426 before boot |
| `compile` | `off`, `speed` | Prepare Settings, Launcher and SystemUI with ART |
| `graphics` | `webgl`, `software` | Select the graphics path |

App preparation can take tens of minutes. Changing CPU, display or compilation
settings changes the cached startup identity and may require initialization again.
For WebGL, successful `compile=speed` preparation saves only the built-in compiled
app files in a separate local cache, up to 64 MiB. Later launches restore them
before Android starts and verify executable ART mappings. The default remains
`compile=off`; this adds no compiled archive to the Pages download. Clearing saved
startup also clears this cache. Browser storage may be unavailable or evicted.

## Build and deploy

Use Bun for JavaScript tooling. Node 24 with JSPI runs the native verification
harnesses. The Pages workflow installs the Android SDK and Java 17 to build the
optional Browser tools APK.

```sh
bun install --frozen-lockfile
bun run typecheck
bun run check:pages
```

[Pages CI](.github/workflows/pages.yml) builds the Android kernel and compressed
images in this repository, using reusable workflows. It checks Binder and online
guest CPUs, prepares Android data, captures a verified startup checkpoint and
packages the static site. Kernel, image, launcher and startup caches are keyed by
build inputs. There are no dependencies on historical runs from another repository.
A clean build is substantially slower than a cached website build.

The production site is <https://michidk.github.io/undroid/>. Deployment verifies
that exact URL, the published commit and the Android runtime assets. The
Orcastrate-managed workflow check uses `common/actionlint` from
`michidk/workflows`. Dependency updates use its shared Renovate preset in
`.github/renovate.json5`, with processing enabled for this maintained fork.

Before uploading the Pages artifact, CI verifies HTTP restoration, launcher
readiness, real Settings/Home pointer input and Android HTTPS through WISP. The
complete site must stay below the 998 MB packaging budget. Diagnostic reports are
workflow artifacts, not repository files.

Pushes and pull requests run checks. Only main deploys to the github-pages
environment. Enable GitHub Pages with GitHub Actions as its source; the deployment
URL is https://michidk.github.io/undroid/.

For local packaging, supply a matching Android kernel, compressed images, prepared
data and startup checkpoint generated by the same build:

```sh
ANDROID_KERNEL=vendor/android/custom-kernel/bundle/unkernel.wasm \
UNKERNEL_BUNDLE=vendor/android/custom-kernel/bundle/unkernel.wasm \
ANDROID_DATA_SEED=vendor/android/web \
ANDROID_STARTUP=vendor/android/startup \
ANDROID_REQUIRE_SEED=1 bun run build:pages
bun run preview:pages
```

The site is written to dist-pages with relative URLs for GitHub project pages.
Normal builds reject missing or stale prepared data. The workflow uses
ANDROID_ALLOW_COLD_BOOT=1 only for its initial data-generation step.

## Source and licenses

The fork retains the engine and guest source needed to build Android. The former
upstream desktop website is replaced by pages. Generated plans, local agent state,
one-off profiling tools, downloaded system images and build output are excluded.

See [THIRD-PARTY.md](THIRD-PARTY.md), [LICENSE](LICENSE) and
[LICENSE-MIT](LICENSE-MIT) for attribution and license details.

ARM64 tagged-pointer handling and chunked startup-checkpoint compression are
adapted from [Tian's Android runner](https://github.com/tian000/unkernel/tree/feat/browser-android-runner).
The pointer support covers Android's top-byte tags; it does not implement MTE.
