<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Michael Lohr <michael@lohr.dev> -->

# Android17 virtio image

`images.json` pins Aditya Salunkhe's Wasmdroid unkernel fork at
`3be2ce27a1a8f9387bdd544e2172263b248574ac`, including the SHA-256 of its
source archive. `prepare-system.py` fetches only that small source archive
into `vendor/android/source`. It does not fetch Android images.

`pack-system.sh` invokes the pinned `guest/distro/android/build.sh` recipe
on a disposable Linux runner with root loop-mount access and at least 60 GB
free. Its `pins.sh` checks the LineageOS 24.0 / Android17 QEMU arm64-only
UTM archive and qcow2 member, as well as each preinstalled APK. The recipe
merges the system, system_ext, product, vendor, odm and module partitions,
patches init/netbpfload/libmeminfo with input checksums, repacks the APEXes,
preserves SELinux labels and capabilities, and verifies its EROFS extraction
against the staged root. Undroid selects zstd level 15 through the recipe's
`KW_EROFS_COMPRESS` option; levels 22 and 19 did not finish within the
90-minute runner budget. A per-thread census confirmed active CPU compression
and continuing I/O rather than a blocked builder. The published image must still pass the 900 MB
size check. It uses the image's native DRM composer,
Mesa virgl and minigbm. No Wayland service, compositor or input FIFO is added.
The upstream recipe and files retain their GPL and contributor attribution.

`adapt-source.py` removes the upstream optional kwtty service and selects the
byte-identical GitHub mirror of erofs-utils. Its pinned checksum is unchanged;
kernel.org returned empty HTTP 200 responses on the CI runner. It also omits
the optional Fennec APK and native libraries to fit the 900 MB image budget,
and makes the remaining WebView-based FOSS Browser the default browser.
Android WebView, all platform/APEX patches and the other bundled apps remain. Undroid's
bootstrap and control server continue outside Android's private mount/PID
namespace. Android's `kw-init` starts `init selinux_setup`, which loads the
image's SELinux policy before its second stage. The parent installs
BrowserHome.apk into the writable overlay before starting Android. `/data`
is a disposable tmpfs on every boot.

`publish-image.py` checks the image against its build metadata and the
900 MB image budget, then publishes `vendor/android/web/system.erofs` and
`images.json`. That manifest has `format: "erofs"` and exactly one
`images.system` record with `file`, `bytes` and `sha256`. The unified root
mounts from `/dev/wda`; there is no vendor disk. Upstream image provenance
is retained under `build` in the output manifest.

`build-kernel.sh` uses the same pinned fork's complete kernel patch series
and `android.config` for UP and SMP, including real multitouch evdev,
Android memfd/ashmem, BPF, SELinux and ABGR virtio scanout. It bundles those
kernels with this repository's bootstrap so APK execution and host control
remain available. The checked-in `kernel.config` records that Android
fragment for inspection; it is not a substitute for the fork's patch series.

For identical rebuilds, pass the same PKCS#12 APK signing key in
`KW_ANDROID_KEY` with an optional `KW_ANDROID_KEY_PASS`. Without an explicit key, the recipe creates and caches its upstream local
development test key. Rebuilds are byte-reproducible only when that same
key is retained. The key and image epoch are inputs to the upstream
reproducibility guarantee. The source pin includes the
original package licenses and build scripts.

These recipes have source and packaging checks. A successful CI build still
needs a real browser cold boot and tests of display, touch, APK installation
and WISP networking before a release can claim those behaviors work.
