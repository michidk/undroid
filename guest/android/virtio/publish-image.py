#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
"""Publish exactly one verified immutable root and its browser asset manifest."""
import hashlib
import json
from pathlib import Path
import shutil
import sys

source, output = map(Path, sys.argv[1:])
image = source / 'android.erofs'
metadata = json.loads((source / 'image.json').read_text())
with image.open('rb') as stream:
    digest = hashlib.file_digest(stream, 'sha256').hexdigest()
size = image.stat().st_size
if digest != metadata['sha256'] or size != metadata['bytes']:
    raise SystemExit('Android root differs from its verified build manifest')
if size > 900_000_000:
    raise SystemExit('Android root exceeds the 900 MB Pages image budget')
output.mkdir(parents=True, exist_ok=True)
shutil.copyfile(image, output / 'system.erofs.part')
(output / 'system.erofs.part').replace(output / 'system.erofs')
# A stale second disk must never enter a release artifact.
(output / 'vendor.erofs').unlink(missing_ok=True)
manifest = {'format': 'erofs', 'images': {'system': {'file': 'system.erofs', 'bytes': size, 'sha256': digest}},
            'source': json.loads(Path(__file__).parents[1].joinpath('images.json').read_text())['source'],
            'build': metadata}
(output / 'images.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps(manifest['images'], indent=2))
