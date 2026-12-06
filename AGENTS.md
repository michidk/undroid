# AGENTS.md

## Undroid

Undroid is an Android browser demo based on unkernel and Waydroid. Publish to
`michidk/undroid` on feature branches. Keep upstream attribution and licenses.
Use Bun and the committed bun.lock. Keep the site statically deployable on Pages.

Begin with a lightweight setup screen and an explicitly illustrative phone preview.
Low/Medium/High presets set 1/2/4 guest CPUs; Medium defaults to 2 with WebGL.
Only Launch starts the VM. Remember CPU/display/graphics/compilation settings
only after successful readiness; explicit URL values override saved fields. The input
readiness budget is 180 seconds on one CPU and 90 seconds on two or four CPUs;
successful one-CPU preparation can exceed 90 seconds under load. Keep advanced and network controls mounted when
transitioning to the workspace. Permit local loopback WISP over ws, require wss
for remote relays, and keep copyable local-server instructions in the UI.

The live phone is the main interface once launched. Keep Start, Stop and fullscreen next to it;
keep settings and APK installation compact. Credit unkernel in the footer without
using its logo as this project's identity. The default Android session opens the
stock launcher with its three-button navigation bar, not the optional Browser tools app.

The right-hand Device conditions panel controls Android appearance, browser time
and simulated battery/power state. Follow browser color preference by default,
with explicit light/dark overrides. Apply these settings after checkpoint saving
and again on every restored session; never bake browser time or personal device
conditions into a shared snapshot. Keep live updates serialized and abort them
when stopping. Use Android framework commands so apps receive normal changes.

Support local APK uploads and HTTPS APK links without an arbitrary APK size cap.
Keep URL downloads streamed to disk with bounded buffers, download timeouts and
cleanup on failure. URL downloads run inside Android through configurable WISP relays.
Keep offline mode and validate relay URLs. Stop discards session changes and apps.
Do not claim arbitrary APK compatibility from a successful install alone.

`pages/` owns the React website and its shadcn/ui components. Use the shared
components in `pages/components/ui/` for controls and Tailwind theme tokens for
styling. Keep settings content mounted when collapsed: the VM controller in
`pages/main.ts` binds native controls once and updates them directly. React owns
the shell and progress bar; leave the live Android display to the existing VM
renderer. `bun run build:pages-ui` refreshes only the interface in an already
prepared `dist-pages`; `bun run test:pages-ui` checks the controller bindings and
accordion/progress behavior without booting Android.

`pages/` owns the website. `guest/android/` owns Android startup, assets, app
installation and the maintained CI harnesses. Preserve the kernel, CPU emulator,
SDK and graphics bridges required to build the demo. Do not restore the upstream
website or its package-manager workspace.

Normal site builds require matching prepared Android data. Use the explicit
cold-boot flag only to create that data, then rebuild and verify it. Bind cached
state to the actual kernel, images, launcher APK and startup configuration. Verify
HTTP checkpoint restoration, real Settings and navigation-bar Home clicks, and
Android HTTPS over WISP before deploying. A drawn launcher alone is insufficient:
check input focus, launcher UI-thread response, SystemUI readiness and the drawn
navigation surface. Prepare Settings rendering, then verify an actual compositor
Home click returns to the stock launcher before reporting ready. Keep the wland
pointer-coordinate patch: the phone scales on mobile and in fullscreen.
After opening Settings, wait for a drawn, touchable navigation-bar input window
and a responsive SystemUI before sending Home; a Settings hierarchy can arrive
earlier and an early click can open a Settings row.
Synthetic Android pointer clicks must send motion before pressing: its Wayland
composer ignores pointer-enter coordinates. Keep browser and headless checks
on the shared `guest/android/home-input.ts` path. A packaged checkpoint must not
be encoded again on first use.
Keep the complete site below the 998 MB packaging budget.

Startup ETAs start with approximate ranges and learn successful visible launches
on the visitor's device. Key samples by build, configuration and restore route.
Separate download throughput from CPU work. Failed, cancelled, hidden-tab and
fallback runs must not calibrate the estimator. Report overruns as in progress.

CPU, display and app-compilation settings must affect the guest before Android
starts and be part of checkpoint identities. Verify online guest CPUs and actual
compiled app mappings. Use WebGL by default unless the URL explicitly selects Software. Only offer
software fallback when WebGL2 is unavailable, with a popup before continuing
and a persistent option to disable fallback. A software WebGL renderer is still
WebGL; report it without silently switching modes. Do not restore live WebGL objects.

ARM64 data accesses ignore only the top byte, across the reference interpreter,
decoded tier, JIT, atomics and cache operations. Preserve pointer tags in registers
and writeback; bits 48–55 must still fault. This is TBI, not MTE. Run `zig build test`
after CPU changes. Compress checkpoint buffers in bounded views without copying
the complete encoded snapshot into a Blob first; preserve the gzip storage format.

The Pages workflow builds its own kernel and images through reusable workflows.
Cache by source inputs and verify restored assets on cache hits. Only main deploys;
feature branches build without replacing the live site.

Publish production source, required assets, licenses and maintained automated
checks. Keep generated plans, ad hoc experiment scripts, local agent state,
profiling dumps, screenshots, downloaded images and build output out of Git.
CI may upload temporary verification reports as workflow artifacts.

The following upstream notes describe the retained engine and build system.

unkernel runs Linux 7.3, compiled to a single wasm module (`arch/wasm` with an
MMU), in Node 24 or a browser with JSPI. User space is unmodified aarch64
Linux ELF (ARMv8.0-A with FP, AdvSIMD and the crypto, CRC32 and LSE
extensions; a64/isa.md), run by kwemu, a software CPU in Zig linked
into the kernel: the AArch64 front end (src/a64: a reference interpreter, a
decoded-op tier and a wasm JIT) on an ISA-neutral MMU, block cache and JIT
core (src/emu). Its contract with the kernel is `include/kw_emu.h` (ABI 3).
The kernel bundle (`unkernel.wasm`) carries a small base initramfs that
boots a distro image (Alpine or Debian, read-only erofs, attached as a disk)
under an overlay root, or the base shell without one. README.md is the overview,
kernel/README.md maps the kernel directory and its build steps, and
guest/README.md the guest side (base initramfs, distro images, guest
programs).

`.agents/` has one file per area. Read the one for the area you change:

| File | Covers |
| --- | --- |
| [.agents/kernel.md](.agents/kernel.md) | kernel tree and patch workflow, `kw_emu.h` contract, memory model, JSPI, host imports, IRQs, arm64 user ABI, the two builds and two kernels; `.agents/kernel/` holds SMP, parking and snapshots, devices, config, kernel tests, guest images |
| [.agents/a64.md](.agents/a64.md) | the AArch64 CPU (src/a64): layout, group-file conventions, adding instructions, tests; `.agents/a64/` holds instruction semantics and the coverage tool (`isa.md`), the decoded-op tier (`tier.md`), the JIT (`jit.md`), numbers, rejected designs and levers (`performance.md`) |
| [.agents/kwemu.md](.agents/kwemu.md) | the ISA-neutral core: MMU and TLBs, block cache, JIT core (regions, invariants, SMP, compile window, host contract), softfloat, measuring, rejected designs |
| [.agents/js.md](.agents/js.md) | the SDK (`js/`): rules, build checks, disks, network stack and Wisp |
| [.agents/data-disk.md](.agents/data-disk.md) | the persistent data disk, overlay root, safe mode, image updates |
| [.agents/toolchain.md](.agents/toolchain.md) | patched wasm-ld, Binaryen, Zig 0.16, host tools, pinned downloads |
| [.agents/testing.md](.agents/testing.md) | quick checks per area, CLI exit codes, the full matrix, release CI |
| [.agents/gl.md](.agents/gl.md) | guest GL through virgl on WebGL2 (branch `webgl`): plan, measurements, headless tests |
| [.agents/vk.md](.agents/vk.md) | guest Vulkan on WebGPU (kwvk): the ICD, the host renderer, the SPIR-V translator, the relay and headless tests |
| [.agents/va.md](.agents/va.md) | guest VA-API on WebCodecs (kwva): the libva driver, the host decoder and its codecs (VP9, H.264, AV1, HEVC), decoders other than the modelled one, zero-copy output (dmabuf export into virtio-gpu resources), the relay and headless tests |
| [.agents/x64.md](.agents/x64.md) | x86-64 and i386 guest binaries: box64 and qemu-user behind binfmt_misc, what runs and what does not, measurements, a native front end and its references |
| [.agents/status.md](.agents/status.md) | roadmap and open issues; read only for planning, or when asked |

## Building and testing

```sh
./setup.sh                  # check prerequisites, then zig build + kernel/build.sh all
zig build test              # A64 unit tests and guests against qemu-aarch64
kernel/build.sh kernel      # the UP kernel, refreshes the bundle (smp: the SMP kernel)
node js/cli.ts              # boot Alpine (vendor/build/distro) on the bundle; --help lists options
```

Run the quick check for what you changed (testing.md, Quick checks); the
full matrix is for releases or when asked. Do not run the browser tests
(`web/test/`) unless asked.

`vendor/` (gitignored) holds the kernel tree `vendor/src/linux-wasm-kernel`
(branch `kw-arm64-user`), `vendor/src/llvm22`, the toolchain and all build
outputs; `kernel/patches/` is the only durable record of those branches.

## Easy to break

These cut across areas; each area file lists its own invariants.

- Bump `KW_ABI_VERSION` on any layout or semantic change to
  `include/kw_emu.h` (kernel.md).
- `kw_defconfig` is maintained by hand and Kconfig drops options silently:
  check `$KOUT/.config` after changing it.
- Never use `switch_root` in the guest's init: it empties rootfs, the
  overlay's lower layer (data-disk.md).
- Never clear the IndexedDB store `kwdisk:kwdata-v1` in code or tests: it
  is the user's persistent disk (data-disk.md).

## Changing things

- **Kernel**: commit on `kw-arm64-user` in `vendor/src/linux-wasm-kernel`
  (a fixup of the patch it changes), then `kernel/build.sh patches`
  (kernel.md).
- **wasm-ld**: commit in `vendor/src/llvm22`, run `kernel/build.sh
  toolchain`, and re-export (toolchain.md).
- **Guest image**: `kernel/build.sh base` (the base initramfs and the
  bundle) or `kernel/build.sh distro [NAME]` (the images and
  `distros.json`); guest/README.md.
- **Page**: `bun run build:pages` packages the pinned Android fixture and SDK.
  `.github/workflows/pages.yml` deploys the static example on GitHub Pages.

## Conventions

- Commit messages are imperative sentences, optionally prefixed with an
  area (`web: `); kernel patches use kernel style (kernel.md). No
  `Signed-off-by` lines.
- New files get an SPDX header and a copyright line: GPL-2.0-or-later,
  except MIT for JavaScript (`js/`, `web/`, SDK tests) and GPL-2.0-only
  for kernel patches.
- If a change contradicts a statement in a doc, fix that statement in the
  same commit. Do not audit the docs or document new details unless asked.
  Docs describe the current state (no history, no commit hashes); date
  measurements.

Performance configurations are explicit URL settings: `cpus=1|2|4`,
`display=standard|small`, `compile=off|speed`. Apply density and output size before
Android init. Include CPU/display/compilation in checkpoint identities and never
restore the default packaged snapshot at a different display size or CPU count.
Compilation may use it as a base, then save under the compiled configuration. ART preparation must
verify both `status=speed` and executable dalvik-cache mappings for Settings,
Trebuchet and SystemUI. Preserve the compiler APEX location and canonicalize
`/system_ext` in its class-loader context to match app loading. It can take tens of
minutes and is not proof of faster interaction. WebGL saves verified built-in ART
files separately in `undroid-compiled-apps-v1`, capped at 64 MiB and keyed by the
full checkpoint identity. Apply them after the pre-init snapshot and before
Android init; verify executable mappings on reuse. Do not ship an extra compiled
archive inside the nearly full Pages package or enable compilation by default.
Test online guest CPUs as well
as host worker count. The local Docker toolchain is an alternative when Actions
is disabled; `KW_LLVM_DIR` builds the patched lld against installed LLVM libraries.

Startup ETAs use rough native benchmark ranges until the first successful visible
launch on this device. Learn only successful per-phase timings, keyed by build,
configuration and actual restore route. Separate measured download throughput
from fixed work. Cancelled, hidden, failed or fallback runs must never calibrate
ETAs. An overrun must remain visibly in progress, not promise zero seconds.

Pages CI builds its kernel and images in reusable workflows in this repository,
without historical run IDs. Cache by build inputs and keep startup verification
on cache hits. Only main deploys; feature branches build without replacing Pages.
