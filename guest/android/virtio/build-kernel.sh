#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
# Fork hardware/Android17 kernel with Undroid's outer bootstrap and control server.
set -euo pipefail
root="$(cd "$(dirname "$0")/../../.." && pwd)"
[ "$(df -Pk "$root" | awk 'NR==2 {print $4}')" -ge 58593750 ] || { echo 'Keep at least 60 GB free before building Android kernels' >&2; exit 1; }
python3 "$root/guest/android/prepare-system.py"
source_root="$root/vendor/android/source"
python3 "$root/guest/android/virtio/update-kernel.py" "$source_root"
export KW_BUILD="${KW_BUILD:-$root/vendor/build}"
export KOUT="${KOUT:-$KW_BUILD/kernel}"
export KOUT_SMP="${KOUT_SMP:-$KW_BUILD/kernel-smp}"
export KW_EXTRA_CONFIG=android.config
# The source pin supplies the entire matching patch series, including multitouch,
# ashmem ioctls, Android BPF ring buffers, irq_work and virtio ABGR scanout.
for step in toolchain kernel smp; do
    bash "$source_root/kernel/build.sh" "$step"
done
# Compile and bundle our initramfs, preserving /init, vsock and APK control.
unset KW_EXTRA_CONFIG
export KW_SMP=1
bash "$root/kernel/build.sh" base
