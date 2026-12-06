# Android interaction performance

Analysis date: 2026-12-06.

The current evidence points to CPU contention in the emulated Android system
as the main limiter in early interactions. WebGL accelerates GLES commands but
does not execute Android application code, ART, view layout, Binder, input
handling or the CPU side of SurfaceFlinger on the browser GPU. The setup defaults to two emulated ARM64 CPUs and offers one or four in its presets.
The diagnostic below used the earlier one-CPU configuration.

## Fresh diagnostic evidence

A complete browser integration attempt used the packaged kernel and Android
images, a cold Android start with prepared data, one guest CPU and 2 GiB RAM.
The host has eight logical CPUs; its load average was approximately three during
the test. No physical GPU is available in this container, so Chromium used
SwiftShader. This diagnoses the local execution path, not Vivaldi performance
on a physical GPU. These are single diagnostic observations, not a controlled
before/after benchmark or a steady-state scrolling measurement.

Two separate ten-second host scheduler samples identified the VM's
DedicatedWorker as the busiest thread. During Settings/Home verification,
it consumed 90.7% of one host core. The page main thread consumed 3.3%, and
its compositor thread 1.8%. These are CPU times, not GPU utilization.

The guest interaction census covered approximately 73.7 seconds, including
readiness checks and census overhead. It reported:

- CPU pressure `some avg10=100.00`, while memory pressure remained zero.
- No additional VM idle events during the observed interval.
- SystemUI and Settings main threads as the largest matched thread consumers,
  followed by rendering and Android service work. The sample also saw 224 new
  threads and 30 exits; CPU deltas exclude those without a complete interval.
- ART (`libart.so`) as the largest named source of sampled guest instructions,
  followed by Bionic, the linker and Android framework code. Instruction share
  is not CPU-time share; the unshared UP kernel cannot supply time samples.
- Approximately 1.08 seconds of host JIT compilation during the 73.7-second
  interval. Recompilation alone does not explain the delay.

Across the complete attempt, 265 full GPU frames resolved with no missing or
rejected buffers and no GL errors. Image resolution accumulated approximately
385 ms, and the renderer recorded approximately 27 ms of explicit fence parking.
Those counters exclude other graphics work, including guest CPU work, command
submission and GPU execution not represented by these waits. They do not prove
that all graphics overhead is negligible. Frame counts over a boot are not FPS.

The attempt failed its real navigation-bar Home check after approximately
281 seconds. A functioning GLES path is therefore insufficient evidence of a
responsive Android system. Further investigation traced this Home failure to a
readiness race. Settings exposed its view hierarchy before SystemUI published a
visible, touchable navigation window. A click at the Home coordinates then hit a
Settings row. Startup now waits for that window, its drawn surface and a
responsive SystemUI service before sending real compositor input. A fresh
two-CPU WebGL run passed Settings/Home verification in approximately 162 seconds
from startup, with 209 GPU frames and no missing buffers or GL errors. This is
a correctness result, not a comparative speed measurement.

Raw reports remain ignored under `vendor/android/lag-analysis/`:
`result.json`, `host-boot-cpu.json`, `host-interaction-cpu.json` and `browser.log`.

## Avoidable overhead corrected

Startup readiness previously called `getImageData` directly on the live display
canvas. Repeated reads can make Chromium switch a Canvas2D backing store from
GPU to CPU, making subsequent ImageBitmap presentation more expensive.
Readiness now copies to a separate canvas configured for frequent reads. It
retains the same visibility and pixel thresholds and does not read the live
presentation context. A real headless Chromium check passed 14 cases covering
visible pixels, repeated inspection, clearing, hidden canvases and undersized
surfaces, with access to the live context deliberately blocked.

Window maximization previously used wrapper-object identity in a WeakSet.
Wland returns fresh window wrappers from every `windows()` call, so subsequent
window notifications could repeat maximize/configure requests. The controller
now remembers stable window keys and skips already-maximized windows.

These remove concrete sources of unnecessary work. Their effect on physical-GPU
interaction latency has not been measured; no speedup is claimed.

## Remaining performance work

Measure delivered Android frame intervals and complete app drawing on a physical
GPU. The CPU matrix below measures first visible response. It does not establish
smooth scrolling or native Android performance. The next CPU investigation needs
time samples and symbols in ART/framework hotspots; the earlier instruction census
cannot distinguish interpreter, GC and JIT time.

Verified compiled ART files can be reused by cold WebGL boots. The current Pages
package has less than 1 MiB spare capacity, so the roughly 39 MiB evaluation
archive is not shipped. Opt-in `compile=speed` saves only verified built-in app
code in a separate local cache, capped at 64 MiB. Cache identities include the
build and launch configuration. Extraction happens after saving the pre-init
checkpoint and before Android starts. Reuse verifies both ART status and executable
mappings. First preparation can still take tens of minutes; compilation stays off
by default. The current data does not establish an interaction benefit from AOT.

Native Android speed is not an established target for this implementation.
Desktop Android emulators generally execute guest instructions with hardware
virtualization; this browser demo translates ARM64 instructions in software.
A remote hardware-backed emulator could avoid that cost but would require a
server and would change the local, static-hosted product.

## Reproduction and validation

Run one Android VM at a time:

```sh
ANDROID_GRAPHICS_PROFILE=1 CHROMIUM=/path/to/chrome \
  ANDROID_REPORTS=vendor/android/lag-analysis bun run test:android-graphics
```

The opt-in report records scheduler deltas, instruction-file deltas, VM counters,
recent browser animation-frame intervals and main-thread long tasks. Diagnostics
add overhead and are disabled in ordinary CI runs. Browser rAF intervals are not
Android frame delivery or input latency. The fresh run above preceded the added
rAF/long-task fields; it used the separate host scheduler samples instead.

Project and Pages type checks pass. The Pages UI rebuild and 83 focused tests
pass. A fresh Android browser run passed the Home check after the readiness fix.
The independent interaction benchmark remains separate from that correctness
result; failed benchmark workloads must not contribute latency samples.


## Repeatable interaction comparison

The maintained browser benchmark uses a fixed 360 × 640 WebGL display and
2 GiB RAM. It discards a complete warm-up workload before measuring Settings
opening, wheel scrolling, keyboard entry of `wifi` and navigation Home.
Settings opens through an Android activity command. Other actions use the real
Wayland input path. Each latency stops at the first visible content change,
polled every 25 ms through a separate scratch canvas. Android UI hierarchy and
focus checks run outside the timed intervals and reject unsuccessful actions.
This measures first response, not animation FPS or time until all content settles.

```sh
CHROMIUM=/path/to/chrome bun run benchmark:android
CHROMIUM=/path/to/chrome bun run test:android-compiled-cache
```

The matrix rotates CPU order over five independent boots per configuration,
runs one VM at a time, and reports medians and ranges. It checks actual online
guest CPUs and fails on missing UI responses or graphics errors. Reports stay
under ignored `vendor/android/benchmark-matrix/`. Completed runs can be resumed
only with matching source and runtime hashes. Profiling is disabled while timing.

Set `ANDROID_COMPILED_DATA` to a directory containing a matching `seed.json`
and verified `data.tar.gz` to include a two-CPU compiled-data variant. The probe
round-trips the archive through the production browser cache before applying it,
then verifies executable ART mappings and that recompilation was unnecessary.
This fixture is local evaluation input, not a shipped Pages asset.


## Completed CPU comparison

Twenty independent boots completed successfully, five for each CPU configuration
and five additional two-CPU compiled-data checks. Each completed run passed the
Settings, scrolling, keyboard-text and real navigation Home checks, with zero
missing GPU buffers or host GL errors. One further attempt was interrupted by an
environment restart and rerun. Seventeen completed runs survived that restart;
source/runtime hashes matched on resume. This was an interrupted host process,
not a successful latency sample.

These runs used local HTTP assets, offline Android, a fixed 360 × 640 display,
2 GiB RAM and headless Chromium with SwiftShader. The shared host exposes eight
logical CPUs and a seven-core cgroup quota. Background load varied substantially,
including load averages above nine near the restart. The results describe this
shared software-GPU environment and do not predict Vivaldi or physical-GPU latency.

Values are median and minimum–maximum over five independent successful runs.
Startup includes cold local VM preparation through verified Home, excluding the
later benchmark warm-up. It does not measure internet downloads or restoring a
visitor's saved startup.

| Metric | 1 CPU | 2 CPUs | 4 CPUs |
| --- | --- | --- | --- |
| Cold startup, seconds | 253.6 (233.9–357.8) | 144.1 (134.2–171.7) | 101.9 (98.5–145.0) |
| Settings first response, ms | 1318 (1249–2719) | 1073 (961–1454) | 967 (863–1299) |
| Scroll first response, ms | 273 (265–379) | 190 (183–340) | 161 (152–281) |
| Typing first response, ms | 231 (197–374) | 257 (172–277) | 187 (141–281) |
| Home first response, ms | 1874 (1612–3387) | 1066 (1026–1390) | 1002 (845–1511) |

Startup medians fall with additional CPUs, and two-CPU Home responses are faster
than one-CPU responses in every completed sample. Most other response ranges
overlap. Four CPUs do not establish a consistent interaction advantage over two,
and none of these numbers establish native fluency. Keep the two-CPU balanced
setup as the default and offer four CPUs for computers with spare capacity.

The compiled-data variant passed its production IndexedDB load/apply/export/save
path and executable mappings for Settings, Trebuchet and SystemUI in all five
boots without recompilation. Its verification/export adds work before the
benchmark warm-up, so it is not an equal-preparation comparison with the baseline.
No AOT speedup is claimed. Its raw timings remain in the report for inspection.

The one-CPU preparation checks took up to about 132 seconds in these successful
runs. The website now allows 180 seconds for that input-readiness check on one
CPU, while retaining 90 seconds for two or four CPUs. This avoids rejecting
successful slow boots; it does not change emulation speed.

Raw reports and metadata remain ignored under
`vendor/android/benchmark-matrix-verified/`. The source/runtime identity is
`80b459f49b00d0b7e9e6d043fb0b332851027cc149a16e3be87927ab4e64a0ca`.
The browser-storage check, 83 focused tests, project/Pages type checks and UI
build also pass. No kernel, image or CPU-emulator changes are included here.
