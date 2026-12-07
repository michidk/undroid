#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
# Distinguish compression work from a blocked image builder before another long run.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
census() {
    date -u
    ps -eLo pid,tid,pcpu,rss,wchan:32,comm | awk 'NR == 1 || /mkfs.erofs/'
    for pid in $(pgrep -x mkfs.erofs || true); do
        sudo cat "/proc/$pid/io" || true
        sudo timeout 3 strace -f -c -p "$pid" || true
    done
    if [ -d vendor/android/image/work/layout ]; then
        sudo find vendor/android/image/work/layout -maxdepth 1 -type f -printf '%f %s bytes\n'
        sudo find vendor/android/image/work/layout -maxdepth 1 -name '*.log' -exec tail -10 {} \;
    fi
    free -m
}
(
    while sleep 60; do census; done
) &
monitor=$!
trap 'kill "$monitor" 2>/dev/null || true' EXIT
bash guest/android/pack-system.sh
census
