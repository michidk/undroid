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

# GitHub serves the same pinned tarball; kernel.org sometimes returns an empty 200 response on CI.
pins = Path(sys.argv[1]) / 'guest/tools/pins.sh'
source = pins.read_text()
origin = 'https://git.kernel.org/pub/scm/linux/kernel/git/xiang/erofs-utils.git/snapshot/erofs-utils-'
mirror = 'https://github.com/erofs/erofs-utils/archive/refs/tags/v'
assert origin in source or mirror in source, 'Unexpected erofs-utils source URL'
pins.write_text(source.replace(origin, mirror))

# Keep the WebView-based FOSS Browser; the additional Fennec payload exceeds the Pages budget.
android = Path(sys.argv[1]) / 'guest/distro/android'
pins = android / 'pins.sh'
source = pins.read_text()
source = '\n'.join(line for line in source.splitlines() if not line.lstrip().startswith('"org.mozilla.fennec_fdroid_')) + '\n'
source = source.replace('ANDROID_APPS_LIBS=(org.mozilla.fennec_fdroid)', 'ANDROID_APPS_LIBS=()')
assert 'ANDROID_APPS_LIBS=()' in source, 'Unexpected Android native app list'
pins.write_text(source)
edits = android / 'apk-edits'
edits.write_text('\n'.join(line for line in edits.read_text().splitlines() if not line.startswith('product/app/org.mozilla.fennec_fdroid/')) + '\n')
provision = android / 'rootfs/usr/lib/kw-android/provision.sh'
provision.write_text(provision.read_text().replace('cmd role add-role-holder $r org.mozilla.fennec_fdroid', 'cmd role add-role-holder $r de.baumann.browser'))
# install_tree creates directories through their files; the label pass expects this path.
(android / 'rootfs/product/etc/preferred-apps/kw-browser.xml').write_text('<preferred-activities />\n')
