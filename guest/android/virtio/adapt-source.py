#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
"""Remove the optional upstream tty service; Undroid retains its outer control server."""
from pathlib import Path
import sys

path = Path(sys.argv[1]) / 'guest/distro/android/rootfs/system/etc/init/zz-kw-android.rc'
source = path.read_text()
block = '''service kwtty /usr/bin/kwbox tty serve
    seclabel u:r:shell:s0
    user root
    group root
    disabled

'''
if block in source:
    source = source.replace(block, '').replace('    start kwtty\n', '')
    path.write_text(source)
assert 'kwtty' not in source, 'Unexpected upstream tty service definition'
