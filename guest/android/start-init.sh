#!/bin/sh
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
# The caller creates a private mount/PID namespace with unshare -m -p -f
# --mount-proc=/android/proc, and retains its parent PID for nsenter commands.
set -eu
mount --make-rprivate /
mount --bind / /
cd /
exec chroot . /bin/sh -ec '
    cd /android
    mkdir -p oldroot
    pivot_root . oldroot
    /oldroot/bin/umount -l /oldroot
    exec /usr/local/sbin/kw-init
'
