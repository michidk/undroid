#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
"""Check the publication boundary without building or downloading Android."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

publish = Path(__file__).with_name('publish-image.py')
with tempfile.TemporaryDirectory() as temporary:
    source = Path(temporary) / 'source'
    output = Path(temporary) / 'web'
    source.mkdir()
    output.mkdir()
    payload = b'Android root publication test\n'
    (source / 'android.erofs').write_bytes(payload)
    metadata = {'bytes': len(payload), 'sha256': hashlib.sha256(payload).hexdigest()}
    (source / 'image.json').write_text(json.dumps(metadata))
    (output / 'vendor.erofs').write_bytes(b'stale second disk')
    command = [sys.executable, str(publish), str(source), str(output)]
    subprocess.run(command, check=True, stdout=subprocess.DEVNULL)
    manifest = json.loads((output / 'images.json').read_text())
    assert manifest['format'] == 'erofs'
    assert list(manifest['images']) == ['system']
    assert manifest['images']['system'] == {
        'file': 'system.erofs', 'bytes': len(payload), 'sha256': metadata['sha256']}
    assert (output / 'system.erofs').read_bytes() == payload
    assert not (output / 'vendor.erofs').exists()
    (source / 'android.erofs').write_bytes(b'tampered root')
    result = subprocess.run(command, capture_output=True)
    assert result.returncode != 0
    assert b'differs from its verified build manifest' in result.stderr
    assert (output / 'system.erofs').read_bytes() == payload
print('Android publication checks passed')

# Adaptation must preserve the tool pin and tolerate a prepared source tree.
with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    rc = root / 'guest/distro/android/rootfs/system/etc/init/zz-kw-android.rc'
    rc.parent.mkdir(parents=True)
    rc.write_text("service kwtty /usr/bin/kwbox tty serve\n    seclabel u:r:shell:s0\n    user root\n    group root\n    disabled\n\non post-fs-data\n    start kwtty\n")
    pins = root / 'guest/tools/pins.sh'
    pins.parent.mkdir(parents=True)
    pins.write_text('EROFS_UTILS_URL="https://git.kernel.org/pub/scm/linux/kernel/git/xiang/erofs-utils.git/snapshot/erofs-utils-$EROFS_UTILS_VERSION.tar.gz"\nEROFS_UTILS_SHA256=original-pin\n')
    android = root / 'guest/distro/android'
    app_pins = android / 'pins.sh'
    app_pins.write_text('ANDROID_APPS=(\n"org.fossify.math_10.apk math-pin"\n"org.mozilla.fennec_fdroid_1600120.apk fennec-pin"\n)\nANDROID_APPS_LIBS=(org.mozilla.fennec_fdroid)\n')
    edits = android / 'apk-edits'
    edits.write_text('product/app/webview/webview.apk webview-pin edits\nproduct/app/org.mozilla.fennec_fdroid/org.mozilla.fennec_fdroid.apk fennec-pin edits\n')
    provision = android / 'rootfs/usr/lib/kw-android/provision.sh'
    provision.parent.mkdir(parents=True)
    provision.write_text('cmd role add-role-holder $r org.mozilla.fennec_fdroid\n')
    preferred = android / 'rootfs/product/etc/preferred-apps/kw-browser.xml'
    preferred.parent.mkdir(parents=True)
    preferred.write_text('<item name="org.mozilla.fennec_fdroid/org.mozilla.fenix.IntentReceiverActivity" />')
    for _ in range(2):
        subprocess.run([sys.executable, str(publish.with_name('adapt-source.py')), str(root)], check=True)
    assert preferred.read_text() == '<preferred-activities />\n'
    assert app_pins.read_text() == 'ANDROID_APPS=(\n"org.fossify.math_10.apk math-pin"\n)\nANDROID_APPS_LIBS=()\n'
    assert edits.read_text() == 'product/app/webview/webview.apk webview-pin edits\n'
    assert provision.read_text() == 'cmd role add-role-holder $r de.baumann.browser\n'
    assert rc.read_text() == 'on post-fs-data\n'
    assert pins.read_text() == 'EROFS_UTILS_URL="https://github.com/erofs/erofs-utils/archive/refs/tags/v$EROFS_UTILS_VERSION.tar.gz"\nEROFS_UTILS_SHA256=original-pin\n'
print('Pinned source adaptation checks passed')
