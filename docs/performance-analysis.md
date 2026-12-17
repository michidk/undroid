# Android 17 performance verification

Updated: 2026-12-08.

## What is verified

[CI run 47960261903](https://github.com/michidk/undroid/actions/runs/47960261903)
passed a cold boot and a fresh Chromium process using the packaged prepared data.
Both verified native Mesa/virgl and virtio-DRM, Settings to Home touchscreen input,
local APK installation, URL APK download/install/open through WISP, and guest
HTTPS access. App focus and visible pixel changes passed, with zero GPU/GL errors.
Separate kernel checks covered 1, 2, 4 and 8 CPUs.

The browser checks used two CPUs, a 360 × 640 display and SwiftShader. These are
correctness results, not evidence of physical-GPU fluency or a performance
advantage over Wasmdroid. No controlled Android 17 comparison is complete yet.

## Startup difference to measure

Undroid restores matching checkpoints taken **before Android init** and reuses
prepared Android data files. Android framework, apps and graphics services still
start on each launch. This is not a snapshot of a running Android desktop.

[Wasmdroid documents](https://github.com/Aditya1404Sal/wasmdroid#how-it-works)
restoring an already booted phone, retaining startup downloads in OPFS and
fetching its system image in stages. That is a relevant architectural difference
for repeat startup, not a measured speed ratio. Record the restore route that
actually ran on each side.

WebGL handles supported graphics operations. Android app code, ART, layout,
Binder and CPU composition work still execute through the ARM64 emulator.

## Reproduce the interaction workload

Prepare a verified Pages package in `dist-pages`. Set `CHROMIUM` to a browser
with WebAssembly JSPI support and `ANDROID_WISP` to a reachable relay. The
integration harness always checks guest HTTPS. Run only one Android VM at a time.

For one independent boot, set `ANDROID_GRAPHICS_CPUS=4`,
`ANDROID_GRAPHICS_DISPLAY=1080p`, `ANDROID_BENCHMARK_TRIALS=1` and
`ANDROID_REPORTS=vendor/android/benchmark-sanity`, then run
`bun run test:android-graphics`.

For five independent boots, set `ANDROID_BENCHMARK_CPUS=4`,
`ANDROID_GRAPHICS_DISPLAY=1080p`, `ANDROID_BENCHMARK_REPETITIONS=5` and
`ANDROID_BENCHMARK_REPORTS=vendor/android/benchmark-1080p`, then run
`bun run benchmark:android`. Keep the same `CHROMIUM` and `ANDROID_WISP` values.

CPU selections can be comma-separated values from `1,2,4,8`; the default is
`1,2,4`. Display choices are `small`, `standard`, `1080p` and `1440p`; the default
is `standard`. Match the other implementation's actual settings first.

The matrix rotates configuration order, discards a complete warm-up workload
per boot and measures Settings opening, scrolling, typing `wifi` and Home.
Settings opens through an Android activity command. Other actions use native
evdev input. Timers stop at visible content changes, polled every 25 ms through
a separate scratch canvas. UI checks reject incorrect actions. This measures
first response, not animation FPS or time until all content settles.

Reports include samples, medians, ranges, display, browser version, CPU model
and quota. Source/runtime hashes and machine settings prevent resuming with
different inputs. Reports remain ignored under `vendor/android/`. Record failed
attempts as well; failures and timeouts are not latency samples.

## Requirements for a fair comparison

Use the same browser build, machine, GPU renderer, CPU count, display, workload
and relay. Alternate implementations over at least five independent runs each.
Separate first-visit downloads, cached startup and steady interaction. Startup
must end at a drawn interface that accepts input. Account for preloading before
Start separately. Profile a separate run to identify the limiter, leaving
profiling disabled while timing.

Use a physical GPU to assess the intended desktop experience. SwiftShader does
not establish hardware-GPU fluency. Do not select a winner if a side fails, its
configuration is unknown or the difference is smaller than run-to-run variation.
The public Wasmdroid site requires human verification. A failed challenge is an
access failure, not a startup measurement.

## Earlier measurements

The CPU matrix and scheduler observations previously documented here used an
earlier Android image and graphics integration. They do not describe the native
Android 17 version. The original evidence remains in the
[historical report](https://github.com/michidk/undroid/blob/0f16cc69763185bb63bcfa025223904106c1c114/docs/performance-analysis.md).
Do not use those numbers as evidence of a current speedup.
