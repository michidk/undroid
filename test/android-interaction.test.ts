// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Michael Lohr <michael@lohr.dev>
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { resolveAndroidHome } from '../guest/android/interaction.ts';

test('Home resolution accepts the image launcher after package-manager diagnostics', async () => {
	const component = await resolveAndroidHome({ android: 'nsenter -t 42 -m -p /system/bin/', exec: async command => {
		assert.equal(command, 'nsenter -t 42 -m -p /system/bin/cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME');
		return 'priority=0 preferredOrder=0 match=0x108000\norg.lineageos.launcher/.HomeActivity\n';
	} });
	assert.equal(component, 'org.lineageos.launcher/.HomeActivity');
});

test('Home resolution rejects missing launchers and shell syntax', async () => {
	for (const output of ['', 'No activity found', 'dev.home/.Home;reboot', "dev.home/.Home'", 'dev.home/Home Activity']) {
		await assert.rejects(resolveAndroidHome({ android: '', exec: async () => output }), /no resolvable Home/);
	}
});


test('Settings FallbackHome is not accepted as a ready stock launcher', async () => {
    await assert.rejects(resolveAndroidHome({ android: '', exec: async () => 'com.android.settings/.FallbackHome\n' }), /launcher is not ready/);
});

test('Home resolution waits through the temporary Settings fallback during user unlock', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'undroid-home-'));
    try {
        await writeFile(join(directory, 'cmd'), `#!/bin/sh
count=$(cat count 2>/dev/null || echo 0)
count=$((count + 1))
echo "$count" > count
if [ "$count" -lt 3 ]; then echo com.android.settings/.FallbackHome; else echo com.android.launcher3/.uioverrides.QuickstepLauncher; fi
`, { mode: 0o755 });
        const component = await resolveAndroidHome({ android: './', exec: async command => {
            const result = await promisify(execFile)('/bin/sh', ['-ec', command], { cwd: directory });
            return result.stdout;
        } });
        assert.equal(component, 'com.android.launcher3/.uioverrides.QuickstepLauncher');
    } finally { await rm(directory, { recursive: true, force: true }); }
});
