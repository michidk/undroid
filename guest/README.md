<!-- SPDX-License-Identifier: GPL-2.0-or-later -->
<!-- Copyright (C) 2026 Pooya Parsa <pooya@pi0.io> -->
# Android guest

`android/` owns Android system/vendor images, runtime configuration, APK
installation, startup checkpoints and integration checks. `base/` builds the
small BusyBox initramfs that mounts the kernel interfaces and serves host control
sessions before Android starts. The host then invokes `android/runtime.sh` and
`android/start-init.sh` to mount the Android images and start Android init in its
own namespaces.

The bootstrap is required for file transfer, Binder checks, Android setup and
snapshot preparation. It does not boot other Linux distributions or install
desktop packages.

| Path | Purpose |
| --- | --- |
| `android/images.json` | Pinned Android system/vendor image URLs and checksums |
| `android/prepare-system.py` | Download and verify the Android images |
| `android/pack-system.sh` | Pack Android images as compressed EROFS disks |
| `android/kernel.config` | Binder and other Android kernel requirements |
| `base/` | Bootstrap init, mounts, BusyBox and host control tools |
| `src/` | Guest side of vsock, host filesystem transfer and command execution |
| `src/test/` | Kernel and ARM64 ABI checks used to validate the Android engine |
| `lib/` | Shared build environment and reproducible file staging |
| `tools/` | Initramfs writer and pinned EROFS build tools |

```sh
kernel/build.sh base
bun run android:prepare
bun run android:check
bun run test:android
```

The separate Bionic fixture is a small Android compatibility check, not the
showcase system image. See the [root README](../README.md) for Pages packaging
and complete Android verification.
