#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
"""Apply reviewed kernel backports to the checksum-pinned Android source."""
import argparse
import hashlib
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('source', type=Path)
parser.add_argument('--check', action='store_true', help='Validate without changing the source')
args = parser.parse_args()
source = args.source.resolve()
target = source / 'kernel/patches/linux/wasm-add-the-Wasm-WebAssembly-architecture.patch'
patch = Path(__file__).with_name('patches') / 'timer-deadlines.patch'
before = 'b27502f999297f6801c56fce4747ed933ab191ec59f0f591b68c47c1f6c7cc13'
after = '9ecfe3f1904ce09d007f811166c2f878b98a626783c527df647005992894570b'
digest = lambda: hashlib.sha256(target.read_bytes()).hexdigest()
current = digest()
if current == after:
    print('Android timer-deadline backport already applied')
elif current != before:
    raise SystemExit('Android kernel source differs from the reviewed backport input; refusing to patch it')
else:
    command = ['patch', '--batch', '--forward', '-p1', '-i', str(patch.resolve())]
    subprocess.run(command + ['--dry-run'], cwd=source, check=True)
    if not args.check:
        subprocess.run(command, cwd=source, check=True)
        if digest() != after:
            raise SystemExit('Android kernel backport checksum mismatch')
    print('Android timer-deadline backport verified')
