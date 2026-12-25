<h1 align="center">Undroid</h1>

<p align="center"><strong>A real kernel. Running Android in your browser.</strong></p>
<p align="center">Boot Android on a real Linux kernel compiled to WebAssembly, with WebGL graphics.<br>Everything runs locally in your browser.</p>
<p align="center"><a href="https://github.com/michidk/undroid/actions/workflows/pages.yml"><img src="https://github.com/michidk/undroid/actions/workflows/pages.yml/badge.svg" alt="Pages build and deployment"></a></p>
<p align="center"><a href="https://michidk.github.io/undroid/"><strong>Launch Undroid ↗</strong></a> · <a href="#how-it-works">How it works</a> · <a href="#configuration">Configuration</a> · <a href="#build-and-deploy">Build and deploy</a></p>

## Using Android

Open [the demo](https://michidk.github.io/undroid/) in a current Chromium browser
with WebAssembly JSPI support, such as Chrome or Vivaldi.

1. Choose a performance preset. **Medium** uses two guest CPUs and WebGL;
   Low uses one CPU and a smaller display, and High uses four CPUs.
2. Choose **Home screen**, or select **An app** and enter its HTTPS APK URL.
   **Copy configuration link** below Launch shares your current performance,
   startup app and network settings without starting Android.
3. Click **Launch Android**. Keep the tab visible while Android starts; progress
   and estimated time remaining appear alongside the phone.
4. Use the stock launcher and three-button navigation. Upload a local `.apk`,
   paste an HTTPS APK link, or try the optional F-Droid preset.

The session reserves 2 GiB of memory. The first visit may reload once to enable
browser isolation. Android runs on an emulated ARM64 CPU, so startup and app
interaction depend on your device. The [architecture overview](#how-it-works) explains how WebGL and CPU emulation
share the work.

Use ARM64 or universal APKs. Split APK bundles and Google Play services are not
included. There is no fixed APK size cap; installation depends on available
memory and storage, and app compatibility varies. **Stop** discards installed
apps and changes from the active session.

The Device conditions panel lets you change Android's appearance, battery level
and charging state. Android follows your browser's color preference by default
and receives your browser's local date, time and time zone.

### Internet access

Android connects through configurable WISP relays, with an offline option.
For an exact F-Droid release bundled with Android, Undroid verifies the installed
APK's SHA-256 and opens it directly. Other APKs download in your browser during
boot and transfer into Android for installation. If the host blocks browser access,
Android downloads through the selected relay instead. Relays carry Android's
network traffic, so choose one you trust.

For a local relay, open **Internet connection** in setup and use the copyable
commands for your operating system, then select the local endpoint. Loopback
addresses may use `ws://127.0.0.1:8080/`; remote relays require `wss://`.
Public relays can be slow. A local relay can improve network access while CPU
emulation still runs on your device.

### Startup and saved settings

Undroid reuses downloaded assets and matching startup checkpoints on later
launches. If browser storage is unavailable or a checkpoint cannot be restored,
it initializes Android again. Startup ETA ranges learn from successful visible
launches on your device.

CPU, display, graphics and compilation preferences are remembered after a
successful launch. Shared configuration links override saved preferences, using
product defaults for omitted fields.
Changing CPU count, display size or compilation settings may require a new
initialization.

## How it works

Undroid runs a real kernel compiled to WebAssembly. Android's ARM64 apps,
framework and Mesa graphics driver execute through an ARM64 emulator with a
WebAssembly JIT. For a graphics request, the path through the kernel and browser
looks like this:

```mermaid
flowchart TB
  subgraph browser["Your browser · runs locally on your device"]
    android["Android apps, framework & Mesa<br/>ARM64 userspace"]
    cpu["ARM64 emulator<br/>Interpreter + WebAssembly JIT"]
    kernel["Real Linux kernel<br/>Compiled to WebAssembly"]
    device["virtio-gpu device<br/>JavaScript host"]
    virgl["virglrenderer<br/>WebAssembly"]
    webgl["Browser WebGL2<br/>Browser graphics implementation"]
    display["Direct virtio-gpu scanout<br/>Phone display"]
    android -->|executes ARM64 instructions| cpu
    cpu -->|system calls, including graphics ioctls| kernel
    kernel -->|virtio-gpu commands| device
    device -->|3D command buffers| virgl
    virgl -->|drawing calls| webgl
    webgl -->|GPU resource images| display
  end
  classDef kernel fill:#2d6544,stroke:#21362a,color:#ffffff
  class kernel kernel
```

The kernel handles Android's processes, memory, Binder IPC and device interfaces.
Its virtio-gpu driver submits commands to the JavaScript device model, which
forwards 3D work to virglrenderer. That renderer runs in WebAssembly and issues
WebGL2 drawing calls.

Android's DRM hardware composer presents directly through virtio-gpu scanout.
The browser draws the renderer's ImageBitmap without reading each frame into a
JavaScript pixel buffer. Pointer and keyboard events go to the VM's native
evdev devices. Screenshots still require readback.

### Where the responsiveness comes from

- **WebGL graphics:** Android's Mesa/GBM path uses the virtual GPU, and the browser
  draws supported operations through WebGL2 instead of Android's software path.
- **More CPU capacity:** the default two guest CPUs let Android services, app
  threads and composition run concurrently. High uses four CPUs; advanced settings also offer eight.
- **Less work per frame:** the standard display is 360 × 640; Low uses 240 × 426. Advanced settings also offer 1080 × 1920 and 1440 × 2560, at a higher rendering cost.
  Android animations, boot animation and eager shader-cache preparation are disabled.
- **Correct input:** scaled pointer coordinates and motion before presses let
  Android receive clicks at the intended location. Readiness checks wait for the
  launcher, input system and SystemUI to respond.
- **Reused startup work:** cached assets and matching checkpoints avoid repeating
  downloads and parts of initialization. They help launch time rather than making
  Android application code execute faster.

WebGL accelerates graphics. Android app code, ART, layout, Binder and the CPU side
of composition still run through the ARM64 emulator. A browser can also provide
WebGL through software rendering, so physical GPU acceleration depends on the
browser and device. This architecture does not use hardware virtualization.

For implementation details, see the [Android kernel guide](kernel/README.md),
[graphics integration](pages/graphics.ts) and
[performance analysis](docs/performance-analysis.md).

## Configuration

Use the setup controls or share a link with these parameters:

| Parameter | Values | Purpose |
| --- | --- | --- |
| `apk` | HTTPS APK URL | Automatically start Android, install the APK and open its app |
| `cpus` | `1`, `2`, `4`, `8` | Select the guest CPU count |
| `display` | `small`, `standard`, `1080p`, `1440p` | Render at 240 × 426, 360 × 640, 1080 × 1920 or 1440 × 2560 pixels |
| `graphics` | `webgl` | The native virtio-gpu display requires WebGL2 |
| `compile` | `off`, `speed` | Prepare built-in apps with ART; defaults to `off` |
| `net` | `wisp`, `off` | Connect through WISP or stay offline |
| `wisp` | WebSocket relay URL | Set a relay; repeat for multiple endpoints |

For example, [open setup with two CPUs and a small display](https://michidk.github.io/undroid/?cpus=2&display=small&graphics=webgl).
Copied links omit default settings. A shared link uses product defaults for omitted
fields, regardless of the recipient's saved preferences. Default Home links use
`?config=default` to distinguish them from visits that restore saved preferences.

For APK links, the UI's share action handles URL encoding. For example:

```text
https://michidk.github.io/undroid/?apk=https%3A%2F%2Fexample.com%2Fdemo.apk
```

Replace the encoded URL with a direct HTTPS APK download. Opening an APK link
starts Android automatically and opens the installed app once it is ready for
input. The browser downloads the APK in parallel with Android startup and then
passes it into Android for installation. The APK host must allow browser CORS
access for this route. If it does not, Undroid falls back to downloading inside
Android through WISP, which does not require CORS headers. An explicit `net=off`
allows browser downloads while keeping Android offline; if the host blocks that
route, enable WISP or upload a local APK. A remembered offline preference does
not disable the normal WISP fallback for APK links.

APK links use an app-focused startup path that skips the normal Settings/Home
warm-up. The stock launcher remains available for Home and recovery. Removing it
would not remove Android's framework, ART or graphics startup, and this mode does
not promise a measured speedup. Apps can still show their normal permission
requests. Apps without a launchable activity stay installed and show an error;
failed downloads or installation return to Home without discarding the session.

WebGL is selected initially. WebGL2 is required for the native Android display. A browser may implement it
through a software renderer, which the diagnostics identify separately.

`compile=speed` prepares Settings, Launcher and SystemUI and can take tens of
minutes. In WebGL sessions, verified compiled files are cached separately on your
device, up to 64 MiB. Clearing saved startup also clears that cache.

## Build and deploy

Use Bun for JavaScript tooling and Node 24 or newer with JSPI for the Android
verification harnesses. From the repository root:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run check:pages
bun run test:android-unit
bun run test:pages-ui
```

The [Pages workflow](.github/workflows/pages.yml) builds the Android kernel,
the unified Android root and Browser tools APK, then prepares startup
data. It verifies preparation over HTTP, Settings/Home pointer
input, WebGL rendering and Android HTTPS through WISP before packaging the site.
Only `main` deploys to <https://michidk.github.io/undroid/>.

For local packaging, provide matching prepared assets from the same build:

```sh
ANDROID_KERNEL=vendor/build/bundle/unkernel.wasm \
UNKERNEL_BUNDLE=vendor/build/bundle/unkernel.wasm \
ANDROID_DATA_SEED=vendor/android/web \
ANDROID_REQUIRE_SEED=1 bun run build:pages
bun run preview:pages
```

The output is `dist-pages/`, with relative asset URLs for GitHub project pages.
To update only the interface in an already prepared output, run
`bun run build:pages-ui`. Normal packaging rejects missing or stale startup data.
The workflow shows the full preparation sequence, including the Android SDK,
Java 17 and build tools needed to produce the assets.

See the [Android guest guide](guest/README.md) for image preparation and the
[agent guide](AGENTS.md) for implementation ownership and verification rules.
Dependency updates use the shared [Renovate preset](.github/renovate.json5).

## Source and licenses

Undroid builds on [unkernel](https://github.com/pithings/unkernel) and uses a
pinned Android 17 / LineageOS 24 ARM64 image recipe from
[Wasmdroid](https://github.com/Aditya1404Sal/wasmdroid), by Aditya Salunkhe.
Its [pinned unkernel fork](https://github.com/Aditya1404Sal/unkernel/tree/3be2ce27a1a8f9387bdd544e2172263b248574ac) supplies the matching Android kernel patches,
image recipe and touch-input behavior. Undroid owns its browser interface,
APK tools, WISP configuration and native display integration. Upstream copyright and license notices are preserved.

ARM64 tagged-pointer handling and chunked checkpoint compression are adapted
from [Tian's Android runner](https://github.com/tian000/unkernel/tree/feat/browser-android-runner).

See [THIRD-PARTY.md](THIRD-PARTY.md), [LICENSE](LICENSE) and
[LICENSE-MIT](LICENSE-MIT) for component licenses and attribution.

Recent runtime backports and their verification boundaries are documented in
[the upstream update notes](docs/upstream-runtime-update.md). Low-memory behavior
can be selected in Advanced settings or shared with `?memory=low`; it may cause
background apps to reload more often.
