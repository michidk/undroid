# Working on Undroid

Undroid runs a real Android session in the visitor's browser so people can explore
Android and try APKs. This repository owns the website, Android runtime setup,
graphics integration and startup assets for <https://michidk.github.io/undroid/>.
Keep the project focused on that experience and preserve upstream attribution.

## Code ownership

| Path | Responsibility |
| --- | --- |
| `pages/ui.tsx`, `pages/components/ui/`, `pages/style.css` | React shell, shadcn/ui controls and Tailwind styling |
| `pages/main.ts` | Session lifecycle, control bindings, progress and diagnostics |
| `pages/graphics.ts` | Android graphics selection and browser GPU buffer presentation |
| `pages/launch-settings.ts`, `pages/network.ts` | Performance presets, saved settings and WISP configuration |
| `pages/boot-eta.ts`, `pages/asset-cache.ts` | Startup estimates and immutable asset caching |
| `guest/android/` | Android images, runtime configuration, APK installation, checkpoints and integration harnesses |
| `guest/base/`, `guest/src/` | Bootstrap and host control/file transfer needed to start and manage Android |
| `js/`, `src/`, `kernel/`, `gl/` | VM runtime, ARM64 execution, Android kernel build and WebGL renderer |
| `scripts/`, `.github/workflows/` | Static-site packaging and automated verification/deployment |

## Website and session behavior

- Use Bun with the committed `bun.lock`. Build controls from the existing
  shadcn/ui components and theme tokens.
- The setup page shows an explicitly illustrative phone. Start the VM after
  Launch Android or a validated `?apk=` link. Medium defaults to two guest CPUs, the standard display and
  WebGL; Low uses one CPU and the small display; High uses four CPUs. Advanced
  settings also offer eight CPUs and native 1080 × 1920 / 1440 × 2560 outputs.
  Keep their Android density at 480 / 640 DPI and scale the phone in CSS without
  reducing its render resolution.
- React owns the shell and progress display. The VM renderer owns the live phone.
  Keep settings controls mounted when collapsed or when switching views:
  `pages/main.ts` binds native controls once and updates them directly.
- Make the phone the main workspace. Keep session controls nearby and settings
  compact. Open the stock launcher with three-button navigation by default. APK links
  auto-start Android, skip Settings/Home warm-up and open the target app; keep the
  launcher installed as the Home/recovery fallback.
- Save launch preferences only after successful readiness. Shared configuration
  URLs use product defaults for omitted fields and override saved preferences. Bare visits restore saved preferences. Reject invalid URL values.
- Setup offers Home or an APK URL as the startup target. Copy configuration below
  Launch uses current controls, including unsaved edits; Home links omit `apk`.
- Accept local `.apk` files and HTTPS APK URLs. Keep the picker filtered to `.apk`
  and avoid arbitrary APK size caps. Prefer browser downloads in parallel with
  startup, then pass the APK into Android. Fall back to Android/WISP when browser
  CORS or network restrictions prevent a download. Stream fallback downloads with
  bounded buffers, timeouts and cleanup. Stop discards installed apps and changes
  from the active session. Validate app focus, drawn activity and SystemUI before
  reporting a linked app ready. Allow input while first-launch permission requests
  are shown. Invalid links must fail before boot. Guest-offline APK links can
  use browser downloads; explain when a WISP fallback or local upload is needed.
- Support offline mode and configurable WISP relays. Validate endpoint URLs;
  remote relays require `wss://`, while loopback may use `ws://`. Keep the
  copyable local-relay instructions available in the setup UI.
- Follow browser appearance by default, with light/dark overrides. Apply browser
  date/time and simulated battery/charging conditions after checkpoint creation
  and again after restoration. Serialize live updates and cancel them on Stop.
  Use Android framework commands so apps receive normal state changes.

## Rendering and input

- The Android 17 image requires WebGL2 and presents through native virtio-gpu
  scanout. Do not reintroduce a Wayland service, wland relay, software fallback
  control or compositor surface protocol. Report missing WebGL2 before boot.
- A browser software renderer still provides WebGL. Report its actual identity
  without silently changing the selected graphics path.
- Preserve the Android DRM composer, virtio-gpu/Mesa/minigbm path and direct
  scanout presentation in `pages/direct-display.ts`. Check Android's compositor renderer as well as browser
  WebGL availability. Do not treat either alone as proof of accelerated Android.
- Map input through the actual canvas rectangle, including CSS scaling and
  fullscreen letterboxing. Use native evdev touchscreen events, and release
  held input on cancellation, focus loss and Stop. Use `guest/android/home-input.ts`
  for density-aware navigation checks in browser and headless harnesses.
- A drawn launcher is insufficient for readiness. Check input focus, its UI
  thread, SystemUI response and the drawn navigation surface. The input readiness
  budget is 180 seconds for one CPU and 90 seconds for two, four or eight CPUs.
- Before clicking Home from Settings, wait for a drawn, touchable navigation-bar
  input window and responsive SystemUI. Verify actual compositor pointer input
  returns to the launcher.

## Startup, caches and performance

- Identify cached assets and checkpoints by the actual kernel bundle, Android
  images, launcher APK and startup configuration. Include CPU count, display,
  compilation and network configuration where the existing identity requires it.
- Apply CPU count, display size and density before Android init. Never restore
  the packaged default checkpoint under a different CPU count or display size.
  Verify online guest CPUs as well as host worker count.
- Preserve checkpoint compatibility checks and normal startup after failed
  restoration. Browser storage is optional and may be evicted. Clear only the
  requested Undroid cache; leave unrelated or older user storage untouched.
- Do not persist live WebGL objects or personal device conditions in shared
  checkpoints. The current native backend saves pre-init state only; it does not
  restore an already booted GPU session. Do not encode packaged checkpoints again on first use.
- Compress snapshots in bounded views without copying the complete encoded
  snapshot into a Blob. Preserve the gzip storage format.
- Keep app compilation opt-in. Before accepting `compile=speed`, verify ART
  `status=speed` and executable compiled mappings for Settings, Trebuchet and
  SystemUI. Preserve the compiler APEX path and canonical `/system_ext` context.
- Store verified compiled files separately in `undroid-compiled-apps-v1`, capped
  at 64 MiB and keyed by checkpoint identity. Apply them after the WebGL pre-init
  checkpoint and before Android init. Do not add a compiled archive to Pages.
- Learn ETA timings only from successful visible launches, keyed by build,
  configuration and restore route. Separate download throughput from CPU work.
  Failed, cancelled, hidden-tab and fallback runs must not calibrate estimates;
  an overrun remains visibly in progress.
- Preserve Android ARM64 top-byte pointer handling across execution tiers,
  atomics and cache operations. Keep tags in registers and writeback; bits 48–55
  must still fault. Do not describe this as MTE support.

## Verification

Run checks appropriate to the change:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run check:pages
bun run test:android-unit
bun run test:pages-ui
```

`bun run test` also covers the retained runtime. Run `zig build test` after ARM64
execution changes. Android integration checks need matching prepared assets:
`bun run android:check` checks Bionic/Binder prerequisites, `bun run test:pages`
is a native framebuffer harness; use the browser graphics harness for virgl, and `bun run test:android-graphics` checks the WebGL compositor and
real input. Use the existing harnesses and their reports; a successful APK
installation alone does not establish app compatibility.

`bun run build:pages-ui` refreshes the UI in an already prepared `dist-pages`.
`bun run build:pages` packages matching runtime and Android assets. Normal builds
reject missing or stale prepared data. Use `ANDROID_ALLOW_COLD_BOOT=1` only to
produce replacement startup data, then rebuild and verify the prepared package.

## Packaging and deployment

- Keep the site static and compatible with the `/undroid/` GitHub Pages path.
  Serve assets with relative URLs and preserve cross-origin isolation setup.
- Keep the complete Pages package below 998 MB. The workflows build Android
  assets through this repository's reusable workflows and cache by source inputs.
  Retain startup verification on cache hits.
- Before deployment, verify prepared startup over HTTP, Settings and Home
  pointer input, and Android HTTPS through WISP. Only `main` deploys; feature
  branches run checks without replacing the live site.
- Publish maintained source, required assets, licenses and automated checks.
  Keep downloaded images, build output, captures, profiling dumps, generated
  plans and local agent state out of Git. Use CI artifacts for temporary reports.
- Keep README instructions aligned with current commands and behavior. Preserve
  copyright/SPDX notices and the credits in `THIRD-PARTY.md`.
