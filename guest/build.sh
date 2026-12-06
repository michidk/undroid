#!/usr/bin/env bash
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
# Build the Android bootstrap initramfs.
set -euo pipefail
case "${1:-}" in
base) exec "$(dirname "$0")/base/build.sh" ;;
*) echo "usage: guest/build.sh base" >&2; exit 2 ;;
esac
