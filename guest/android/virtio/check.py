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
