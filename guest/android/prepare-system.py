#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
"""Fetch only the checksum-pinned Wasmdroid build sources, never Android disks.

pack-system.sh runs their image recipe on a disposable Linux build runner.
"""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile

ROOT = Path(__file__).resolve().parents[2]
PINS = json.loads(Path(__file__).with_name('images.json').read_text())
DEST = ROOT / 'vendor/android'
SOURCE = DEST / 'source'


def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def prepare():
    DEST.mkdir(parents=True, exist_ok=True)
    pin = PINS['source']
    archive = DEST / f'wasmdroid-{pin["commit"]}.tar.gz'
    if not archive.exists() or sha256(archive) != pin['sha256']:
        partial = archive.with_suffix('.gz.part')
        subprocess.run(['curl', '-fL', '--retry', '3', '--connect-timeout', '30',
                        '--max-time', '120', '-o', str(partial), pin['url']], check=True)
        if sha256(partial) != pin['sha256']:
            partial.unlink()
            raise RuntimeError('Wasmdroid source does not match the pinned SHA-256')
        os.replace(partial, archive)
    stamp = SOURCE / '.undroid-source'
    if stamp.exists() and stamp.read_text().strip() == pin['sha256']:
        print(SOURCE)
        return
    # Source trees hold toolchains and build inputs after use. Never erase one
    # to update a pin silently; the caller must move it aside deliberately.
    if SOURCE.exists():
        raise RuntimeError(f'{SOURCE} has another source pin; move it aside before preparing')
    stage = DEST / 'source.part'
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir()
    prefix = f'unkernel-{pin["commit"]}/'
    try:
        with tarfile.open(archive, 'r:gz') as source:
            for member in source.getmembers():
                if member.name.rstrip('/') == prefix.rstrip('/'):
                    continue
                if not member.name.startswith(prefix):
                    raise RuntimeError('Unexpected source archive root')
                member.name = member.name[len(prefix):]
                target = stage / member.name
                if not target.resolve().is_relative_to(stage.resolve()):
                    raise RuntimeError('Source archive path escapes staging directory')
                if member.issym():
                    if not (target.parent / member.linkname).resolve().is_relative_to(stage.resolve()):
                        raise RuntimeError('Source archive link escapes staging directory')
                elif not (member.isfile() or member.isdir()):
                    raise RuntimeError('Unsupported source archive entry')
                source.extract(member, stage)
        (stage / '.undroid-source').write_text(pin['sha256'] + '\n')
        stage.rename(SOURCE)
    except BaseException:
        shutil.rmtree(stage)
        raise
    print(SOURCE)


if __name__ == '__main__':
    prepare()
