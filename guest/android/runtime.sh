#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
# Runs in the outer bootstrap. Its control server keeps serving after Android pivots.
set -eu
[ "${ANDROID_DISK_FORMAT:-erofs}" = erofs ] || { echo 'Android requires the unified EROFS image' >&2; exit 1; }
mkdir -p /android-lower /android-rw /android
mount -t erofs -o ro /dev/wda /android-lower
mount -t tmpfs -o size=256m tmpfs /android-rw
mkdir -p /android-rw/upper /android-rw/work
mount -t overlay overlay -o lowerdir=/android-lower,upperdir=/android-rw/upper,workdir=/android-rw/work /android
UNDROID_DENSITY=160
printf '\nro.sf.lcd_density=%s\n' "$UNDROID_DENSITY" >> /android/vendor/build.prop
for path in /android/usr/local/sbin/kw-init /android/system/bin/init; do
    [ -x "$path" ] || { echo "Missing Android17 virtio image component: $path" >&2; exit 1; }
done
[ -f /android/vendor/apex/com.android.hardware.graphics.composer.drm_hwcomposer_upstream.apex ] || { echo 'Missing DRM composer APEX' >&2; exit 1; }
[ -c /dev/dri/card0 ] || { echo 'Missing native virtio-gpu DRM device' >&2; exit 1; }
# Preserve actual driver identity before Android logging can wrap the kernel ring.
dmesg | grep -F '[drm] Initialized virtio_gpu ' > /tmp/android-drm-init.log
# InputReader consumes real evdev nodes created by kwinput and ueventd.
[ -c /dev/input/event0 ] || { echo 'Missing native evdev devices' >&2; exit 1; }
mkdir -p /android/system/app/BrowserHome
# Parent writes BrowserHome.apk here before starting the private PID namespace.
mkdir -p /dev/binderfs
mount -t binder binder /dev/binderfs
for device in binder hwbinder vndbinder; do
    [ -c "/dev/binderfs/$device" ]
    chmod 666 "/dev/binderfs/$device"
    ln -sf "binderfs/$device" "/dev/$device"
done
mount --rbind /dev /android/dev
mount --rbind /sys /android/sys
mount -t proc proc /android/proc
mount -t tmpfs -o size=512m,mode=0771,uid=1000,gid=1000 tmpfs /android/data
mount -t tmpfs -o mode=0755 tmpfs /android/linkerconfig
mount -t tmpfs -o mode=0755 tmpfs /android/apex
