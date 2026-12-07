#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
# Run on a disposable Linux build runner with loop-mount permission.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
[ "$(df -Pk "$root" | awk 'NR==2 {print $4}')" -ge 58593750 ] || { echo 'Keep at least 60 GB free before building Android images' >&2; exit 1; }
python3 "$root/guest/android/prepare-system.py"
source_root="$root/vendor/android/source"
# The recipe drops to the runner user to build erofs-utils. Create its
# parent directories before sudo so they remain writable by that user.
mkdir -p "$source_root/vendor/toolchain" "$source_root/vendor/downloads" "$source_root/vendor/build"
# Keep upstream patches, APEX repacking, labels and verification together.
# Only replace its optional tty service; the outer bootstrap serves control.
python3 "$root/guest/android/virtio/adapt-source.py" "$source_root"
mkdir -p "$root/vendor/android/web"
zig="${ZIG:-$(command -v zig)}"
args=(env "ZIG=$zig" "JOBS=${JOBS:-2}" "KW_ANDROID_OUT=$root/vendor/android/image" "KW_EROFS_COMPRESS=${KW_EROFS_COMPRESS:-zstd,level=19}")
if [ -n "${KW_ANDROID_KEY:-}" ]; then
    args+=("KW_ANDROID_KEY=$KW_ANDROID_KEY" "KW_ANDROID_KEY_PASS=${KW_ANDROID_KEY_PASS:-}")
fi
if [ "$(id -u)" = 0 ]; then
    "${args[@]}" bash "$source_root/guest/distro/android/build.sh"
else
    sudo "${args[@]}" bash "$source_root/guest/distro/android/build.sh"
fi
python3 "$root/guest/android/virtio/publish-image.py" "$root/vendor/android/image" "$root/vendor/android/web"
